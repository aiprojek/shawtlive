/**
 * Cloudflare Pages Function — Layer 1 proxy untuk telemetri & feedback ShawtLive.
 * Jalur: /api/register (OPTIONS, GET, POST)
 *
 * Environment Variables (Cloudflare Pages → Settings → Environment variables):
 * - TELEMETRY_WORKER_URL (Encrypt): URL Cloudflare Worker (https://...workers.dev)
 * - TELEMETRY_WORKER_SECRET (Encrypt): harus sama dengan WORKER_SHARED_SECRET di Worker
 * - TELEMETRY_ALLOWED_ORIGIN (Text, opsional): domain web tambahan, pisahkan dengan koma
 */

const MAX_BODY_BYTES = 16 * 1024;
const VALID_CATEGORIES = new Set(['Bug', 'Saran Fitur', 'Pesan']);
const NATIVE_ORIGINS = new Set([
  'https://localhost',
  'capacitor://localhost',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'app://-',
  'file://',
  'null',
]);

function cleanSingleLine(raw, maxLen) {
  return String(raw ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanMultiline(raw, maxLen) {
  return String(raw ?? '')
    .replace(/\0+/g, '')
    .trim()
    .slice(0, maxLen);
}

function normalizeWorkerUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function parseAllowedOrigins(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== '*');
}

function resolveOrigin(request, env) {
  const origin = (request.headers.get('origin') || '').trim();
  if (!origin) return { allowed: true, allowOriginHeader: null };
  if (NATIVE_ORIGINS.has(origin)) return { allowed: true, allowOriginHeader: origin };

  const extras = parseAllowedOrigins(env?.TELEMETRY_ALLOWED_ORIGIN);
  if (extras.includes(origin)) return { allowed: true, allowOriginHeader: origin };

  try {
    const reqUrl = new URL(request.url);
    const originUrl = new URL(origin);
    if (
      (originUrl.protocol === 'https:' || originUrl.protocol === 'http:') &&
      originUrl.host.toLowerCase() === reqUrl.host.toLowerCase()
    ) {
      return { allowed: true, allowOriginHeader: origin };
    }
  } catch {
    return { allowed: false, allowOriginHeader: null };
  }

  return { allowed: false, allowOriginHeader: null };
}

function corsHeaders(allowOriginHeader) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (allowOriginHeader) {
    headers['Access-Control-Allow-Origin'] = allowOriginHeader;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonResponse(body, status, allowOriginHeader) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(allowOriginHeader),
  });
}

function validatePayload(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    return { ok: false, error: 'invalid_json_payload' };
  }

  const action = String(src.action ?? '').trim().toLowerCase();
  if (action !== 'ping' && action !== 'feedback') {
    return { ok: false, error: 'invalid_action' };
  }

  const deviceId = cleanSingleLine(src.device_id, 100);
  if (!deviceId || !/^[a-zA-Z0-9._:-]{8,100}$/.test(deviceId)) {
    return { ok: false, error: 'invalid_device_id' };
  }

  const base = {
    action,
    device_id: deviceId,
    device_type: cleanSingleLine(src.device_type, 160) || 'Perangkat Tidak Dikenal',
    radio_name: cleanSingleLine(src.radio_name, 120),
    app_version: cleanSingleLine(src.app_version, 32),
  };

  if (action === 'ping') {
    const rawDate = cleanSingleLine(src.local_date, 16);
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      base.local_date = rawDate;
    }
    return { ok: true, payload: base };
  }

  const rawCategory = cleanSingleLine(src.category, 32);
  const message = cleanMultiline(src.message, 2000);
  if (!message) return { ok: false, error: 'empty_message' };

  return {
    ok: true,
    payload: {
      ...base,
      category: VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'Pesan',
      message,
      contact: cleanSingleLine(src.contact, 160),
    },
  };
}

async function readTextLimited(request, maxBytes) {
  const lenHeader = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    return { ok: false, error: 'payload_too_large' };
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { ok: false, error: 'payload_too_large' };
  }
  return { ok: true, text: new TextDecoder().decode(buf) };
}

