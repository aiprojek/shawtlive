/**
 * Utilitas bersama untuk Cloudflare Pages Functions (/functions/api/*).
 * File berawalan garis bawah (_) otomatis diabaikan sebagai route oleh Cloudflare Pages.
 */

export const MAX_JSON_BODY_BYTES = 128 * 1024;
export const PATH1_LOCKED_BITRATES = [32, 40, 48, 56, 64];

const MAX_RATE_BUCKETS = 4096;
const rateBuckets = new Map();

export function checkRateLimit(key, limit = 60, windowMs = 60_000) {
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

export function getClientIp(request) {
  return (request.headers.get('CF-Connecting-IP') || 'unknown').trim() || 'unknown';
}

export function cleanHeaderValue(raw, maxLen = 256) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\0]+/g, ' ').trim().slice(0, maxLen);
}

export function cleanSecretValue(raw, maxLen = 256) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\0]+/g, '').slice(0, maxLen);
}

export function normalizeMountpoint(raw) {
  const cleaned = cleanHeaderValue(raw, 200).replace(/\s+/g, '');
  if (!cleaned) return '/stream';
  return (cleaned.startsWith('/') ? cleaned : `/${cleaned}`).replace(/^\/+/, '/');
}

export function formatHostForUrl(host) {
  const cleanHost = String(host || '').trim().replace(/^\[|\]$/g, '');
  return cleanHost.includes(':') ? `[${cleanHost}]` : cleanHost;
}

