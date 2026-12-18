/**
 * ShawtLive Cloudflare Worker — Proxy Telemetri & Feedback (Layer 2).
 *
 * CATATAN: Ini adalah Worker TERPISAH dari `cloudflare-worker/worker.js` (relay audio).
 * Jangan menempel file ini ke Worker relay audio Anda.
 *
 * Variables & Secrets (Cloudflare Dashboard → Settings → Variables and Secrets):
 * - GAS_WEBHOOK_URL (Secret): URL Web App Google Apps Script berakhiran /exec
 * - GAS_SHARED_SECRET (Secret): string acak rahasia #1 (sama dengan Script Properties di GAS)
 * - WORKER_SHARED_SECRET (Secret): string acak rahasia #2 (sama dengan TELEMETRY_WORKER_SECRET)
 * - REQUIRE_WORKER_SECRET (Text): "true" (Mode A, disarankan) atau "false" (Mode B, direct)
 * - ALLOWED_ORIGINS (Text): domain web yang diizinkan pada Mode B, pisahkan dengan koma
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
]);

const MAX_RATE_BUCKETS = 4096;
const rateBuckets = new Map();
function checkRateLimit(key, limit, windowMs = 60_000) {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      for (const [k, v] of rateBuckets) {
        if (v.resetAt <= now) rateBuckets.delete(k);
      }
      if (rateBuckets.size >= MAX_RATE_BUCKETS) {
        const oldest = rateBuckets.keys().next().value;
        if (oldest !== undefined) rateBuckets.delete(oldest);
      }
    }
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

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

function isValidGasUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      parsed.pathname.startsWith('/macros/') &&
      parsed.pathname.endsWith('/exec')
    );
  } catch {
    return false;
  }
}

function parseAllowedOrigins(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== '*');
}

function resolveDirectOrigin(request, env) {
  const origin = (request.headers.get('origin') || '').trim();
  if (!origin) return { allowed: true, allowOriginHeader: null };
  if (origin === 'null') return { allowed: false, allowOriginHeader: null };
  if (NATIVE_ORIGINS.has(origin)) return { allowed: true, allowOriginHeader: origin };
  const allowedList = parseAllowedOrigins(env?.ALLOWED_ORIGINS);
  if (allowedList.includes(origin)) return { allowed: true, allowOriginHeader: origin };
  return { allowed: false, allowOriginHeader: null };
}

async function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a || ''))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b || ''))),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function buildHeaders(allowOriginHeader) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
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

function jsonOut(body, status, allowOriginHeader = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildHeaders(allowOriginHeader),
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

async function readStreamTextLimited(stream, maxBytes, contentLengthHeader = null) {
  if (contentLengthHeader) {
    const lenHeader = Number(contentLengthHeader);
    if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
      return { ok: false, error: 'payload_too_large' };
    }
  }
  if (!stream) return { ok: true, text: '' };
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          return { ok: false, error: 'payload_too_large' };
        }
        chunks.push(value);
      }
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

async function readTextLimited(request, maxBytes) {
  return readStreamTextLimited(request.body, maxBytes, request.headers.get('content-length'));
}

export default {
  async fetch(request, env) {
    const requireSecret = String(env?.REQUIRE_WORKER_SECRET ?? 'true').trim().toLowerCase() !== 'false';
    const workerSecret = String(env?.WORKER_SHARED_SECRET || '').trim();
    const gasUrl = String(env?.GAS_WEBHOOK_URL || '').trim();
    const gasSecret = String(env?.GAS_SHARED_SECRET || '').trim();
    const gasConfigured = isValidGasUrl(gasUrl);

    if (request.method === 'OPTIONS') {
      if (requireSecret) {
        return jsonOut({ status: 'error', message: 'unauthorized_worker_caller' }, 403);
      }
      const originCheck = resolveDirectOrigin(request, env);
      if (!originCheck.allowed) {
        return jsonOut({ status: 'error', message: 'origin_not_allowed' }, 403);
      }
      return new Response(null, { status: 204, headers: buildHeaders(originCheck.allowOriginHeader) });
    }

    let allowOriginHeader = null;
    if (requireSecret) {
      if (!workerSecret) {
        return jsonOut({ status: 'error', message: 'worker_secret_not_configured' }, 503);
      }
      const supplied = (request.headers.get('x-worker-secret') || '').trim();
      const matched = supplied.length > 0 && (await constantTimeEqual(supplied, workerSecret));
      if (!matched) {
        return jsonOut({ status: 'error', message: 'unauthorized_worker_caller' }, 403);
      }
    } else {
      const originCheck = resolveDirectOrigin(request, env);
      if (!originCheck.allowed) {
        return jsonOut({ status: 'error', message: 'origin_not_allowed' }, 403);
      }
      allowOriginHeader = originCheck.allowOriginHeader;
    }

    const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim() || 'unknown';

    if (request.method === 'GET') {
      if (!requireSecret && !checkRateLimit(`get:${clientIp}`, 15, 60_000)) {
        return jsonOut({ status: 'error', message: 'rate_limited' }, 429, allowOriginHeader);
      }
      const payload = requireSecret
        ? {
            ok: gasConfigured && Boolean(gasSecret),
            configured: gasConfigured,
            requireSecret,
            hasSecret: Boolean(workerSecret),
            hasGasSecret: Boolean(gasSecret),
          }
        : {
            ok: gasConfigured && Boolean(gasSecret),
            configured: gasConfigured,
          };
      return jsonOut(payload, 200, allowOriginHeader);
    }

    if (request.method !== 'POST') {
      return jsonOut({ status: 'error', message: 'method_not_allowed' }, 405, allowOriginHeader);
    }

    if (!gasConfigured) {
      return jsonOut({ status: 'error', message: 'gas_webhook_not_configured' }, 503, allowOriginHeader);
    }

    const rawRead = await readTextLimited(request, MAX_BODY_BYTES);
    if (!rawRead.ok) {
      return jsonOut({ status: 'error', message: rawRead.error }, 413, allowOriginHeader);
    }

    let parsedBody;
    try {
      parsedBody = JSON.parse(rawRead.text || '{}');
    } catch {
      return jsonOut({ status: 'error', message: 'invalid_json_payload' }, 400, allowOriginHeader);
    }

    const validated = validatePayload(parsedBody);
    if (!validated.ok) {
      return jsonOut({ status: 'error', message: validated.error }, 400, allowOriginHeader);
    }

    if (!requireSecret) {
      const isFeedback = validated.payload.action === 'feedback';
      if (!checkRateLimit(isFeedback ? `fb:${clientIp}` : `ping:${clientIp}`, isFeedback ? 5 : 20, 60_000)) {
        return jsonOut({ status: 'error', message: 'rate_limited' }, 429, allowOriginHeader);
      }
    }

    const forwardPayload = {
      ...validated.payload,
      secret: gasSecret,
    };

    try {
      // Google Apps Script /exec selalu mengembalikan 302 ke script.googleusercontent.com/macros/echo
      const gasRes = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: JSON.stringify(forwardPayload),
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
      });

      const contentType = (gasRes.headers.get('content-type') || '').toLowerCase();
      const gasRead = await readStreamTextLimited(gasRes.body, 64 * 1024, gasRes.headers.get('content-length'));
      if (!gasRead.ok) {
        return jsonOut({ status: 'error', message: 'gas_response_too_large' }, 502, allowOriginHeader);
      }
      const text = gasRead.text;
      if (contentType.includes('text/html') || /^\s*</.test(text)) {
        return jsonOut(
          { status: 'error', message: 'gas_auth_required_or_html_response' },
          502,
          allowOriginHeader,
        );
      }

      let gasJson = null;
      try {
        gasJson = JSON.parse(text);
      } catch {
        return jsonOut(
          { status: 'error', message: 'gas_auth_required_or_html_response' },
          502,
          allowOriginHeader,
        );
      }

      if (!gasRes.ok || gasJson?.status !== 'success') {
        const msg = cleanSingleLine(gasJson?.message || 'gas_upstream_error', 80);
        return jsonOut(
          { status: 'error', message: msg },
          msg === 'unauthorized' ? 502 : gasRes.status >= 400 ? 502 : 400,
          allowOriginHeader,
        );
      }

      return jsonOut(
        {
          status: 'success',
          action: validated.payload.action,
        },
        200,
        allowOriginHeader,
      );
    } catch {
      return jsonOut({ status: 'error', message: 'gas_unreachable' }, 502, allowOriginHeader);
    }
  },
};
