/**
 * ShawtLive Cloudflare Worker Relay
 * Tempel file ini langsung ke editor Cloudflare Dashboard (Workers & Pages)
 * lalu klik Deploy. Pengaturan di bawah dapat diubah lewat Variables & Secrets
 * di Cloudflare Dashboard (atau file wrangler.toml untuk deploy via CLI).
 */

import { connect } from 'cloudflare:sockets';

// Pengaturan bawaan (fail-safe untuk jalur bersama; otomatis disesuaikan untuk salinan pribadi)
const DEFAULT_LOCKED_PROFILE = true;
const DEFAULT_MAX_CONNECTIONS = 20;
const DEFAULT_WORKER_LABEL = 'Jalur Utama';

let activeSessions = 0;
const activeByIp = new Map();

const DO_SLOT_TTL_MS = 120_000;
const DO_HEARTBEAT_MS = 45_000;
const WORKER_RATE_BUCKETS = new Map();
const USED_TICKET_NONCES = new Map();
const MAX_METADATA_BODY_BYTES = 64 * 1024;

function checkWorkerRateLimit(key, limit, windowMs = 60_000) {
  const now = Date.now();
  if (WORKER_RATE_BUCKETS.size > 4000) {
    for (const [k, v] of WORKER_RATE_BUCKETS) {
      if (v.resetAt <= now) WORKER_RATE_BUCKETS.delete(k);
    }
    if (WORKER_RATE_BUCKETS.size > 4000) {
      const oldest = WORKER_RATE_BUCKETS.keys().next().value;
      if (oldest !== undefined) WORKER_RATE_BUCKETS.delete(oldest);
    }
  }
  const entry = WORKER_RATE_BUCKETS.get(key);
  if (!entry || entry.resetAt <= now) {
    WORKER_RATE_BUCKETS.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

async function readJsonLimited(request, maxBytes) {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: 'Ukuran permintaan terlalu besar.' };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: 'Body permintaan kosong.' };
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        return { ok: false, status: 413, error: 'Ukuran permintaan terlalu besar.' };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return { ok: false, status: 400, error: 'Gagal membaca isi permintaan.' };
  }
  try {
    const data = JSON.parse(text);
    return { ok: true, data };
  } catch {
    return { ok: false, status: 400, error: 'Format JSON tidak valid.' };
  }
}

export class RelaySlotCoordinator {
  constructor() {
    this.sessions = new Map();
  }

  sweep(now = Date.now()) {
    for (const [id, entry] of this.sessions) {
      if (!entry || entry.expiresAt <= now) {
        this.sessions.delete(id);
      }
    }
  }

  countIp(ip) {
    if (!ip || ip === 'unknown') return 0;
    let count = 0;
    for (const entry of this.sessions.values()) {
      if (entry.ip === ip) count += 1;
    }
    return count;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const now = Date.now();
    this.sweep(now);
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    if (url.pathname === '/stats' && request.method === 'GET') {
      return json({ active: this.sessions.size });
    }
    if (request.method !== 'POST') {
      return json({ error: 'Method not allowed' }, 405);
    }

    let body = null;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }
    const sessionId =
      typeof body?.sessionId === 'string' ? body.sessionId.trim().slice(0, 128) : '';
    if (!sessionId) {
      return json({ error: 'Missing sessionId' }, 400);
    }

    if (url.pathname === '/acquire') {
      const ip = typeof body.ip === 'string' ? body.ip.trim().slice(0, 128) : 'unknown';
      const maxConnections = Math.max(
        1,
        Number.parseInt(String(body.maxConnections ?? 1), 10) || 1,
      );
      const maxPerIp = Math.max(
        1,
        Math.min(maxConnections, Number.parseInt(String(body.maxPerIp ?? 1), 10) || 1),
      );
      const rawTtl = Number(body.ttlMs);
      const ttlMs =
        Number.isFinite(rawTtl) && rawTtl >= 100 && rawTtl <= 600_000 ? rawTtl : DO_SLOT_TTL_MS;

      if (this.sessions.has(sessionId)) {
        this.sessions.set(sessionId, { ip, expiresAt: now + ttlMs });
        return json({ ok: true, active: this.sessions.size });
      }
      if (this.sessions.size >= maxConnections) {
        return json({ ok: false, code: 'CAPACITY_FULL', active: this.sessions.size }, 409);
      }
      if (ip !== 'unknown' && this.countIp(ip) >= maxPerIp) {
        return json({ ok: false, code: 'IP_LIMIT', active: this.sessions.size }, 429);
      }
      this.sessions.set(sessionId, { ip, expiresAt: now + ttlMs });
      return json({ ok: true, active: this.sessions.size });
    }

    if (url.pathname === '/heartbeat') {
      const ip = typeof body.ip === 'string' ? body.ip.trim().slice(0, 128) : 'unknown';
      const rawTtl = Number(body.ttlMs);
      const ttlMs =
        Number.isFinite(rawTtl) && rawTtl >= 100 && rawTtl <= 600_000 ? rawTtl : DO_SLOT_TTL_MS;
      if (this.sessions.has(sessionId)) {
        const prev = this.sessions.get(sessionId);
        this.sessions.set(sessionId, { ip: prev.ip || ip, expiresAt: now + ttlMs });
      } else if (body.reacquire !== false) {
        const maxConnections = Math.max(
          1,
          Number.parseInt(String(body.maxConnections ?? 1000), 10) || 1000,
        );
        const maxPerIp = Math.max(
          1,
          Math.min(maxConnections, Number.parseInt(String(body.maxPerIp ?? maxConnections), 10) || maxConnections),
        );
        const underIpCap = ip === 'unknown' || this.countIp(ip) < maxPerIp;
        if (this.sessions.size < maxConnections && underIpCap) {
          this.sessions.set(sessionId, { ip, expiresAt: now + ttlMs });
        }
      }
      return json({ ok: true, active: this.sessions.size });
    }

    if (url.pathname === '/release') {
      this.sessions.delete(sessionId);
      return json({ ok: true, active: this.sessions.size });
    }

    return json({ error: 'Not found' }, 404);
  }
}

function getSlotStub(env) {
  const ns = env?.RELAY_SLOTS;
  if (ns && typeof ns.idFromName === 'function' && typeof ns.get === 'function') {
    try {
      return ns.get(ns.idFromName('global'));
    } catch {
      return null;
    }
  }
  return null;
}

function acquireLocalSlot(clientIp, maxConnections, maxPerIp) {
  if (activeSessions >= maxConnections) {
    return { ok: false, code: 'CAPACITY_FULL', active: activeSessions, mode: 'local' };
  }
  const ipCount = activeByIp.get(clientIp) || 0;
  if (clientIp !== 'unknown' && ipCount >= maxPerIp) {
    return { ok: false, code: 'IP_LIMIT', active: activeSessions, mode: 'local' };
  }
  activeSessions += 1;
  if (clientIp !== 'unknown') activeByIp.set(clientIp, ipCount + 1);
  return { ok: true, active: activeSessions, mode: 'local' };
}

function releaseLocalSlot(clientIp) {
  activeSessions = Math.max(0, activeSessions - 1);
  if (clientIp !== 'unknown') {
    const cur = (activeByIp.get(clientIp) || 1) - 1;
    if (cur <= 0) activeByIp.delete(clientIp);
    else activeByIp.set(clientIp, cur);
  }
}

async function acquireSlot(env, sessionId, clientIp, maxConnections, maxPerIp) {
  const stub = getSlotStub(env);
  if (!stub) return acquireLocalSlot(clientIp, maxConnections, maxPerIp);
  try {
    const res = await stub.fetch('https://slot-coordinator/acquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        ip: clientIp,
        maxConnections,
        maxPerIp,
        ttlMs: DO_SLOT_TTL_MS,
      }),
    });
    const data = await res.json();
    if (data && data.ok) {
      return { ok: true, active: Number(data.active) || 1, mode: 'do' };
    }
    if (data && (data.code === 'CAPACITY_FULL' || data.code === 'IP_LIMIT')) {
      return { ok: false, code: data.code, active: Number(data.active) || 0, mode: 'do' };
    }
  } catch {
    // Fallback ke penghitung memori isolate jika Durable Object gagal dijangkau
  }
  return acquireLocalSlot(clientIp, maxConnections, maxPerIp);
}

