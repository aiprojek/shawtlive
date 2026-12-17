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

async function heartbeatSlot(env, sessionId, clientIp) {
  const stub = getSlotStub(env);
  if (!stub) return null;
  try {
    const res = await stub.fetch('https://slot-coordinator/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, ip: clientIp, ttlMs: DO_SLOT_TTL_MS }),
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
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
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

function parseAllowedOrigins(env) {
  return (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function isOriginAllowed(request, env) {
  const allowed = parseAllowedOrigins(env);
  if (allowed.length === 0 || allowed.includes('*')) return true;
  const origin = request.headers.get('Origin') || '';
  return Boolean(origin && allowed.includes(origin));
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = parseAllowedOrigins(env);
  const out = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Vary': 'Origin',
  };
  if (allowed.length === 0 || allowed.includes('*')) {
    out['Access-Control-Allow-Origin'] = origin || '*';
  } else if (origin && allowed.includes(origin)) {
    out['Access-Control-Allow-Origin'] = origin;
  }
  return out;
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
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
  if (timingSafeEqualStr(provided, secret)) return true;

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
  return timingSafeEqualStr(base64UrlEncode(sig), parts[3]);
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
  const safeMount = mount.startsWith('/') ? mount : `/${mount}`;
  const user = clean(cfg.username || 'source', 128) || 'source';
  const pass = clean(cfg.password, 256);
  const info = cfg.streamInfo || {};
  const enc = cfg.encoding || {};
  const lines = [];
  if (method === 'PUT') {
    lines.push(`PUT ${safeMount} HTTP/1.1`);
    lines.push(`Host: ${formatHostForUrl(clean(cfg.host))}:${cfg.port}`);
    lines.push('Expect: 100-continue');
  } else {
    lines.push(`SOURCE ${safeMount} HTTP/1.0`);
  }
  lines.push(`Authorization: Basic ${toBase64(`${user}:${pass}`)}`);
  lines.push('User-Agent: ShawtLive-Worker/1.0');
  lines.push(`Content-Type: ${mimeForCodec(enc.codec)}`);
  lines.push(`ice-name: ${clean(info.name) || 'ShawtLive Broadcast'}`);
  if (info.genre) lines.push(`ice-genre: ${clean(info.genre)}`);
  if (info.description) lines.push(`ice-description: ${clean(info.description)}`);
  if (info.url) lines.push(`ice-url: ${clean(info.url)}`);
  lines.push(`ice-public: ${info.isPublic ? '1' : '0'}`);
  lines.push(`ice-audio-info: bitrate=${Number(enc.bitrate) || 128};channels=${Number(enc.channels) === 1 ? 1 : 2};samplerate=${Number(enc.sampleRate) || 44100}`);
  return `${lines.join('\r\n')}\r\n\r\n`;
}

function buildShoutcastHeaders(cfg) {
  const info = cfg.streamInfo || {};
  const enc = cfg.encoding || {};
  return [
    `content-type:${enc.codec === 'aac' ? 'audio/aacp' : 'audio/mpeg'}`,
    `icy-name:${clean(info.name) || 'ShawtLive Broadcast'}`,
    `icy-genre:${clean(info.genre) || 'Various'}`,
    `icy-url:${clean(info.url) || 'https://shawtlive.local'}`,
    `icy-pub:${info.isPublic ? '1' : '0'}`,
    `icy-br:${Number(enc.bitrate) || 128}`,
    `icy-sr:${Number(enc.sampleRate) || 44100}`,
    'icy-reset:1',
    '',
    '',
  ].join('\r\n');
}

async function handleMetadata(request, env, headers) {
  const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };
  const authHeader = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await verifyTokenOrTicket(authHeader, env.RELAY_TOKEN))) {
    return new Response(JSON.stringify({ error: 'Token worker tidak valid.' }), { status: 401, headers: jsonHeaders });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Format JSON tidak valid.' }), { status: 400, headers: jsonHeaders });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return new Response(JSON.stringify({ error: 'Permintaan tidak valid.' }), { status: 400, headers: jsonHeaders });
  }
  if (!['icecast', 'radioco', 'shoutcast1', 'shoutcast2'].includes(body.protocol)) {
    return new Response(JSON.stringify({ error: 'Protokol server tidak didukung.' }), { status: 400, headers: jsonHeaders });
  }
  if (isBlockedTarget(body.host)) {
    return new Response(JSON.stringify({ error: 'Host tidak diizinkan.' }), { status: 400, headers: jsonHeaders });
  }
  const port = Number(body.port);
  if (!isValidPublicPort(port)) {
    return new Response(JSON.stringify({ error: 'Port tidak valid atau diblokir.' }), { status: 400, headers: jsonHeaders });
  }
  const scheme = body.tls ? 'https' : 'http';
  const safeHost = formatHostForUrl(body.host);
  const song = clean(body.song, 300);
  let url;
  const reqHeaders = { 'User-Agent': 'Mozilla/5.0 (ShawtLive-Worker)' };

  if (body.protocol === 'icecast' || body.protocol === 'radioco') {
    const rawMount = clean(body.mountpoint || '/stream').replace(/\s+/g, '');
    const mount = rawMount.startsWith('/') ? rawMount : `/${rawMount}`;
    const user = clean(body.username || 'source', 128) || 'source';
    const pass = clean(body.password, 256);
    reqHeaders.Authorization = `Basic ${toBase64(`${user}:${pass}`)}`;
    url = `${scheme}://${safeHost}:${port}/admin/metadata?mode=updinfo&mount=${encodeURIComponent(mount)}&song=${encodeURIComponent(song)}`;
  } else {
    const pass = clean(body.password, 256);
    const sid = Number.isInteger(body.shoutcastSid) && body.shoutcastSid >= 1 ? body.shoutcastSid : 1;
    url = `${scheme}://${safeHost}:${port}/admin.cgi?pass=${encodeURIComponent(pass)}&sid=${sid}&mode=updinfo&song=${encodeURIComponent(song)}`;
  }

  const res = await fetch(url, {
    headers: reqHeaders,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  try {
    await res.body?.cancel();
  } catch {
    // ignore cancel errors
  }
  return new Response(JSON.stringify({ ok: res.ok, status: res.status }), {
    status: res.ok ? 200 : 502,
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

  const slot = await acquireSlot(env, sessionId, clientIp, maxConnections, maxPerIp);

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();

  const sendJson = (obj) => {
    try {
      server.send(JSON.stringify(obj));
    } catch {
      // socket already closed
    }
  };

  if (!slot.ok) {
    if (slot.code === 'IP_LIMIT') {
      sendJson({
        type: 'error',
        code: 'IP_LIMIT',
        message: `Batas maksimal ${maxPerIp} koneksi bersamaan per alamat IP tercapai.`,
      });
      server.close(1013, 'Too many connections from IP');
    } else {
      sendJson({
        type: 'error',
        code: 'CAPACITY_FULL',
        message: `Jalur worker penuh (${slot.active}/${maxConnections} sesi aktif).`,
      });
      server.close(1013, 'Capacity full');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  let currentActive = slot.active;
  let released = false;
  let connecting = false;
  let tcpSocket = null;
  let writer = null;
  let ready = false;
  let bytesSent = 0;
  let pendingBytes = 0;
  let droppedFrames = 0;
  let stallSince = 0;
  let lastActivityAt = Date.now();
  let textWindowStart = Date.now();
  let textWindowCount = 0;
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
      const rel = releaseSlot(env, slot.mode, sessionId, clientIp);
      if (ctx?.waitUntil) ctx.waitUntil(rel);
      else void rel;
    }
    connecting = false;
    ready = false;
    try { writer?.releaseLock(); } catch {}
    try { tcpSocket?.close(); } catch {}
    writer = null;
    tcpSocket = null;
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

  if (slot.mode === 'do') {
    doHeartbeatTimer = setInterval(() => {
      if (released) return;
      const hb = heartbeatSlot(env, sessionId, clientIp).then((count) => {
        if (typeof count === 'number') currentActive = count;
      });
      if (ctx?.waitUntil) ctx.waitUntil(hb);
      else void hb;
    }, DO_HEARTBEAT_MS);
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  async function openUpstream(cfg) {
    if (isBlockedTarget(cfg.host)) {
      throw new Error('Alamat host tujuan tidak diizinkan.');
    }
    const basePort = Number(cfg.port);
    if (!isValidPublicPort(basePort)) {
      throw new Error('Port server tidak valid atau diblokir.');
    }
    const isShoutcast = cfg.protocol === 'shoutcast1' || cfg.protocol === 'shoutcast2';
    const targetPort = isShoutcast ? basePort + 1 : basePort;
    if (!isValidPublicPort(targetPort)) {
      throw new Error('Port sumber (source) server tidak valid atau melebihi 65535.');
    }

    const cleanHost = cfg.host.trim().replace(/^\[|\]$/g, '');
    const socket = connect(
      { hostname: cleanHost, port: targetPort },
      { secureTransport: cfg.tls ? 'on' : 'off', allowHalfOpen: false },
    );
    const w = socket.writable.getWriter();
    const r = socket.readable.getReader();

    try {
      if (isShoutcast) {
        const pass = clean(cfg.password, 256);
        const user = clean(cfg.username, 128);
        const sid = Number.isInteger(cfg.shoutcastSid) && cfg.shoutcastSid > 1 ? cfg.shoutcastSid : 1;
        const line = cfg.protocol === 'shoutcast2'
          ? `${user ? `${user}:${pass}` : pass}${sid > 1 ? `:#${sid}` : ''}\r\n`
          : `${pass}\r\n`;
        await w.write(encoder.encode(line));
        const { value } = await readWithTimeout(r, 10000);
        const resp = value ? decoder.decode(value).slice(0, 8192) : '';
        if (!resp.includes('OK2')) {
          throw new Error(`SHOUTcast menolak password: ${resp.trim() || 'tanpa respons'}`);
        }
        await w.write(encoder.encode(buildShoutcastHeaders(cfg)));
      } else {
        const method = cfg.icecastMethod === 'SOURCE' ? 'SOURCE' : 'PUT';
        await w.write(encoder.encode(buildIcecastReq(cfg, method)));
        const { value } = await readWithTimeout(r, 10000);
        const resp = value ? decoder.decode(value).slice(0, 8192) : '';
        if (!/^HTTP\/1\.\d\s+(100|200)\b/.test(resp)) {
          if (method === 'PUT' && /^HTTP\/1\.\d\s+(400|405|501)\b/.test(resp)) {
            r.releaseLock();
            w.releaseLock();
            try { await socket.close(); } catch {}
            return openUpstream({ ...cfg, icecastMethod: 'SOURCE' });
          }
          if (cfg.protocol === 'radioco' && /401|403/.test(resp)) {
            throw new Error('Radio.co menolak koneksi. Pastikan jadwal Live Event aktif dan password benar.');
          }
          throw new Error(`Server menolak koneksi: ${resp.split(/\r?\n/)[0] || 'tanpa respons'}`);
        }
      }
    } catch (err) {
      try { r.releaseLock(); } catch {}
      try { w.releaseLock(); } catch {}
      try { await socket.close(); } catch {}
      throw err;
    }

    r.releaseLock();
    // Pantau jika server menutup koneksi di tengah siaran
    socket.closed.then(() => {
      if (!released) {
        sendJson({ type: 'error', code: 'UPSTREAM_CLOSED', message: 'Server radio memutus koneksi.' });
        cleanup(1011, 'Upstream closed');
      }
    }).catch(() => {});

    return { socket, writer: w };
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
        const activeNow = slot.mode === 'local' ? activeSessions : currentActive;
        sendJson({ type: 'pong', ts: msg.ts, active: activeNow, max: maxConnections, bytesSent });
        return;
      }
      if (msg.type === 'disconnect') {
        cleanup(1000, 'Client disconnect');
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
        try {
          const opened = await openUpstream(msg);
          if (released) {
            try { opened.writer.releaseLock(); } catch {}
            try { await opened.socket.close(); } catch {}
            return;
          }
          tcpSocket = opened.socket;
          writer = opened.writer;
          connecting = false;
          ready = true;
          lastActivityAt = Date.now();
          rateWindowStart = lastActivityAt;
          rateWindowBytes = 0;
          rateWindowFrames = 0;
          overLimitStreak = 0;
          sendJson({
            type: 'connected',
            active: slot.mode === 'local' ? activeSessions : currentActive,
            max: maxConnections,
            label: env.WORKER_LABEL || DEFAULT_WORKER_LABEL,
            policy,
          });
        } catch (err) {
          if (!released) {
            sendJson({
              type: 'error',
              code: 'CONNECT_FAILED',
              message: err instanceof Error ? err.message : 'Gagal terhubung ke server radio.',
            });
            cleanup(1011, 'Connect failed');
          }
        }
      }
      return;
    }

    if (ready && writer && event.data instanceof ArrayBuffer) {
      const len = event.data.byteLength;
      if (len === 0) return;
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
      const chunk = new Uint8Array(event.data);
      writer.write(chunk).then(
        () => {
          pendingBytes = Math.max(0, pendingBytes - len);
          bytesSent += len;
        },
        () => {
          pendingBytes = Math.max(0, pendingBytes - len);
          if (!released) {
            sendJson({ type: 'error', code: 'WRITE_FAILED', message: 'Gagal mengirim data audio ke server.' });
            cleanup(1011, 'Write failed');
          }
        },
      );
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
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'shawtlive-worker',
          label: env.WORKER_LABEL || DEFAULT_WORKER_LABEL,
          active: slotStats.active,
          max: policy.maxConnections,
          slotScope: slotStats.scope,
          requiresAuth: Boolean(env.RELAY_TOKEN),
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
      try {
        return await handleMetadata(request, env, headers);
      } catch (err) {
        return new Response(
          JSON.stringify({ error: err instanceof Error ? err.message : 'Gagal kirim metadata.' }),
          { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } },
        );
      }
    }

    if (url.pathname === '/ws') {
      if (!isOriginAllowed(request, env)) {
        return new Response('Origin not allowed', { status: 403, headers });
      }
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426, headers });
      }
      return handleWebSocket(request, env, ctx);
    }

    return new Response('Not found', { status: 404, headers });
  },
};