export async function onRequestOptions({ request, env }) {
  const originCheck = resolveOrigin(request, env);
  if (!originCheck.allowed) {
    return jsonResponse({ status: 'error', message: 'origin_not_allowed' }, 403, null);
  }
  return new Response(null, { status: 204, headers: corsHeaders(originCheck.allowOriginHeader) });
}

export async function onRequestGet({ request, env }) {
  const originCheck = resolveOrigin(request, env);
  const allowOrigin = originCheck.allowed ? originCheck.allowOriginHeader : null;
  const workerUrl = normalizeWorkerUrl(env?.TELEMETRY_WORKER_URL);
  const workerSecret = String(env?.TELEMETRY_WORKER_SECRET || '').trim();
  const url = new URL(request.url);
  const deep = url.searchParams.get('deep') === '1';

  const summary = {
    ok: Boolean(workerUrl),
    configured: Boolean(workerUrl),
    via: workerUrl ? 'worker' : 'none',
    hasPagesWorkerSecret: Boolean(workerSecret),
  };

  if (!deep || !workerUrl) {
    return jsonResponse(summary, 200, allowOrigin);
  }

  try {
    const headers = {};
    if (workerSecret) headers['X-Worker-Secret'] = workerSecret;
    const res = await fetch(workerUrl, { method: 'GET', headers, redirect: 'manual' });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    return jsonResponse(
      {
        ...summary,
        ok: res.status === 200 && Boolean(parsed?.configured),
        workerStatus: res.status,
        workerConfigured: Boolean(parsed?.configured),
        workerRequireSecret: Boolean(parsed?.requireSecret),
        workerHasSecret: Boolean(parsed?.hasSecret),
        workerHasGasSecret: Boolean(parsed?.hasGasSecret),
      },
      200,
      allowOrigin,
    );
  } catch {
    return jsonResponse(
      {
        ...summary,
        ok: false,
        workerStatus: 502,
      },
      200,
      allowOrigin,
    );
  }
}

export async function onRequestPost({ request, env }) {
  const originCheck = resolveOrigin(request, env);
  if (!originCheck.allowed) {
    return jsonResponse({ status: 'error', message: 'origin_not_allowed' }, 403, null);
  }

  const workerUrl = normalizeWorkerUrl(env?.TELEMETRY_WORKER_URL);
  const workerSecret = String(env?.TELEMETRY_WORKER_SECRET || '').trim();
  if (!workerUrl) {
    return jsonResponse(
      { status: 'error', message: 'telemetry_endpoint_not_configured' },
      503,
      originCheck.allowOriginHeader,
    );
  }

  const rawRead = await readTextLimited(request, MAX_BODY_BYTES);
  if (!rawRead.ok) {
    return jsonResponse({ status: 'error', message: rawRead.error }, 413, originCheck.allowOriginHeader);
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(rawRead.text || '{}');
  } catch {
    return jsonResponse({ status: 'error', message: 'invalid_json_payload' }, 400, originCheck.allowOriginHeader);
  }

  const validated = validatePayload(parsedBody);
  if (!validated.ok) {
    return jsonResponse({ status: 'error', message: validated.error }, 400, originCheck.allowOriginHeader);
  }

  try {
    const upstreamHeaders = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (workerSecret) {
      upstreamHeaders['X-Worker-Secret'] = workerSecret;
    }
    const upstreamRes = await fetch(workerUrl, {
      method: 'POST',
      headers: upstreamHeaders,
      body: JSON.stringify(validated.payload),
      redirect: 'manual',
    });
    const text = await upstreamRes.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!data || typeof data !== 'object') {
      return jsonResponse(
        { status: 'error', message: 'invalid_worker_response' },
        502,
        originCheck.allowOriginHeader,
      );
    }
    return jsonResponse(data, upstreamRes.status, originCheck.allowOriginHeader);
  } catch {
    return jsonResponse(
      { status: 'error', message: 'worker_unreachable' },
      502,
      originCheck.allowOriginHeader,
    );
  }
}