export function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64UrlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a ?? ''))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b ?? ''))),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export async function mintDevWorkerTicket(secret) {
  const exp = Math.floor(Date.now() / 1000) + 120; // 2 menit
  const nonceBytes = new Uint8Array(12);
  crypto.getRandomValues(nonceBytes);
  const nonce = base64UrlEncode(nonceBytes);
  const payload = `v1.${exp}.${nonce}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  return { ticket: `${payload}.${base64UrlEncode(sig)}`, expiresAt: exp * 1000 };
}

export function normalizeWorkerHttpUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss:\/\//i.test(trimmed)) return `https://${trimmed.slice(6)}`;
  if (/^ws:\/\//i.test(trimmed)) return `http://${trimmed.slice(5)}`;
  if (!/^https?:\/\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

export function normalizeWorkerWsUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let base = trimmed.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  if (!/^wss?:\/\//i.test(base)) base = `wss://${base}`;
  return base.endsWith('/ws') ? base : `${base}/ws`;
}

export function parseDevWorkers(env) {
  const url1 = String(env?.DEV_WORKER_URL || '').trim();
  const token1 = String(env?.DEV_WORKER_TOKEN || '').trim();
  const label1 = String(env?.DEV_WORKER_LABEL || 'Jalur Utama').trim() || 'Jalur Utama';
  const url2 = String(env?.DEV_WORKER_2_URL || '').trim();
  const token2 = String(env?.DEV_WORKER_2_TOKEN || '').trim();
  const label2 = String(env?.DEV_WORKER_2_LABEL || 'Jalur Utama 2').trim() || 'Jalur Utama 2';
  const list = [];
  if (url1) list.push({ url: url1, token: token1, label: label1 });
  if (url2) list.push({ url: url2, token: token2, label: label2 });
  return list.map((w, index) => ({ ...w, index }));
}

export function buildPath1Policy(env) {
  const locked = String(env?.DEV_WORKER_LOCKED ?? 'true').trim().toLowerCase() !== 'false';
  return {
    locked,
    allowedBitrates: [...PATH1_LOCKED_BITRATES],
    codec: 'mp3',
    engine: 'client-mp3',
    bitrateMode: 'cbr',
    sampleRate: 44100,
    channels: 1,
    bufferSize: 4096,
    batchMs: locked ? 250 : 80,
    pingIntervalMs: locked ? 15_000 : 5_000,
    maxPendingBytes: locked ? 65_536 : 131_072,
    maxFrameBytes: 32_768,
    maxBytesPerSec: locked ? 14_336 : 96_000,
    maxFramesPerSec: locked ? 20 : 80,
  };
}

export function isValidProtocol(raw) {
  return raw === 'icecast' || raw === 'shoutcast1' || raw === 'shoutcast2' || raw === 'radioco';
}

export function isAllowedOrigin(request, env, opts = {}) {
  const origin = (request.headers.get('origin') || '').trim();
  const secFetchSite = (request.headers.get('sec-fetch-site') || '').trim();
  if (origin === 'null') return false;

  const allowedList = String(env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== '*');

  if (allowedList.length > 0) {
    if (origin) return allowedList.includes(origin);
    if (!opts.requireOrigin) return true;
    return secFetchSite === 'same-origin';
  }

  let reqUrl;
  try {
    reqUrl = new URL(request.url);
  } catch {
    return false;
  }
  const isLocal = reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1';

  if (!origin) {
    if (!opts.requireOrigin || isLocal) return true;
    return secFetchSite === 'same-origin';
  }

  try {
    const originUrl = new URL(origin);
    if (originUrl.protocol !== 'https:' && originUrl.protocol !== 'http:') return false;
    return originUrl.host.toLowerCase() === reqUrl.host.toLowerCase();
  } catch {
    return false;
  }
}

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export function guardApiRequest(request, env, opts = {}) {
  const ip = getClientIp(request);
  const bucketKey = opts.rateKey ? `${opts.rateKey}:${ip}` : `api:${ip}`;
  const limit = opts.rateLimit ?? 90;
  if (!checkRateLimit(bucketKey, limit, 60_000)) {
    return jsonResponse({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, 429);
  }
  if (request.method !== 'GET' && !isAllowedOrigin(request, env, { requireOrigin: opts.requireOrigin ?? true })) {
    return jsonResponse({ error: 'Asal permintaan (Origin) tidak diizinkan.' }, 403);
  }
  return null;
}

export async function readStreamTextLimited(stream, maxBytes, contentLengthHeader = null) {
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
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

export async function readTextLimited(request, maxBytes = MAX_JSON_BODY_BYTES) {
  return readStreamTextLimited(request.body, maxBytes, request.headers.get('content-length'));
}

export async function readJsonLimited(request, maxBytes = MAX_JSON_BODY_BYTES) {
  const raw = await readTextLimited(request, maxBytes);
  if (!raw.ok) return { ok: false, status: 413, error: 'Ukuran permintaan melebihi batas.' };
  if (!raw.text.trim()) return { ok: true, body: {} };
  try {
    const parsed = JSON.parse(raw.text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Format JSON tidak valid.' };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, status: 400, error: 'Format JSON tidak valid.' };
  }
}

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const BLOCKED_PORTS = new Set([
  7, 9, 19, 22, 23, 25, 53, 110, 111, 135, 137, 138, 139, 143,
  161, 162, 389, 445, 465, 514, 587, 636, 993, 995, 1433, 1521,
  2049, 2375, 2376, 3306, 3389, 5432, 5672, 5900, 6379, 9200,
  11211, 27017,
]);

function isPrivateIPv4Octets(a, b, c, d) {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function expandIPv6(rawIp) {
  const ip = rawIp.toLowerCase().split('%')[0];
  if (!ip) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part) => {
    if (!part) return [];
    const tokens = part.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const m = tok.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (!m) return null;
        const nums = m.slice(1);
        if (nums.some((n) => n.length > 1 && n.startsWith('0'))) return null;
        const oct = nums.map(Number);
        if (oct.some((n) => n > 255)) return null;
        out.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };
  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isPrivateIPv6(rawIp) {
  const g = expandIPv6(rawIp);
  if (!g) return true;
  const zeroHead5 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  if (zeroHead5 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
  if (zeroHead5 && (g[5] === 0xffff || g[5] === 0)) {
    return isPrivateIPv4Octets((g[6] >> 8) & 255, g[6] & 255, (g[7] >> 8) & 255, g[7] & 255);
  }
  if (g[0] === 0x0064 && g[1] === 0xff9b && (g[2] === 0x0001 || (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0))) return true;
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // Teredo (2001::/32), ORCHID (2001:10::/28), ORCHIDv2 (2001:20::/28), documentation (2001:db8::/32)
  if (g[0] === 0x2001 && (g[1] === 0x0000 || (g[1] & 0xfff0) === 0x0010 || (g[1] & 0xfff0) === 0x0020 || g[1] === 0x0db8)) return true;
  if (g[0] === 0x2002) return true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
  if ((g[0] & 0xff00) === 0xff00) return true;
  return false;
}

export function isBlockedTarget(host) {
  if (typeof host !== 'string') return true;
  const h = host.trim().replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!h || h.length > 253 || /[\s\r\n\0/\\@?#]/.test(h)) return true;
  if (h.includes(':')) return isPrivateIPv6(h);
  if (
    BLOCKED_HOSTS.has(h) ||
    h.endsWith('.local') ||
    h.endsWith('.localhost') ||
    h.endsWith('.internal') ||
    h.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
  const labels = h.split('.');
  if (labels.length <= 4 && labels.every((l) => /^(0x[0-9a-f]+|\d+)$/i.test(l))) {
    if (labels.length !== 4) return true;
    if (labels.some((l) => /^0x/i.test(l) || (l.length > 1 && l.startsWith('0')))) return true;
    const [a, b, c, d] = labels.map((n) => Number.parseInt(n, 10));
    return isPrivateIPv4Octets(a, b, c, d);
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(h)) return true;
  return false;
}

export function isValidPublicPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535 && !BLOCKED_PORTS.has(port);
}

function publicError(message) {
  const err = new Error(message);
  err.isPublic = true;
  return err;
}

export function safePublicErrorMessage(err, fallback) {
  if (err && typeof err === 'object') {
    if (err.isPublic === true && typeof err.message === 'string' && err.message.trim()) {
      return err.message;
    }
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return 'Waktu tunggu server tujuan habis.';
    }
  }
  return fallback;
}

export function validatePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw publicError('URL tujuan tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw publicError('Hanya URL http:// dan https:// yang diizinkan.');
  }
  if (parsed.username || parsed.password) {
    throw publicError('URL tidak boleh menyertakan kredensial.');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedTarget(hostname)) {
    throw publicError('Alamat tujuan tidak diizinkan.');
  }
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  if (!isValidPublicPort(port)) {
    throw publicError('Port tujuan tidak valid atau diblokir.');
  }
  return parsed.toString();
}

export async function fetchTextLimited(rawUrl, opts = {}) {
  const safeUrl = validatePublicUrl(rawUrl);
  const timeoutMs = opts.timeoutMs ?? 6000;
  const maxBytes = opts.maxBytes ?? 64 * 1024;
  const res = await fetch(safeUrl, {
    method: opts.method || 'GET',
    headers: opts.headers,
    body: opts.body,
    redirect: opts.redirect || 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (opts.discardBody) {
    try { await res.body?.cancel(); } catch {}
    return { status: res.status, ok: res.ok, text: '', headers: res.headers };
  }
  const read = await readStreamTextLimited(res.body, maxBytes, res.headers.get('content-length'));
  if (!read.ok) {
    throw publicError('Respons server tujuan melebihi batas ukuran aman.');
  }
  return { status: res.status, ok: res.ok, text: read.text, headers: res.headers };
}

export function extractJsonPath(data, dotPath) {
  if (!dotPath.trim()) return '';
  const parts = dotPath.split('.').map((p) => p.trim()).filter(Boolean);
  let cur = data;
  for (const part of parts) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') return '';
    if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = cur[part];
    } else {
      return '';
    }
  }
  if (typeof cur === 'string' || typeof cur === 'number') return String(cur);
  return '';
}

function toListenerInt(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return Math.floor(val);
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number.parseInt(val.trim(), 10);
  return null;
}

function listenUrlMatchesMount(listenurl, targetMount) {
  const raw = String(listenurl ?? '').trim();
  if (!raw) return false;
  try {
    return new URL(raw).pathname.replace(/^\/+/, '/') === targetMount;
  } catch {
    return (raw.startsWith('/') ? raw : `/${raw}`).split(/[?#]/)[0].replace(/^\/+/, '/') === targetMount;
  }
}

export function parseListenerCount(protocol, text, mountpoint) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      if (data.listeners) {
        const current = toListenerInt(data.listeners.current);
        if (current !== null) return current;
      }
      const direct = toListenerInt(data.listeners);
      if (direct !== null) return direct;
      const scCurrent = toListenerInt(data.currentlisteners);
      if (scCurrent !== null) return scCurrent;
      if (data.icestats?.source) {
        const sources = Array.isArray(data.icestats.source) ? data.icestats.source : [data.icestats.source];
        const target = normalizeMountpoint(mountpoint);
        const match = sources.find((s) => listenUrlMatchesMount(s?.listenurl, target));
        const picked = match ?? (sources.length === 1 ? sources[0] : undefined);
        if (picked) {
          const count = toListenerInt(picked.listeners);
          if (count !== null) return count;
        }
      }
    } catch {
      return null;
    }
    return null;
  }
  if (protocol === 'shoutcast1' || protocol === 'shoutcast2') {
    const xmlMatch = trimmed.match(/<CURRENTLISTENERS>(\d+)<\/CURRENTLISTENERS>/i);
    if (xmlMatch) return Number.parseInt(xmlMatch[1], 10);
    const bodyMatch = trimmed.match(/<body[^>]*>([^<]+)<\/body>/i);
    const csv = (bodyMatch ? bodyMatch[1] : trimmed).split(',');
    if (csv.length >= 2 && /^\d+$/.test(csv[0].trim())) {
      return Number.parseInt(csv[0].trim(), 10);
    }
    return null;
  }
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  return null;
}