async function heartbeatSlot(env, sessionId, clientIp, maxConnections, maxPerIp) {
  const stub = getSlotStub(env);
  if (!stub) return null;
  try {
    const res = await stub.fetch('https://slot-coordinator/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        ip: clientIp,
        ttlMs: DO_SLOT_TTL_MS,
        maxConnections,
        maxPerIp,
        reacquire: true,
      }),
    });
    const data = await res.json();
    return typeof data?.active === 'number' ? data.active : null;
  } catch {
    return null;
  }
}

async function releaseSlot(env, mode, sessionId, clientIp) {
  if (mode !== 'do') {
    releaseLocalSlot(clientIp);
    return;
  }
  const stub = getSlotStub(env);
  if (!stub) return;
  try {
    await stub.fetch('https://slot-coordinator/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
  } catch {
    // TTL di Durable Object akan membersihkan slot secara otomatis
  }
}

async function getActiveSlotCount(env) {
  const stub = getSlotStub(env);
  if (!stub) return { active: activeSessions, scope: 'isolate' };
  try {
    const res = await stub.fetch('https://slot-coordinator/stats');
    const data = await res.json();
    if (typeof data?.active === 'number') {
      return { active: data.active, scope: 'global-do' };
    }
  } catch {
    // fallback ke penghitung memori isolate
  }
  return { active: activeSessions, scope: 'isolate' };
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

function formatHostForUrl(host) {
  const cleanHost = String(host || '').trim().replace(/^\[|\]$/g, '');
  return cleanHost.includes(':') ? `[${cleanHost}]` : cleanHost;
}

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
    for (let i = 0; i < tokens.length; i++) {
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
  if (g[0] === 0x2001 && (g[1] === 0x0000 || (g[1] & 0xfff0) === 0x0010 || (g[1] & 0xfff0) === 0x0020 || g[1] === 0x0db8)) return true;
  if (g[0] === 0x2002) return true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
  if ((g[0] & 0xff00) === 0xff00) return true;
  return false;
}

function isBlockedTarget(host) {
  if (typeof host !== 'string') return true;
  const h = host.trim().replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!h || h.length > 253 || /[\s\r\n\0/\\@?#]/.test(h)) return true;
  if (h.includes(':')) {
    return isPrivateIPv6(h);
  }
  if (
    BLOCKED_HOSTS.has(h) ||
    h.endsWith('.local') ||
    h.endsWith('.localhost') ||
    h.endsWith('.internal') ||
    h.endsWith('.home.arpa')
  ) {
    return true;
  }
  // Tolak format IPv4 alternatif (desimal murni, hex, oktal, atau singkat seperti 127.1)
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

function isValidPublicPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535 && !BLOCKED_PORTS.has(port);
}

function clean(val, max = 256) {
  return String(val ?? '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, max);
}

function cleanSecret(val, max = 256) {
  return String(val ?? '').replace(/[\r\n\0]+/g, '').slice(0, max);
}

function cleanUpstreamText(val, max = 160) {
  return String(val ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max);
}

function publicError(message) {
  const err = new Error(message);
  err.isPublic = true;
  return err;
}

function safeWorkerErrorMessage(err, fallback) {
  if (err && typeof err === 'object') {
    if (err.isPublic === true && typeof err.message === 'string' && err.message.trim()) {
      return err.message;
    }
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return 'Waktu tunggu server radio habis.';
    }
  }
  return fallback;
}

function parseAllowedOrigins(env) {
  return (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function isOriginAllowed(request, env) {
  const origin = (request.headers.get('Origin') || '').trim();
  const allowed = parseAllowedOrigins(env);
  if (allowed.length === 0 || allowed.includes('*')) return origin !== 'null';
  return Boolean(origin && origin !== 'null' && allowed.includes(origin));
}

function corsHeaders(request, env) {
  const origin = (request.headers.get('Origin') || '').trim();
  const allowed = parseAllowedOrigins(env);
  const out = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Vary': 'Origin',
  };
  if (allowed.length === 0 || allowed.includes('*')) {
    out['Access-Control-Allow-Origin'] = '*';
  } else if (origin && origin !== 'null' && allowed.includes(origin)) {
    out['Access-Control-Allow-Origin'] = origin;
  }
  return out;
}

async function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a ?? ''))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b ?? ''))),
  ]);
  const ab = new Uint8Array(hashA);
  const bb = new Uint8Array(hashB);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function base64UrlEncode(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function verifyTokenOrTicket(provided, secret) {
  if (!secret) return true;
  if (!provided || typeof provided !== 'string') return false;
  if (await timingSafeEqualStr(provided, secret)) return true;

  // Format tiket HMAC sementara dari server ShawtLive: v1.<expUnix>.<nonce>.<sig>
  const parts = provided.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const exp = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const data = new TextEncoder().encode(`v1.${parts[1]}.${parts[2]}`);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
  const valid = await timingSafeEqualStr(base64UrlEncode(sig), parts[3]);
  if (!valid) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (USED_TICKET_NONCES.size > 2000) {
    for (const [k, expAt] of USED_TICKET_NONCES) {
      if (expAt <= nowSec) USED_TICKET_NONCES.delete(k);
    }
    if (USED_TICKET_NONCES.size > 2000) {
      const oldest = USED_TICKET_NONCES.keys().next().value;
      if (oldest !== undefined) USED_TICKET_NONCES.delete(oldest);
    }
  }
  const nonceKey = `${parts[1]}.${parts[2]}`;
  const prevExp = USED_TICKET_NONCES.get(nonceKey);
  if (prevExp && prevExp > nowSec) return false;
  USED_TICKET_NONCES.set(nonceKey, Math.min(exp, nowSec + 180));
  return true;
}

function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function mimeForCodec(codec) {
  if (codec === 'ogg' || codec === 'opus' || codec === 'flac') return 'application/ogg';
  if (codec === 'aac') return 'audio/aacp';
  return 'audio/mpeg';
}

function buildIcecastReq(cfg, method) {
  const mount = clean(cfg.mountpoint || '/stream').replace(/\s+/g, '');
  const safeMount = (mount.startsWith('/') ? mount : `/${mount}`).replace(/^\/+/, '/');
  const user = clean(cfg.username || 'source', 128) || 'source';
  const pass = cleanSecret(cfg.password, 256);
  const info = cfg.streamInfo || {};
  const enc = cfg.encoding || {};
  const lines = [];
  if (method === 'PUT') {
    lines.push(`PUT ${safeMount} HTTP/1.1`);
    lines.push(`Host: ${formatHostForUrl(clean(cfg.host))}:${cfg.port}`);
    lines.push('Expect: 100-continue');
  } else if (method === 'ICE1') {
    lines.push(`SOURCE ${safeMount} ICE/1.0`);
    lines.push(`Host: ${formatHostForUrl(clean(cfg.host))}:${cfg.port}`);
  } else {
    lines.push(`SOURCE ${safeMount} HTTP/1.0`);
    lines.push(`Host: ${formatHostForUrl(clean(cfg.host))}:${cfg.port}`);
  }
  lines.push(`Authorization: Basic ${toBase64(`${user}:${pass}`)}`);
  lines.push('User-Agent: ShawtLive-Worker/1.0');
  lines.push(`Content-Type: ${mimeForCodec(enc.codec)}`);
  lines.push(`ice-name: ${clean(info.name) || 'ShawtLive Broadcast'}`);
  if (info.genre) lines.push(`ice-genre: ${clean(info.genre)}`);
  if (info.description) lines.push(`ice-description: ${clean(info.description)}`);
  if (info.url) lines.push(`ice-url: ${clean(info.url)}`);
  if (info.irc) lines.push(`ice-irc: ${clean(info.irc)}`);
  if (info.icq) lines.push(`ice-icq: ${clean(info.icq)}`);
  if (info.aim) lines.push(`ice-aim: ${clean(info.aim)}`);
  lines.push(`ice-public: ${info.isPublic ? '1' : '0'}`);
  lines.push(`ice-audio-info: bitrate=${Number(enc.bitrate) || 128};channels=${Number(enc.channels) === 1 ? 1 : 2};samplerate=${Number(enc.sampleRate) || 44100}`);
  return `${lines.join('\r\n')}\r\n\r\n`;
}

function extractFinalHttpStatusLine(rawResponse) {
  const lines = String(rawResponse ?? '').split(/\r?\n/);
  let lastStatusLine = '';
  let firstNonEmpty = '';
  for (const line of lines) {
    const cleanLine = cleanUpstreamText(line, 160);
    if (!cleanLine) continue;
    if (!firstNonEmpty) firstNonEmpty = cleanLine;
    if (/^(?:HTTP\/1\.\d|ICY|ICE\/1\.\d)\s+\d{3}\b/i.test(cleanLine)) {
      lastStatusLine = cleanLine;
    }
  }
  return lastStatusLine || firstNonEmpty;
}

function isIcecastSuccessStatusLine(statusLine) {
  return /^(?:HTTP\/1\.\d|ICY|ICE\/1\.\d)\s+(100|200)\b/i.test(String(statusLine || '').trim());
}

function shouldFallbackIcecastPutToSource(statusLine) {
  const s = String(statusLine || '').trim();
  if (!s) return true;
  if (!/^(?:HTTP\/1\.\d|ICY|ICE\/1\.\d)\s+\d{3}\b/i.test(s)) return true;
  return /^(?:HTTP|ICE)\/1\.\d\s+(400|405|411|417|501)\b/i.test(s);
}

function explainShoutcastRejection(rawResponse) {
  const text = cleanUpstreamText(rawResponse, 160);
  if (!text) {
    return 'SHOUTcast menutup koneksi tanpa respons. Periksa kecocokan SSL/TLS, port dasar (source di port + 1), dan versi SHOUTcast.';
  }
  if (/already connected|already in use|busy|source.*connected/i.test(text)) {
    return `SHOUTcast menolak koneksi: stream/SID sedang dipakai penyiar lain (${text}).`;
  }
  if (/full|max.*source|max.*client|limit/i.test(text)) {
    return `SHOUTcast menolak koneksi: batas sumber/pendengar server penuh (${text}).`;
  }
  if (/invalid|unauthorized|password|denied|forbidden|401|403/i.test(text)) {
    return `SHOUTcast menolak kredensial: ${text}. Periksa password source, DJ username (v2), dan SID.`;
  }
  if (/sid|stream not found|unknown stream|no such stream/i.test(text)) {
    return `SHOUTcast menolak koneksi: Stream ID (SID) tidak ditemukan (${text}).`;
  }
  return `SHOUTcast menolak koneksi: ${text}`;
}

function formatIcecastMethodLabel(method) {
  if (method === 'ICE1') return 'SOURCE ICE/1.0';
  if (method === 'SOURCE') return 'SOURCE';
  if (method === 'PUT') return 'PUT';
  return 'PUT/SOURCE';
}

function explainIcecastRejection(cfg, statusLine, triedFallback, method, fallbackFrom) {
  if (cfg.protocol === 'radioco' && /401|403|invalid password|unauthorized/i.test(statusLine)) {
    return 'Radio.co menolak koneksi. Pastikan jadwal Live Event aktif dan password benar.';
  }
  const tlsNote = cfg.tls ? 'TLS' : 'non-TLS';
  const methodNote = formatIcecastMethodLabel(method);
  if (/401|unauthorized|invalid password/i.test(statusLine)) {
    return `Otentikasi ditolak (401 — ${methodNote}, ${tlsNote}: ${statusLine}). Periksa username ("source" vs username DJ), password source/DJ (bukan password login panel), atau mountpoint server.`;
  }
  if (/403/.test(statusLine)) {
    return `Akses ditolak (403 — ${methodNote}, ${tlsNote}: ${statusLine}). Mountpoint mungkin sedang dipakai penyiar lain atau kredensial salah.`;
  }
  if (/404/.test(statusLine)) {
    return 'Mountpoint tidak ditemukan (404). Periksa penulisan mountpoint di panel server (contoh: /, /stream, atau /live).';
  }
  if (!statusLine) {
    const modeNote = triedFallback
      ? fallbackFrom
        ? `${formatIcecastMethodLabel(fallbackFrom)} → ${methodNote}`
        : method === 'PUT'
          ? 'SOURCE → PUT'
          : 'PUT → SOURCE'
      : methodNote;
    if (cfg.protocol === 'radioco') {
      return `Radio.co menutup koneksi tanpa respons (${modeNote}, ${tlsNote}). Periksa SSL/TLS, port, jadwal Live Event, atau coba tipe SHOUTcast jika panel memakai kredensial DJ SHOUTcast.`;
    }
    return `Server menutup koneksi tanpa respons (${modeNote}, ${tlsNote}). Periksa kecocokan SSL/TLS, port source/DJ (bukan port listener/panel), username ("source" vs username DJ), mountpoint sesuai panel (/, /stream, /live), atau coba tipe SHOUTcast bila server bukan Icecast murni.`;
  }
  return `Server menolak koneksi: ${statusLine}`;
}

function buildShoutcastHeaders(cfg) {
  const info = cfg.streamInfo || {};
  const enc = cfg.encoding || {};
  const lines = [
    `content-type:${enc.codec === 'aac' ? 'audio/aacp' : 'audio/mpeg'}`,
    `icy-name:${clean(info.name) || 'ShawtLive Broadcast'}`,
    `icy-genre:${clean(info.genre) || 'Various'}`,
  ];
  const infoUrl = clean(info.url);
  if (infoUrl) lines.push(`icy-url:${infoUrl}`);
  lines.push(
    `icy-irc:${clean(info.irc) || 'N/A'}`,
    `icy-icq:${clean(info.icq) || 'N/A'}`,
    `icy-aim:${clean(info.aim) || 'N/A'}`,
    `icy-pub:${info.isPublic ? '1' : '0'}`,
    `icy-br:${Number(enc.bitrate) || 128}`,
    `icy-sr:${Number(enc.sampleRate) || 44100}`,
    'icy-reset:1',
    '',
    '',
  );
  return lines.join('\r\n');
}

function inspectWorkerMetadataResponse(protocol, status, bodyText) {
  if (status < 200 || status >= 300) {
    if (status === 401 || status === 403) {
      return {
        ok: false,
        fatal: true,
        reason: `Otentikasi pembaruan judul ditolak server (HTTP ${status}). Periksa password/username admin atau source.`,
      };
    }
    return { ok: false, fatal: false, reason: `Server menolak pembaruan judul siaran (HTTP ${status}).` };
  }
  if (protocol === 'shoutcast1' || protocol === 'shoutcast2') {
    const text = String(bodyText || '');
    if (
      /\b(invalid password|invalid administrator password|wrong password|unauthorized|not authorized|access denied)\b/i.test(text)
    ) {
      return { ok: false, fatal: true, reason: 'Password admin/source SHOUTcast ditolak saat memperbarui judul siaran.' };
    }
    if (/\b(stream not found|no such stream|invalid sid|unknown stream)\b/i.test(text)) {
      return { ok: false, fatal: true, reason: 'Stream ID (SID) SHOUTcast tidak ditemukan atau belum aktif.' };
    }
    if (/<form\b/i.test(text) && /type\s*=\s*["']?password["']?/i.test(text)) {
      return { ok: false, fatal: true, reason: 'SHOUTcast meminta login admin (password ditolak untuk pembaruan judul).' };
    }
  }
  return { ok: true, fatal: false };
}

async function sendHttpMetadataOverSocket({
  hostname,
  hostHeader,
  port,
  tls,
  pathAndQuery,
  extraHeaders,
  maxBytes = 24 * 1024,
  breakAfterHeaderBytes = 2048,
}) {
  const socket = connect(
    { hostname, port },
    { secureTransport: tls ? 'on' : 'off', allowHalfOpen: false },
  );
  const w = socket.writable.getWriter();
  const r = socket.readable.getReader();
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  try {
    const reqLines = [
      `GET ${pathAndQuery} HTTP/1.0`,
      `Host: ${hostHeader}`,
      'Connection: close',
    ];
    for (const [k, v] of Object.entries(extraHeaders || {})) {
      reqLines.push(`${k}: ${clean(v, 512)}`);
    }
    reqLines.push('', '');
    await w.write(enc.encode(reqLines.join('\r\n')));

    let raw = '';
    const deadline = Date.now() + 6000;
    while (raw.length < maxBytes) {
      const rem = deadline - Date.now();
      if (rem <= 0) break;
      const { value, done } = await readWithTimeout(r, rem);
      if (value && value.byteLength > 0) {
        raw += dec.decode(value, { stream: !done });
        if (breakAfterHeaderBytes > 0 && raw.includes('\r\n\r\n') && raw.length >= breakAfterHeaderBytes) {
          break;
        }
      }
      if (done) break;
    }

    const headerEnd = raw.indexOf('\r\n\r\n');
    const head = headerEnd >= 0 ? raw.slice(0, headerEnd) : raw;
    const bodyText = headerEnd >= 0 ? raw.slice(headerEnd + 4) : '';
    const statusLine = head.split(/\r?\n/)[0] || '';
    const match = statusLine.match(/^(?:HTTP\/\d\.\d|ICY)\s+(\d{3})/i);
    if (!match) {
      throw new Error('Respons HTTP server tidak valid.');
    }
    return { status: Number.parseInt(match[1], 10), text: bodyText };
  } finally {
    try { r.releaseLock(); } catch {}
    try { w.releaseLock(); } catch {}
    try { await socket.close(); } catch {}
  }
}

function normalizeWorkerMount(mountpoint) {
  const raw = clean(mountpoint || '/stream', 128).replace(/\s+/g, '');
  if (!raw) return '/stream';
  return (raw.startsWith('/') ? raw : `/${raw}`).replace(/^\/+/, '/');
}

function toWorkerListenerInt(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return Math.floor(val);
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number.parseInt(val.trim(), 10);
  return null;
}

function workerListenUrlMatchesMount(listenurl, targetMount) {
  const raw = String(listenurl ?? '').trim();
  if (!raw) return false;
  try {
    return new URL(raw).pathname.replace(/^\/+/, '/') === targetMount;
  } catch {
    return (raw.startsWith('/') ? raw : `/${raw}`).split(/[?#]/)[0].replace(/^\/+/, '/') === targetMount;
  }
}

function parseWorkerListenerCount(protocol, text, mountpoint) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      if (data.listeners) {
        const current = toWorkerListenerInt(data.listeners.current);
        if (current !== null) return current;
      }
      const direct = toWorkerListenerInt(data.listeners);
      if (direct !== null) return direct;
      const scCurrent = toWorkerListenerInt(data.currentlisteners);
      if (scCurrent !== null) return scCurrent;
      if (data.icestats?.source) {
        const sources = Array.isArray(data.icestats.source) ? data.icestats.source : [data.icestats.source];
        const target = normalizeWorkerMount(mountpoint);
        const match = sources.find((s) => workerListenUrlMatchesMount(s?.listenurl, target));
        const picked = match ?? (sources.length === 1 ? sources[0] : undefined);
        if (picked) {
          const count = toWorkerListenerInt(picked.listeners);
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

async function fetchListenerStatsOverSocket(params) {
  const protocol = params?.protocol;
  if (!['icecast', 'radioco', 'shoutcast1', 'shoutcast2'].includes(protocol)) {
    return { ok: false, listeners: null };
  }
  if (isBlockedTarget(params.host)) {
    return { ok: false, listeners: null };
  }
  const port = Number(params.port);
  if (!isValidPublicPort(port)) {
    return { ok: false, listeners: null };
  }
  const tls = Boolean(params.tls);
  const rawHostname = String(params.host || '').trim().replace(/^\[|\]$/g, '');
  const safeHost = formatHostForUrl(params.host);
  const hostHeader = port === (tls ? 443 : 80) ? safeHost : `${safeHost}:${port}`;
  const mount = normalizeWorkerMount(params.customStatsMount || params.mountpoint);
  const rawSid = Number(params.shoutcastSid ?? 1);
  const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;

  const paths =
    protocol === 'icecast' || protocol === 'radioco'
      ? ['/status-json.xsl']
      : protocol === 'shoutcast1'
        ? ['/7.html', '/stats?sid=1&json=1']
        : [`/stats?sid=${sid}&json=1`, '/7.html'];

  for (const pathAndQuery of paths) {
    try {
      const sockRes = await sendHttpMetadataOverSocket({
        hostname: rawHostname,
        hostHeader,
        port,
        tls,
        pathAndQuery,
        extraHeaders: { 'User-Agent': 'Mozilla/5.0 (ShawtLive; BUTT-compatible)' },
        maxBytes: 96 * 1024,
        breakAfterHeaderBytes: 0,
      });
      if (sockRes.status >= 200 && sockRes.status < 300) {
        const listeners = parseWorkerListenerCount(protocol, sockRes.text, mount);
        if (typeof listeners === 'number') {
          return { ok: true, listeners };
        }
      }
    } catch {
      // try next stats endpoint candidate
    }
  }
  return { ok: false, listeners: null };
}

async function sendMetadataToUpstream(params, { preferSocket = false } = {}) {
  const protocol = params?.protocol;
  if (!['icecast', 'radioco', 'shoutcast1', 'shoutcast2'].includes(protocol)) {
    return { ok: false, status: 400, error: 'Protokol server tidak didukung.' };
  }
  if (isBlockedTarget(params.host)) {
    return { ok: false, status: 400, error: 'Host tidak diizinkan.' };
  }
  const port = Number(params.port);
  if (!isValidPublicPort(port)) {
    return { ok: false, status: 400, error: 'Port tidak valid atau diblokir.' };
  }

  const song = cleanUpstreamText(params.song, 300);
  if (!song) {
    return { ok: false, status: 400, error: 'Judul siaran kosong.' };
  }

  const tls = Boolean(params.tls);
  const scheme = tls ? 'https' : 'http';
  const rawHostname = String(params.host || '').trim().replace(/^\[|\]$/g, '');
  const safeHost = formatHostForUrl(params.host);
  const hostHeader = port === (tls ? 443 : 80) ? safeHost : `${safeHost}:${port}`;
  const ua = 'Mozilla/5.0 (ShawtLive; BUTT-compatible)';
  const candidates = [];

  if (protocol === 'icecast' || protocol === 'radioco') {
    const rawMount = clean(params.mountpoint || '/stream').replace(/\s+/g, '');
    const mount = rawMount.startsWith('/') ? rawMount : `/${rawMount}`;
    const user = clean(params.username || 'source', 128) || 'source';
    const pass = cleanSecret(params.password, 256);
    const path = `/admin/metadata?mode=updinfo&mount=${encodeURIComponent(mount)}&song=${encodeURIComponent(song)}`;
    candidates.push({
      path,
      headers: { Authorization: `Basic ${toBase64(`${user}:${pass}`)}`, 'User-Agent': ua },
    });
  } else {
    const pass = cleanSecret(params.password, 256);
    const rawUser = clean(params.username || '', 128);
    const user = rawUser && rawUser.toLowerCase() !== 'source' ? rawUser : '';
    const rawSid = Number(params.shoutcastSid ?? 1);
    const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;
    const encSong = encodeURIComponent(song);
    const encPass = encodeURIComponent(pass);
    if (protocol === 'shoutcast2' && user) {
      const combined = `${user}:${pass}`;
      candidates.push({
        path: `/admin.cgi?pass=${encodeURIComponent(combined)}&sid=${sid}&mode=updinfo&song=${encSong}`,
        headers: { 'User-Agent': ua },
      });
      candidates.push({
        path: `/admin.cgi?pass=${encPass}&sid=${sid}&mode=updinfo&song=${encSong}`,
        headers: { Authorization: `Basic ${toBase64(combined)}`, 'User-Agent': ua },
      });
    }
    candidates.push({
      path: `/admin.cgi?pass=${encPass}&sid=${sid}&mode=updinfo&song=${encSong}`,
      headers: { 'User-Agent': ua },
    });
    candidates.push({
      path: `/admin.cgi?pass=${encPass}&sid=${sid}&mode=updinfo&song=${encSong}`,
      headers: { Authorization: `Basic ${toBase64(`admin:${pass}`)}`, 'User-Agent': ua },
    });
    if (protocol === 'shoutcast1' || sid === 1) {
      candidates.push({
        path: `/admin.cgi?mode=updinfo&pass=${encPass}&song=${encSong}`,
        headers: { 'User-Agent': ua },
      });
    }
  }

  let lastStatus = 502;
  let lastError = 'Gagal mengirim metadata ke server radio tujuan.';
  let socketFallback = preferSocket;

  for (const cand of candidates) {
    let status = 0;
    let text = '';
    let gotResponse = false;

    if (!socketFallback) {
      try {
        const res = await fetch(`${scheme}://${safeHost}:${port}${cand.path}`, {
          headers: cand.headers,
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        status = res.status;
        text = (await res.text()).slice(0, 16 * 1024);
        gotResponse = true;
      } catch {
        socketFallback = true;
      }
    }

    if (!gotResponse) {
      try {
        const sockRes = await sendHttpMetadataOverSocket({
          hostname: rawHostname,
          hostHeader,
          port,
          tls,
          pathAndQuery: cand.path,
          extraHeaders: cand.headers,
        });
        status = sockRes.status;
        text = sockRes.text;
        gotResponse = true;
      } catch {
        gotResponse = false;
      }
    }

    if (gotResponse) {
      const check = inspectWorkerMetadataResponse(protocol, status, text);
      if (check.ok) {
        return { ok: true, status };
      }
      lastStatus = status;
      lastError = check.reason || `Server menolak pembaruan judul siaran (HTTP ${status}).`;
      if (check.fatal || status === 401 || status === 403 || (status >= 200 && status < 300)) {
        return { ok: false, status: lastStatus, error: lastError };
      }
    }
  }

  return { ok: false, status: lastStatus, error: lastError };
}

async function handleMetadata(request, env, headers) {
  const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };
  const authHeader = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await verifyTokenOrTicket(authHeader, env.RELAY_TOKEN))) {
    return new Response(JSON.stringify({ ok: false, error: 'Token worker tidak valid.' }), { status: 401, headers: jsonHeaders });
  }
  const parsed = await readJsonLimited(request, MAX_METADATA_BODY_BYTES);
  if (!parsed.ok) {
    return new Response(JSON.stringify({ ok: false, error: parsed.error }), { status: parsed.status, headers: jsonHeaders });
  }
  const body = parsed.data;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return new Response(JSON.stringify({ ok: false, error: 'Permintaan tidak valid.' }), { status: 400, headers: jsonHeaders });
  }
  const result = await sendMetadataToUpstream(body, { preferSocket: true });
  if (result.ok) {
    return new Response(JSON.stringify({ ok: true, status: result.status }), {
      status: 200,
      headers: jsonHeaders,
    });
  }
  const httpStatus = result.status === 400 ? 400 : 502;
  return new Response(JSON.stringify({ ok: false, status: result.status, error: result.error }), {
    status: httpStatus,
    headers: jsonHeaders,
  });
}

const LOCKED_BITRATES = [32, 40, 48, 56, 64];
const LOCKED_BITRATE_SET = new Set(LOCKED_BITRATES);

function getPolicy(env) {
  const locked =
    env.LOCKED_PROFILE !== undefined && env.LOCKED_PROFILE !== ''
      ? String(env.LOCKED_PROFILE).toLowerCase() !== 'false'
      : DEFAULT_LOCKED_PROFILE;
  const maxConnections = Math.max(
    1,
    Number.parseInt(env.MAX_CONNECTIONS || String(DEFAULT_MAX_CONNECTIONS), 10) || DEFAULT_MAX_CONNECTIONS,
  );
  const maxPendingBytes = Math.max(
    16384,
    Number.parseInt(env.MAX_PENDING_BYTES || (locked ? '65536' : '131072'), 10) || (locked ? 65536 : 131072),
  );
  return {
    locked,
    maxConnections,
    maxPendingBytes,
    maxFrameBytes: 32768,
    maxBytesPerSec: locked ? 14336 : 96000, // 64 kbps CBR = 8 KB/s + headroom burst
    maxFramesPerSec: locked ? 20 : 80,
    allowedBitrates: LOCKED_BITRATES,
    codec: 'mp3',
    engine: 'client-mp3',
    bitrateMode: 'cbr',
    sampleRate: 44100,
    channels: 1,
    bufferSize: 4096,
    batchMs: locked ? 250 : 80,
    pingIntervalMs: locked ? 15000 : 5000,
  };
}

function validateLockedEncoding(enc) {
  if (!enc || typeof enc !== 'object') return 'Parameter encoding tidak valid.';
  const mode = enc.mode === 'server-ffmpeg' ? 'server-ffmpeg' : 'client-mp3';
  if (mode !== 'client-mp3') return 'Jalur ini hanya mendukung encoder MP3 dari browser.';
  if (enc.codec !== 'mp3') return 'Jalur ini terkunci pada codec MP3.';
  if (!LOCKED_BITRATE_SET.has(Number(enc.bitrate))) return 'Bitrate pada jalur ini dibatasi 32 hingga 64 kbps.';
  if (Number(enc.channels) !== 1) return 'Kanal pada jalur ini terkunci pada Mono (1 kanal).';
  if (Number(enc.sampleRate) !== 44100) return 'Sample rate pada jalur ini terkunci pada 44100 Hz.';
  if (enc.bitrateMode && enc.bitrateMode !== 'cbr') return 'Mode bitrate pada jalur ini terkunci pada CBR.';
  return null;
}

async function readWithTimeout(reader, timeoutMs = 10000) {
  let timer;
  try {
    return await Promise.race([
      reader.read(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Waktu jabat tangan (handshake) server habis.')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readHandshakeUntil(reader, decoder, predicate, timeoutMs = 10000, maxBytes = 8192, settleOpts = null) {
  const deadline = Date.now() + timeoutMs;
  let buffer = '';
  let nextRead = null;
  while (true) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error('Waktu jabat tangan (handshake) server habis.');
    }
    const shouldSettle = Boolean(settleOpts?.predicate && settleOpts.predicate(buffer));
    const currentRead = nextRead || reader.read();
    nextRead = null;
    let timer;
    const waitMs = shouldSettle ? Math.min(remaining, settleOpts.delayMs || 250) : remaining;
    const outcome = await Promise.race([
      currentRead.then((res) => ({ kind: 'data', res })),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ kind: shouldSettle ? 'settle' : 'timeout' }), waitMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (outcome.kind === 'settle') {
      return { buffer, pendingRead: currentRead };
    }
    if (outcome.kind === 'timeout') {
      throw new Error('Waktu jabat tangan (handshake) server habis.');
    }
    const { value, done } = outcome.res;
    if (value && value.byteLength > 0) {
      buffer += decoder.decode(value, { stream: !done });
      if (buffer.length > maxBytes) {
        throw new Error('Respons handshake server terlalu panjang.');
      }
      if (predicate(buffer)) return { buffer, pendingRead: null };
    }
    if (done) return { buffer, pendingRead: null };
  }
}

function isValidProtocol(raw) {
  return raw === 'icecast' || raw === 'shoutcast1' || raw === 'shoutcast2' || raw === 'radioco';
}

async function handleWebSocket(request, env, ctx) {
  const policy = getPolicy(env);
  const { maxConnections, maxPendingBytes, maxFrameBytes, maxBytesPerSec, maxFramesPerSec } = policy;
  const maxPerIp = Math.max(
    1,
    Math.min(maxConnections, Number.parseInt(env.MAX_CONNECTIONS_PER_IP || '3', 10) || 3),
  );
  const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim();
  const sessionId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  try {
    server.binaryType = 'arraybuffer';
  } catch {
    // Abaikan bila runtime tidak mengizinkan setter binaryType
  }
  server.accept();

  const sendJson = (obj) => {
    try {
      server.send(JSON.stringify(obj));
    } catch {
      // socket already closed
    }
  };

  let slot = null;
  let currentActive = 0;
  let released = false;
  let connecting = false;
  let tcpSocket = null;
  let writer = null;
  let reader = null;
  let writeChain = Promise.resolve();
  let ready = false;
  let activeConnectCfg = null;
  let bytesSent = 0;
  let binaryFramesIn = 0;
  let binaryBytesIn = 0;
  let writeErrors = 0;
  let upstreamReadBytes = 0;
  let upstreamTailSnippet = '';
  let pendingBytes = 0;
  let droppedFrames = 0;
  let stallSince = 0;
  let lastActivityAt = Date.now();
  let textWindowStart = Date.now();
  let textWindowCount = 0;
  let metaWindowStart = Date.now();
  let metaWindowCount = 0;
  let statsWindowStart = Date.now();
  let statsWindowCount = 0;
  let rateWindowStart = Date.now();
  let rateWindowBytes = 0;
  let rateWindowFrames = 0;
  let overLimitStreak = 0;

  let idleTimer = null;
  let heartbeatTimer = null;
  let doHeartbeatTimer = null;

  const cleanup = (code = 1000, reason = 'Closed') => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (doHeartbeatTimer !== null) {
      clearInterval(doHeartbeatTimer);
      doHeartbeatTimer = null;
    }
    if (!released) {
      released = true;
      if (slot && slot.ok) {
        const slotMode = slot.mode;
        slot = null;
        const rel = releaseSlot(env, slotMode, sessionId, clientIp);
        if (ctx?.waitUntil) ctx.waitUntil(rel);
        else void rel;
      }
    }
    connecting = false;
    ready = false;
    activeConnectCfg = null;
    const r = reader;
    reader = null;
    const w = writer;
    writer = null;
    const sock = tcpSocket;
    tcpSocket = null;
    if (r) {
      const cancelTask = r.cancel().catch(() => {}).finally(() => {
        try { r.releaseLock(); } catch {}
      });
      if (ctx?.waitUntil) ctx.waitUntil(cancelTask);
      else void cancelTask;
    }
    try { w?.releaseLock(); } catch {}
    try { sock?.close(); } catch {}
    try { server.close(code, reason); } catch {}
  };

  idleTimer = setTimeout(() => {
    if (!ready && !connecting && !released) {
      sendJson({ type: 'error', code: 'TIMEOUT', message: 'Tidak ada perintah koneksi yang diterima.' });
      cleanup(1008, 'Idle timeout');
    }
  }, 15000);

  heartbeatTimer = setInterval(() => {
    if (released) return;
    if (Date.now() - lastActivityAt > 60000) {
      sendJson({ type: 'error', code: 'HEARTBEAT_TIMEOUT', message: 'Koneksi tidak aktif terlalu lama dan diputus otomatis.' });
      cleanup(1001, 'Heartbeat timeout');
    }
  }, 15000);

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  async function drainUpstreamReadable(r, initialReadPromise) {
    let nextRead = initialReadPromise || null;
    try {
      while (!released && reader === r) {
        const res = await (nextRead || r.read());
        nextRead = null;
        if (!res || res.done) break;
        const val = res.value;
        if (val && val.byteLength > 0) {
          upstreamReadBytes += val.byteLength;
          if (upstreamTailSnippet.length < 512) {
            upstreamTailSnippet += cleanUpstreamText(
              decoder.decode(val, { stream: true }),
              512 - upstreamTailSnippet.length,
            );
          }
        }
      }
    } catch {
      // Soket ditutup atau reader dibatalkan saat cleanup
    }
  }

  async function openUpstream(cfg) {
    if (isBlockedTarget(cfg.host)) {
      throw publicError('Alamat host tujuan tidak diizinkan.');
    }
    const basePort = Number(cfg.port);
    if (!isValidPublicPort(basePort)) {
      throw publicError('Port server tidak valid atau diblokir.');
    }
    const isShoutcast = cfg.protocol === 'shoutcast1' || cfg.protocol === 'shoutcast2';
    const targetPort = isShoutcast ? basePort + 1 : basePort;
    if (!isValidPublicPort(targetPort)) {
      throw publicError('Port sumber (source) server tidak valid atau melebihi 65535.');
    }

    const cleanHost = cfg.host.trim().replace(/^\[|\]$/g, '');
    const socket = connect(
      { hostname: cleanHost, port: targetPort },
      { secureTransport: cfg.tls ? 'on' : 'off', allowHalfOpen: false },
    );
    const w = socket.writable.getWriter();
    const r = socket.readable.getReader();
    let pendingRead = null;

    try {
      if (isShoutcast) {
        const encCodec = cfg.encoding?.codec;
        if (encCodec && encCodec !== 'mp3' && encCodec !== 'aac') {
          throw publicError(`SHOUTcast hanya mendukung codec MP3 atau AAC (saat ini: ${String(encCodec).toUpperCase()}).`);
        }
        const pass = cleanSecret(cfg.password, 256);
        const rawUser = clean(cfg.username, 128);
        const user = rawUser && rawUser.toLowerCase() !== 'source' ? rawUser : '';
        const sid = Number.isInteger(cfg.shoutcastSid) && cfg.shoutcastSid > 1 ? cfg.shoutcastSid : 1;
        const line = cfg.protocol === 'shoutcast2'
          ? `${user ? `${user}:${pass}` : pass}${sid > 1 ? `:#${sid}` : ''}\r\n`
          : `${pass}\r\n`;
        await w.write(encoder.encode(line));
        const scRead = await readHandshakeUntil(
          r,
          decoder,
          (buf) =>
            buf.includes('\r\n\r\n') ||
            buf.includes('\n\n') ||
            (/OK2|invalid|unauthorized|already connected|already in use|full|denied|forbidden|error/i.test(buf) && buf.includes('\n')),
          10000,
          8192,
          { predicate: (buf) => buf.includes('\n') && !buf.includes('OK2'), delayMs: 250 },
        );
        const resp = scRead.buffer;
        pendingRead = scRead.pendingRead;
        if (!resp.includes('OK2')) {
          throw publicError(explainShoutcastRejection(resp));
        }
        if (!/\r\n\r\n|\n\n/.test(resp) && !pendingRead) {
          let extra = '';
          const drainDeadline = Date.now() + 200;
          while (extra.length < 2048) {
            const rem = drainDeadline - Date.now();
            if (rem <= 0) break;
            const currentRead = r.read();
            let timer;
            const outcome = await Promise.race([
              currentRead.then((res) => ({ kind: 'data', res })),
              new Promise((resolve) => {
                timer = setTimeout(() => resolve({ kind: 'timeout' }), rem);
              }),
            ]);
            if (timer) clearTimeout(timer);
            if (outcome.kind === 'timeout') {
              pendingRead = currentRead;
              break;
            }
            const { value, done } = outcome.res;
            if (done) break;
            if (value && value.byteLength > 0) {
              extra += decoder.decode(value, { stream: true });
              if (/\r\n\r\n|\n\n/.test(extra)) break;
            }
          }
        }
        await w.write(encoder.encode(buildShoutcastHeaders(cfg)));
      } else {
        const method = cfg.icecastMethod === 'ICE1' ? 'ICE1' : cfg.icecastMethod === 'SOURCE' ? 'SOURCE' : 'PUT';
        const altMethod = method === 'PUT' ? 'SOURCE' : 'PUT';
        await w.write(encoder.encode(buildIcecastReq(cfg, method)));
        let resp = '';
        let readErr = null;
        try {
          const iceRead = await readHandshakeUntil(
            r,
            decoder,
            (buf) => buf.includes('\r\n\r\n') || buf.includes('\n\n') || /^(?:ICY|ICE\/1\.\d)\s+\d{3}[^\r\n]*\r?\n/i.test(buf),
            method === 'PUT' ? 5000 : 10000,
            8192,
            { predicate: (buf) => /^(?:HTTP|ICE)\/1\.\d\s+\d{3}[^\r\n]*\r?\n/i.test(buf), delayMs: 250 },
          );
          resp = iceRead.buffer;
          pendingRead = iceRead.pendingRead;
        } catch (err) {
          readErr = err;
        }
        if (readErr) {
          if (!cfg._methodFallbackTried) {
            try { await r.cancel(); } catch {}
            try { r.releaseLock(); } catch {}
            try { w.releaseLock(); } catch {}
            try { await socket.close(); } catch {}
            return openUpstream({ ...cfg, icecastMethod: altMethod, _methodFallbackTried: true, _methodFallbackFrom: method });
          }
          if (/habis/i.test(String(readErr?.message || ''))) {
            const curLabel = formatIcecastMethodLabel(method);
            const modeNote = cfg._methodFallbackTried
              ? `${formatIcecastMethodLabel(cfg._methodFallbackFrom || (method === 'PUT' ? 'SOURCE' : 'PUT'))} → ${curLabel}`
              : curLabel;
            const tlsNote = cfg.tls ? 'TLS' : 'non-TLS';
            throw publicError(`Waktu handshake server habis (${modeNote}, ${tlsNote}). Periksa SSL/TLS, port source/DJ, atau apakah host memblokir koneksi relay.`);
          }
          throw readErr;
        }
        const finalLine = extractFinalHttpStatusLine(resp);
        if (!isIcecastSuccessStatusLine(finalLine)) {
          if (
            !cfg._methodFallbackTried &&
            shouldFallbackIcecastPutToSource(finalLine)
          ) {
            try { await r.cancel(); } catch {}
            try { r.releaseLock(); } catch {}
            try { w.releaseLock(); } catch {}
            try { await socket.close(); } catch {}
            return openUpstream({ ...cfg, icecastMethod: altMethod, _methodFallbackTried: true, _methodFallbackFrom: method });
          }
          throw publicError(explainIcecastRejection(cfg, finalLine, Boolean(cfg._methodFallbackTried), method, cfg._methodFallbackFrom));
        }
      }
    } catch (err) {
      try { await r.cancel(); } catch {}
      try { r.releaseLock(); } catch {}
      try { w.releaseLock(); } catch {}
      try { await socket.close(); } catch {}
      throw err;
    }

    // Pantau jika server menutup koneksi di tengah siaran
    socket.closed.then(() => {
      if (!released) {
        const detail = upstreamTailSnippet ? ` (${upstreamTailSnippet.slice(0, 120)})` : '';
        sendJson({ type: 'error', code: 'UPSTREAM_CLOSED', message: `Server radio memutus koneksi${detail}.` });
        cleanup(1011, 'Upstream closed');
      }
    }).catch(() => {});

    return { socket, writer: w, reader: r, pendingRead };
  }

  server.addEventListener('message', async (event) => {
    if (released) return;
    if (typeof event.data === 'string') {
      const now = Date.now();
      if (event.data.length > 32768) {
        sendJson({ type: 'error', code: 'FRAME_TOO_LARGE', message: 'Pesan kontrol terlalu besar.' });
        cleanup(1009, 'Message too large');
        return;
      }
      if (now - textWindowStart >= 5000) {
        textWindowStart = now;
        textWindowCount = 0;
      }
      textWindowCount += 1;
      if (textWindowCount > 30) {
        sendJson({ type: 'error', code: 'RATE_LIMIT', message: 'Terlalu banyak pesan kontrol.' });
        cleanup(1008, 'Control flood');
        return;
      }

      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      lastActivityAt = now;

      if (msg.type === 'ping') {
        const activeNow = slot ? (slot.mode === 'local' ? activeSessions : currentActive) : 0;
        sendJson({
          type: 'pong',
          ts: msg.ts,
          active: activeNow,
          max: maxConnections,
          bytesSent,
          binaryFramesIn,
          binaryBytesIn,
          pendingBytes,
          droppedFrames,
          writeErrors,
          upstreamReadBytes,
        });
        return;
      }
      if (msg.type === 'disconnect') {
        cleanup(1000, 'Client disconnect');
        return;
      }
      if (msg.type === 'metadata') {
        const reqId = typeof msg.id === 'string' ? msg.id.slice(0, 64) : undefined;
        if (!ready || !activeConnectCfg) {
          sendJson({ type: 'metadata_result', id: reqId, ok: false, error: 'Sesi siaran belum terhubung.' });
          return;
        }
        if (now - metaWindowStart >= 60_000) {
          metaWindowStart = now;
          metaWindowCount = 0;
        }
        metaWindowCount += 1;
        if (metaWindowCount > 20) {
          sendJson({
            type: 'metadata_result',
            id: reqId,
            ok: false,
            status: 429,
            error: 'Terlalu banyak pembaruan judul siaran. Tunggu sebentar.',
          });
          return;
        }
        const song = cleanUpstreamText(msg.song, 300);
        if (!song) {
          sendJson({ type: 'metadata_result', id: reqId, ok: false, status: 400, error: 'Judul siaran kosong.' });
          return;
        }
        const cfgSnapshot = activeConnectCfg;
        const metaTask = sendMetadataToUpstream({ ...cfgSnapshot, song }, { preferSocket: true })
          .then((res) => {
            if (!released) {
              sendJson({
                type: 'metadata_result',
                id: reqId,
                ok: Boolean(res.ok),
                status: res.status,
                error: res.error,
              });
            }
          })
          .catch(() => {
            if (!released) {
              sendJson({
                type: 'metadata_result',
                id: reqId,
                ok: false,
                status: 502,
                error: 'Gagal mengirim metadata ke server radio tujuan.',
              });
            }
          });
        if (ctx?.waitUntil) ctx.waitUntil(metaTask);
        else void metaTask;
        return;
      }
      if (msg.type === 'stats') {
        const reqId = typeof msg.id === 'string' ? msg.id.slice(0, 64) : undefined;
        if (!ready || !activeConnectCfg) {
          sendJson({ type: 'stats_result', id: reqId, ok: false, listeners: null });
          return;
        }
        if (now - statsWindowStart >= 60_000) {
          statsWindowStart = now;
          statsWindowCount = 0;
        }
        statsWindowCount += 1;
        if (statsWindowCount > 20) {
          sendJson({ type: 'stats_result', id: reqId, ok: false, listeners: null });
          return;
        }
        const cfgSnapshot = activeConnectCfg;
        const customStatsMount =
          typeof msg.customStatsMount === 'string' ? clean(msg.customStatsMount, 128) : '';
        const statsTask = fetchListenerStatsOverSocket({ ...cfgSnapshot, customStatsMount })
          .then((res) => {
            if (!released) {
              sendJson({
                type: 'stats_result',
                id: reqId,
                ok: Boolean(res.ok),
                listeners: typeof res.listeners === 'number' ? res.listeners : null,
              });
            }
          })
          .catch(() => {
            if (!released) {
              sendJson({ type: 'stats_result', id: reqId, ok: false, listeners: null });
            }
          });
        if (ctx?.waitUntil) ctx.waitUntil(statsTask);
        else void statsTask;
        return;
      }
      if (msg.type === 'connect' && !connecting && !tcpSocket && !released) {
        connecting = true;
        if (idleTimer !== null) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        const ok = await verifyTokenOrTicket(msg.workerToken, env.RELAY_TOKEN);
        if (released) return;
        if (!ok) {
          sendJson({ type: 'error', code: 'UNAUTHORIZED', message: 'Token akses Cloudflare Worker tidak valid atau kedaluwarsa.' });
          cleanup(1008, 'Unauthorized');
          return;
        }
        if (!isValidProtocol(msg.protocol)) {
          sendJson({ type: 'error', code: 'INVALID_PROTOCOL', message: 'Protokol server tidak valid.' });
          cleanup(1008, 'Invalid protocol');
          return;
        }
        if (msg.encoding?.mode === 'server-ffmpeg') {
          sendJson({
            type: 'error',
            code: 'NO_FFMPEG',
            message: 'Cloudflare Worker tidak mendukung transcoding FFmpeg server. Gunakan mode Worker Browser (MP3).',
          });
          cleanup(1008, 'Unsupported encoder');
          return;
        }
        if (policy.locked) {
          const policyErr = validateLockedEncoding(msg.encoding);
          if (policyErr) {
            sendJson({
              type: 'error',
              code: 'POLICY_VIOLATION',
              message: `${policyErr} Beralih ke Jalur 2 untuk setelan bebas.`,
            });
            cleanup(1008, 'Policy violation');
            return;
          }
        }
        const acquired = await acquireSlot(env, sessionId, clientIp, maxConnections, maxPerIp);
        if (released) {
          if (acquired.ok) {
            const rel = releaseSlot(env, acquired.mode, sessionId, clientIp);
            if (ctx?.waitUntil) ctx.waitUntil(rel);
            else void rel;
          }
          return;
        }
        if (!acquired.ok) {
          if (acquired.code === 'IP_LIMIT') {
            sendJson({
              type: 'error',
              code: 'IP_LIMIT',
              message: `Batas maksimal ${maxPerIp} koneksi bersamaan per alamat IP tercapai.`,
            });
            cleanup(1013, 'Too many connections from IP');
          } else {
            sendJson({
              type: 'error',
              code: 'CAPACITY_FULL',
              message: `Jalur worker penuh (${acquired.active}/${maxConnections} sesi aktif).`,
            });
            cleanup(1013, 'Capacity full');
          }
          return;
        }
        slot = acquired;
        currentActive = acquired.active;
        if (slot.mode === 'do') {
          doHeartbeatTimer = setInterval(() => {
            if (released) return;
            const hb = heartbeatSlot(env, sessionId, clientIp, maxConnections, maxPerIp).then((count) => {
              if (typeof count === 'number') currentActive = count;
            });
            if (ctx?.waitUntil) ctx.waitUntil(hb);
            else void hb;
          }, DO_HEARTBEAT_MS);
        }
        try {
          const opened = await openUpstream(msg);
          if (released) {
            try { await opened.reader.cancel(); } catch {}
            try { opened.reader.releaseLock(); } catch {}
            try { opened.writer.releaseLock(); } catch {}
            try { await opened.socket.close(); } catch {}
            return;
          }
          tcpSocket = opened.socket;
          writer = opened.writer;
          reader = opened.reader;
          const drainTask = drainUpstreamReadable(reader, opened.pendingRead);
          if (ctx?.waitUntil) ctx.waitUntil(drainTask);
          else void drainTask;
          activeConnectCfg = {
            protocol: msg.protocol,
            host: String(msg.host || ''),
            port: Number(msg.port),
            tls: Boolean(msg.tls),
            mountpoint: typeof msg.mountpoint === 'string' ? msg.mountpoint : '/stream',
            username: typeof msg.username === 'string' ? msg.username : '',
            password: typeof msg.password === 'string' ? msg.password : '',
            shoutcastSid: Number(msg.shoutcastSid ?? 1),
          };
          connecting = false;
          ready = true;
          lastActivityAt = Date.now();
          rateWindowStart = lastActivityAt;
          rateWindowBytes = 0;
          rateWindowFrames = 0;
          overLimitStreak = 0;
          sendJson({
            type: 'connected',
            active: slot && slot.mode === 'local' ? activeSessions : currentActive,
            max: maxConnections,
            label: env.WORKER_LABEL || DEFAULT_WORKER_LABEL,
            policy,
          });
        } catch (err) {
          if (!released) {
            sendJson({
              type: 'error',
              code: 'CONNECT_FAILED',
              message: safeWorkerErrorMessage(err, 'Gagal terhubung ke server radio.'),
            });
            cleanup(1011, 'Connect failed');
          }
        }
      }
      return;
    }

    const isBlob = typeof Blob !== 'undefined' && event.data instanceof Blob;
    const isBinary =
      event.data instanceof ArrayBuffer || ArrayBuffer.isView(event.data) || isBlob;
    if (ready && writer && isBinary) {
      const len = isBlob ? event.data.size : event.data.byteLength;
      if (len === 0) return;
      binaryFramesIn += 1;
      binaryBytesIn += len;
      lastActivityAt = Date.now();
      if (len > maxFrameBytes) {
        sendJson({ type: 'error', code: 'FRAME_TOO_LARGE', message: 'Ukuran paket audio melebihi batas aman.' });
        cleanup(1009, 'Frame too large');
        return;
      }

      const now = Date.now();
      rateWindowBytes += len;
      rateWindowFrames += 1;
      const elapsed = now - rateWindowStart;
      if (elapsed >= 5000) {
        const bps = (rateWindowBytes * 1000) / elapsed;
        const fps = (rateWindowFrames * 1000) / elapsed;
        if (bps > maxBytesPerSec || fps > maxFramesPerSec) {
          overLimitStreak += 1;
          if (overLimitStreak >= 2) {
            sendJson({
              type: 'error',
              code: 'RATE_LIMIT',
              message: policy.locked
                ? 'Laju data audio melebihi batas aman jalur ini (maks. 64 kbps).'
                : 'Laju data audio melebihi batas jalur.',
            });
            cleanup(1008, 'Rate limit exceeded');
            return;
          }
        } else {
          overLimitStreak = 0;
        }
        rateWindowStart = now;
        rateWindowBytes = 0;
        rateWindowFrames = 0;
      }

      // Backpressure per slot: jaga RAM agar 1 server tujuan yang lambat tidak mengganggu slot lain
      if (pendingBytes + len > maxPendingBytes || (writer.desiredSize !== null && writer.desiredSize <= 0 && pendingBytes > 16384)) {
        droppedFrames += 1;
        if (!stallSince) {
          stallSince = now;
        } else if (now - stallSince >= 15000) {
          sendJson({
            type: 'error',
            code: 'UPSTREAM_SLOW',
            message: `Server radio tujuan terlalu lambat menerima audio (${droppedFrames} paket dibuang).`,
          });
          cleanup(1011, 'Upstream slow');
        }
        return;
      }

      stallSince = 0;
      pendingBytes += len;
      const chunkOrPromise = isBlob
        ? event.data.arrayBuffer().then((buf) => new Uint8Array(buf))
        : event.data instanceof ArrayBuffer
          ? new Uint8Array(event.data).slice()
          : new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength).slice();
      const targetWriter = writer;
      const writeTask = writeChain.then(async () => {
        if (released || writer !== targetWriter) {
          pendingBytes = Math.max(0, pendingBytes - len);
          return;
        }
        try {
          const chunk =
            chunkOrPromise instanceof Uint8Array ? chunkOrPromise : await chunkOrPromise;
          if (released || writer !== targetWriter) {
            pendingBytes = Math.max(0, pendingBytes - len);
            return;
          }
          await targetWriter.write(chunk);
          pendingBytes = Math.max(0, pendingBytes - len);
          bytesSent += len;
        } catch {
          pendingBytes = Math.max(0, pendingBytes - len);
          writeErrors += 1;
          if (!released) {
            sendJson({ type: 'error', code: 'WRITE_FAILED', message: 'Gagal mengirim data audio ke server.' });
            cleanup(1011, 'Write failed');
          }
        }
      });
      writeChain = writeTask.catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(writeChain);
      else void writeChain;
    }
  });

  server.addEventListener('close', () => cleanup(1000, 'Closed'));
  server.addEventListener('error', () => cleanup(1011, 'Socket error'));

  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const headers = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === '/health' || url.pathname === '/') {
      const policy = getPolicy(env);
      const slotStats = await getActiveSlotCount(env);
      const requiresAuth = Boolean(env.RELAY_TOKEN);
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'shawtlive-worker',
          label: env.WORKER_LABEL || DEFAULT_WORKER_LABEL,
          active: slotStats.active,
          max: policy.maxConnections,
          slotScope: slotStats.scope,
          requiresAuth,
          ...(requiresAuth
            ? {}
            : {
                warning:
                  'RELAY_TOKEN belum diatur. Disarankan menambahkan secret RELAY_TOKEN agar Worker tidak terbuka untuk umum.',
              }),
          policy,
        }),
        { headers: { ...headers, 'Content-Type': 'application/json' } },
      );
    }

    if (url.pathname === '/metadata' && request.method === 'POST') {
      if (!isOriginAllowed(request, env)) {
        return new Response(
          JSON.stringify({ error: 'Asal permintaan (Origin) tidak diizinkan.' }),
          { status: 403, headers: { ...headers, 'Content-Type': 'application/json' } },
        );
      }
      const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim() || 'unknown';
      if (!checkWorkerRateLimit(`meta:${clientIp}`, 30, 60_000)) {
        return new Response(
          JSON.stringify({ error: 'Terlalu banyak permintaan metadata. Coba lagi sebentar.' }),
          { status: 429, headers: { ...headers, 'Content-Type': 'application/json' } },
        );
      }
      try {
        return await handleMetadata(request, env, headers);
      } catch {
        return new Response(
          JSON.stringify({ error: 'Gagal mengirim metadata ke server radio tujuan.' }),
          { status: 502, headers: { ...headers, 'Content-Type': 'application/json' } },
        );
      }
    }

    if (url.pathname === '/ws') {
      if (!isOriginAllowed(request, env)) {
        return new Response('Origin not allowed', { status: 403, headers });
      }
      const clientIp = (request.headers.get('CF-Connecting-IP') || 'unknown').trim() || 'unknown';
      if (!checkWorkerRateLimit(`ws:${clientIp}`, 30, 60_000)) {
        return new Response('Too many connection attempts', { status: 429, headers });
      }
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426, headers });
      }
      return handleWebSocket(request, env, ctx);
    }

    return new Response('Not found', { status: 404, headers });
  },
};
