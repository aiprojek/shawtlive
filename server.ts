import 'dotenv/config';
import { spawn, execFileSync } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  buildFfmpegArgs,
  buildIcecastHandshake,
  buildMetadataCandidates,
  buildShoutcastHeaders,
  buildShoutcastPasswordLine,
  clampEncoding,
  cleanHeaderValue,
  explainUpstreamError,
  extractFinalHttpStatusLine,
  inspectMetadataResponse,
  isIcecastSuccessStatusLine,
  normalizeMountpoint,
  parseListenerCount,
  shouldFallbackIcecastPutToSource,
} from './src/server/icy.ts';
import type { ConnectPayload, ServerProtocol } from './src/server/icy.ts';
import {
  formatHostForUrl,
  isTrustedProxyAddress,
  resolvePublicHost,
  safeHttpRequest,
  safeServerErrorMessage,
  sanitizePort,
} from './src/server/ssrf.ts';
import {
  TELEMETRY_MAX_BYTES,
  normalizeTelemetryWorkerUrl,
  parseAndValidateTelemetryPayload,
  resolveTelemetryOrigin,
} from './src/server/telemetry.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const isProd = process.env.NODE_ENV === 'production';

const DEV_WORKER_URL = (process.env.DEV_WORKER_URL || '').trim();
const DEV_WORKER_TOKEN = (process.env.DEV_WORKER_TOKEN || '').trim();
const DEV_WORKER_LABEL = (process.env.DEV_WORKER_LABEL || 'Jalur Utama').trim();
const DEV_WORKER_2_URL = (process.env.DEV_WORKER_2_URL || '').trim();
const DEV_WORKER_2_TOKEN = (process.env.DEV_WORKER_2_TOKEN || '').trim();
const DEV_WORKER_2_LABEL = (process.env.DEV_WORKER_2_LABEL || 'Jalur Utama 2').trim();

interface ConfiguredDevWorker {
  index: number;
  url: string;
  token: string;
  label: string;
}

const DEV_WORKERS: ConfiguredDevWorker[] = [
  DEV_WORKER_URL ? { url: DEV_WORKER_URL, token: DEV_WORKER_TOKEN, label: DEV_WORKER_LABEL } : null,
  DEV_WORKER_2_URL ? { url: DEV_WORKER_2_URL, token: DEV_WORKER_2_TOKEN, label: DEV_WORKER_2_LABEL } : null,
]
  .filter((w): w is Omit<ConfiguredDevWorker, 'index'> => w !== null)
  .map((w, index) => ({ ...w, index }));
const primaryDevWorker = DEV_WORKERS[0] ?? null;
const DEV_WORKER_MAX_SLOTS = Math.max(
  1,
  Number.parseInt(process.env.DEV_WORKER_MAX_SLOTS || '20', 10) || 20,
);
const DEV_WORKER_MAX_PER_IP = Math.max(
  1,
  Math.min(DEV_WORKER_MAX_SLOTS, Number.parseInt(process.env.DEV_WORKER_MAX_PER_IP || '3', 10) || 3),
);
const DEV_WORKER_LOCKED = String(process.env.DEV_WORKER_LOCKED ?? 'true').toLowerCase() !== 'false';
const DISABLE_BUILTIN_RELAY = String(process.env.DISABLE_BUILTIN_RELAY ?? 'false').toLowerCase() === 'true';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const APP_URL_HOST = (() => {
  try {
    return process.env.APP_URL ? new URL(process.env.APP_URL).host.toLowerCase() : '';
  } catch {
    return '';
  }
})();
const TELEMETRY_WORKER_URL = normalizeTelemetryWorkerUrl(process.env.TELEMETRY_WORKER_URL || '');
const TELEMETRY_WORKER_SECRET = (process.env.TELEMETRY_WORKER_SECRET || '').trim();
const TELEMETRY_ALLOWED_ORIGINS = [
  ...(process.env.TELEMETRY_ALLOWED_ORIGIN || '').split(','),
  ...ALLOWED_ORIGINS,
]
  .map((s) => s.trim())
  .filter((s) => s && s !== '*');
const MAX_CUSTOM_CA_BYTES = 32 * 1024;
const PATH1_LOCKED_BITRATES = [32, 40, 48, 56, 64];
const PATH1_LOCKED_BITRATE_SET = new Set(PATH1_LOCKED_BITRATES);

const PATH1_POLICY = {
  locked: DEV_WORKER_LOCKED,
  allowedBitrates: PATH1_LOCKED_BITRATES,
  codec: 'mp3' as const,
  engine: 'client-mp3' as const,
  bitrateMode: 'cbr' as const,
  sampleRate: 44100 as const,
  channels: 1 as const,
  bufferSize: 4096 as const,
  batchMs: DEV_WORKER_LOCKED ? 250 : 80,
  pingIntervalMs: DEV_WORKER_LOCKED ? 15_000 : 5_000,
  maxPendingBytes: DEV_WORKER_LOCKED ? 65_536 : 131_072,
  maxFrameBytes: 32_768,
  maxBytesPerSec: DEV_WORKER_LOCKED ? 14_336 : 96_000,
  maxFramesPerSec: DEV_WORKER_LOCKED ? 20 : 80,
};

let hasFfmpeg = false;
let hasLibfdkAac = false;
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  hasFfmpeg = true;
  const encoders = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  hasLibfdkAac = /\blibfdk_aac\b/.test(encoders);
} catch {
  hasFfmpeg = false;
  hasLibfdkAac = false;
}

let activeRelaySessions = 0;
const activeRelayByIp = new Map<string, number>();

// Simple sliding-window rate limiter per key with bounded memory
const MAX_RATE_BUCKETS = 10_000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, limit = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      for (const [k, v] of rateBuckets) {
        if (v.resetAt <= now) rateBuckets.delete(k);
      }
      if (rateBuckets.size >= MAX_RATE_BUCKETS) {
        const oldestKey = rateBuckets.keys().next().value;
        if (oldestKey !== undefined) rateBuckets.delete(oldestKey);
      }
    }
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

function getClientIp(req: http.IncomingMessage): string {
  const remote = req.socket.remoteAddress || 'unknown';
  if (isTrustedProxyAddress(remote)) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return remote;
}

function timingSafeEqualSecret(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function isAllowedOrigin(req: http.IncomingMessage, opts?: { requireOrigin?: boolean }): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const secFetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'] : '';
  if (origin === 'null') return false;

  if (ALLOWED_ORIGINS.length > 0 && !ALLOWED_ORIGINS.includes('*')) {
    if (origin) return ALLOWED_ORIGINS.includes(origin);
    if (!opts?.requireOrigin) return true;
    return secFetchSite === 'same-origin';
  }

  if (!origin) {
    const remote = req.socket.remoteAddress || '';
    const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (!opts?.requireOrigin || isLoopback) return true;
    return secFetchSite === 'same-origin';
  }

  let originHost = '';
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    originHost = parsed.host.toLowerCase();
  } catch {
    return false;
  }

  const allowedHosts = new Set<string>();
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
  if (hostHeader) allowedHosts.add(hostHeader);
  const fwdHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : '';
  if (fwdHost && isTrustedProxyAddress(req.socket.remoteAddress)) {
    const parts = fwdHost.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (parts.length > 0) allowedHosts.add(parts[parts.length - 1]);
  }
  if (APP_URL_HOST) allowedHosts.add(APP_URL_HOST);
  return allowedHosts.has(originHost);
}

function sanitizeCustomCa(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  if (raw.length > MAX_CUSTOM_CA_BYTES) {
    throw new Error('Ukuran sertifikat CA kustom melebihi batas (maks 32 KB).');
  }
  return raw.includes('BEGIN CERTIFICATE') ? raw : undefined;
}

function rawDataToBuffer(raw: unknown): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw as Buffer[]);
  if (raw instanceof ArrayBuffer) return Buffer.from(raw);
  if (ArrayBuffer.isView(raw)) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  return Buffer.alloc(0);
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets) {
    if (v.resetAt <= now) rateBuckets.delete(k);
  }
}, 120_000).unref();

function normalizeWorkerHttpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss:\/\//i.test(trimmed)) return `https://${trimmed.slice(6)}`;
  if (/^ws:\/\//i.test(trimmed)) return `http://${trimmed.slice(5)}`;
  if (!/^https?:\/\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

function normalizeWorkerWsUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let base = trimmed.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  if (!/^wss?:\/\//i.test(base)) base = `wss://${base}`;
  return base.endsWith('/ws') ? base : `${base}/ws`;
}

function mintDevWorkerTicket(secret: string): { ticket: string; expiresAt: number } {
  const exp = Math.floor(Date.now() / 1000) + 120; // 2 menit
  const nonce = crypto.randomBytes(12).toString('base64url');
  const payload = `v1.${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return { ticket: `${payload}.${sig}`, expiresAt: exp * 1000 };
}

function isValidProtocol(raw: unknown): raw is ServerProtocol {
  return raw === 'icecast' || raw === 'shoutcast1' || raw === 'shoutcast2' || raw === 'radioco';
}

function extractJsonPath(data: unknown, dotPath: string): string {
  if (!dotPath.trim()) return '';
  const parts = dotPath.split('.').map((p) => p.trim()).filter(Boolean);
  let cur: unknown = data;
  for (const part of parts) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') return '';
    if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return '';
    }
  }
  if (typeof cur === 'string' || typeof cur === 'number') return String(cur);
  return '';
}

async function openUpstreamSocket(cfg: ConnectPayload): Promise<net.Socket | tls.TLSSocket> {
  const isShoutcast = cfg.protocol === 'shoutcast1' || cfg.protocol === 'shoutcast2';
  const basePort = sanitizePort(cfg.port);
  const targetPort = isShoutcast ? sanitizePort(basePort + 1) : basePort;
  const resolved = await resolvePublicHost(cfg.host);

  if (isShoutcast && cfg.encoding.codec !== 'mp3' && cfg.encoding.codec !== 'aac') {
    throw new Error(`SHOUTcast hanya mendukung codec MP3 atau AAC (saat ini: ${cfg.encoding.codec.toUpperCase()}).`);
  }

  const attempt = (
    method: 'PUT' | 'SOURCE' | 'ICE1',
    fallbackTried = false,
    fallbackFrom?: 'PUT' | 'SOURCE' | 'ICE1',
  ): Promise<net.Socket | tls.TLSSocket> =>
    new Promise((resolve, reject) => {
      const safeCa = sanitizeCustomCa(cfg.customCa);
      const socket: net.Socket | tls.TLSSocket = cfg.tls
        ? tls.connect({
            host: resolved.ip,
            port: targetPort,
            servername: net.isIP(resolved.hostname) ? undefined : resolved.hostname,
            rejectUnauthorized: cfg.rejectUnauthorized ?? true,
            ca: safeCa,
          })
        : net.connect({
            host: resolved.ip,
            port: targetPort,
            family: resolved.family,
          });

      socket.setNoDelay(true);
      socket.setTimeout(method === 'PUT' && !isShoutcast ? 5_000 : 10_000);

      let settled = false;
      let buffer = '';
      let scDrainTimer: ReturnType<typeof setTimeout> | null = null;
      let settleTimer: ReturnType<typeof setTimeout> | null = null;

      const clearTimers = () => {
        if (scDrainTimer !== null) {
          clearTimeout(scDrainTimer);
          scDrainTimer = null;
        }
        if (settleTimer !== null) {
          clearTimeout(settleTimer);
          settleTimer = null;
        }
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimers();
        socket.removeAllListeners('data');
        socket.destroy();
        reject(err);
      };

      const retryAlternateMethod = () => {
        if (settled) return;
        settled = true;
        clearTimers();
        socket.removeAllListeners('data');
        socket.destroy();
        attempt(method === 'PUT' ? 'SOURCE' : 'PUT', true, method).then(resolve, reject);
      };

      const formatModeNote = () => {
        const curLabel = method === 'ICE1' ? 'SOURCE ICE/1.0' : method;
        if (!fallbackTried) return curLabel;
        const fromLabel = fallbackFrom === 'ICE1' ? 'SOURCE ICE/1.0' : fallbackFrom || (method === 'PUT' ? 'SOURCE' : 'PUT');
        return `${fromLabel} → ${curLabel}`;
      };

      const onTimeout = () => {
        if (!isShoutcast && !fallbackTried) {
          retryAlternateMethod();
          return;
        }
        const modeNote = formatModeNote();
        const tlsNote = cfg.tls ? 'TLS' : 'non-TLS';
        fail(
          new Error(
            isShoutcast
              ? 'Waktu jabat tangan (handshake) server SHOUTcast habis.'
              : `Waktu handshake server habis (${modeNote}, ${tlsNote}). Periksa SSL/TLS, port source/DJ, atau apakah host memblokir koneksi relay.`,
          ),
        );
      };
      const onError = () => {
        if (!isShoutcast && !fallbackTried) {
          retryAlternateMethod();
          return;
        }
        fail(new Error('Gagal terhubung ke server radio.'));
      };

      const succeed = () => {
        if (settled) return;
        settled = true;
        clearTimers();
        socket.setTimeout(0);
        socket.removeAllListeners('data');
        socket.removeListener('error', onError);
        socket.removeListener('timeout', onTimeout);
        resolve(socket);
      };

      socket.once('timeout', onTimeout);
      socket.once('error', onError);
      socket.once('close', () => {
        if (settled) return;
        if (!isShoutcast && !fallbackTried) {
          retryAlternateMethod();
          return;
        }
        fail(new Error(explainUpstreamError(cfg.protocol, buffer, { triedFallback: fallbackTried, fallbackFrom, method, tls: Boolean(cfg.tls) })));
      });

      const onConnect = () => {
        if (isShoutcast) {
          socket.write(buildShoutcastPasswordLine(cfg), 'utf8');
        } else {
          socket.write(buildIcecastHandshake(cfg, method), 'utf8');
        }
      };

      if (cfg.tls) {
        socket.once('secureConnect', onConnect);
      } else {
        socket.once('connect', onConnect);
      }

      const evaluateIcecastBuffer = () => {
        const finalLine = extractFinalHttpStatusLine(buffer);
        if (isIcecastSuccessStatusLine(finalLine)) {
          succeed();
          return;
        }
        if (!fallbackTried && shouldFallbackIcecastPutToSource(finalLine)) {
          retryAlternateMethod();
          return;
        }
        fail(new Error(explainUpstreamError(cfg.protocol, buffer, { triedFallback: fallbackTried, fallbackFrom, method, tls: Boolean(cfg.tls) })));
      };

      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        if (buffer.length > 8192) {
          fail(new Error('Respons handshake server terlalu panjang.'));
          return;
        }
        if (isShoutcast) {
          const hasEndHeaders = /\r\n\r\n|\n\n/.test(buffer);
          if (buffer.includes('OK2')) {
            if (settleTimer !== null) {
              clearTimeout(settleTimer);
              settleTimer = null;
            }
            if (hasEndHeaders) {
              socket.write(buildShoutcastHeaders(cfg), 'utf8');
              succeed();
              return;
            }
            if (scDrainTimer === null) {
              scDrainTimer = setTimeout(() => {
                if (!settled) {
                  socket.write(buildShoutcastHeaders(cfg), 'utf8');
                  succeed();
                }
              }, 200);
            }
            return;
          }
          if (
            hasEndHeaders ||
            (/invalid|unauthorized|already connected|already in use|full|denied|forbidden|error/i.test(buffer) && buffer.includes('\n'))
          ) {
            fail(new Error(explainUpstreamError(cfg.protocol, buffer)));
            return;
          }
          if (buffer.includes('\n') && settleTimer === null) {
            settleTimer = setTimeout(() => {
              if (!settled && !buffer.includes('OK2')) {
                fail(new Error(explainUpstreamError(cfg.protocol, buffer)));
              }
            }, 250);
          }
          return;
        }

        if (buffer.includes('\r\n\r\n') || buffer.includes('\n\n') || /^(?:ICY|ICE\/1\.\d)\s+\d{3}[^\r\n]*\r?\n/i.test(buffer)) {
          evaluateIcecastBuffer();
          return;
        }
        if (/^(?:HTTP|ICE)\/1\.\d\s+\d{3}[^\r\n]*\r?\n/i.test(buffer)) {
          if (settleTimer !== null) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            if (!settled) evaluateIcecastBuffer();
          }, 250);
        }
      });
    });

  return attempt(cfg.icecastMethod === 'ICE1' ? 'ICE1' : cfg.icecastMethod === 'SOURCE' ? 'SOURCE' : 'PUT');
}

async function startServer() {
  const app = express();
  app.set('trust proxy', (ip: string, hopIndex: number) => hopIndex === 0 && isTrustedProxyAddress(ip));
  app.disable('x-powered-by');
  const applyTelemetryCors = (
    req: express.Request,
    res: express.Response,
  ): { allowed: boolean } => {
    const check = resolveTelemetryOrigin(req, TELEMETRY_ALLOWED_ORIGINS, APP_URL_HOST);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    if (check.allowed && check.allowOriginHeader) {
      res.setHeader('Access-Control-Allow-Origin', check.allowOriginHeader);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    return { allowed: check.allowed };
  };

  // Batas payload khusus /api/register (maks. 16 KB) sebelum parser global 128 KB
  app.use('/api/register', express.json({ limit: TELEMETRY_MAX_BYTES }));
  app.use(
    '/api/register',
    (
      err: { type?: string } | null,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (!err) {
        next();
        return;
      }
      applyTelemetryCors(req, res);
      if (err.type === 'entity.too.large') {
        res.status(413).json({ status: 'error', message: 'payload_too_large' });
        return;
      }
      res.status(400).json({ status: 'error', message: 'invalid_json_payload' });
    },
  );
  app.use(express.json({ limit: '128kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=()');
    if (isProd) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https: http: wss: ws:; object-src 'none'; base-uri 'self'; form-action 'self'",
      );
    }
    next();
  });

  app.use('/api', (req, res, next) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`api:${ip}`, 90, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.path !== '/register' && req.method !== 'GET' && !isAllowedOrigin(req, { requireOrigin: true })) {
      res.status(403).json({ error: 'Asal permintaan (Origin) tidak diizinkan.' });
      return;
    }
    next();
  });

  // Konfigurasi Jalur 1 & kapabilitas relay bawaan (tanpa pernah membocorkan DEV_WORKER_TOKEN)
  app.get('/api/relay/config', (_req, res) => {
    res.json({
      devWorkerConfigured: DEV_WORKERS.length > 0,
      devWorkerWsUrl: primaryDevWorker ? normalizeWorkerWsUrl(primaryDevWorker.url) : null,
      devWorkerLabel: primaryDevWorker ? primaryDevWorker.label : DEV_WORKER_LABEL,
      devWorkerRequiresAuth: Boolean(primaryDevWorker?.token),
      devWorkers: DEV_WORKERS.map((w) => ({
        index: w.index,
        label: w.label,
        wsUrl: normalizeWorkerWsUrl(w.url),
        requiresAuth: Boolean(w.token),
      })),
      builtinRelayDisabled: Boolean(DISABLE_BUILTIN_RELAY && DEV_WORKERS.length > 0),
      builtinRelayAvailable: !(DISABLE_BUILTIN_RELAY && DEV_WORKERS.length > 0),
      path1Policy: PATH1_POLICY,
      builtInRelay: {
        active: activeRelaySessions,
        max: DEV_WORKER_MAX_SLOTS,
        hasFfmpeg: hasFfmpeg && !DEV_WORKER_LOCKED,
        hasLibfdkAac: hasLibfdkAac && !DEV_WORKER_LOCKED,
      },
    });
  });

  // Menerbitkan tiket HMAC jangka pendek untuk terhubung ke Cloudflare Worker Jalur 1 developer
  app.post('/api/relay/dev-ticket', (req, res) => {
    if (!isAllowedOrigin(req, { requireOrigin: isProd })) {
      res.status(403).json({ error: 'Permintaan tiket hanya diizinkan dari aplikasi ini.' });
      return;
    }
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`ticket:${ip}`, 20, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan tiket. Coba lagi sebentar.' });
      return;
    }
    if (DEV_WORKERS.length === 0) {
      res.status(404).json({ error: 'Cloudflare Worker Jalur 1 belum diatur di server.' });
      return;
    }
    const rawIndex = req.body?.index;
    const index = rawIndex === undefined || rawIndex === null ? 0 : Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index >= DEV_WORKERS.length) {
      res.status(400).json({ error: 'Indeks Cloudflare Worker Jalur 1 tidak valid.' });
      return;
    }
    const worker = DEV_WORKERS[index];
    if (!worker.token) {
      res.json({ ticket: '', expiresAt: 0 });
      return;
    }
    res.json(mintDevWorkerTicket(worker.token));
  });

  const probeWorkerUrl = async (rawUrl: string) => {
    const httpBase = normalizeWorkerHttpUrl(rawUrl).replace(/\/ws$/i, '');
    const start = Date.now();
    try {
      const result = await safeHttpRequest(`${httpBase}/health`, { timeoutMs: 5000, maxBytes: 16_384 });
      const latencyMs = Date.now() - start;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(result.text) as Record<string, unknown>;
      } catch {
        // non-JSON health
      }
      if (result.status >= 200 && result.status < 300 && parsed.ok) {
        const requiresAuth = Boolean(parsed.requiresAuth);
        const warning =
          typeof parsed.warning === 'string' && parsed.warning.trim()
            ? cleanHeaderValue(parsed.warning, 200)
            : undefined;
        return {
          ok: true as const,
          mode: 'worker' as const,
          label: cleanHeaderValue(parsed.label, 80) || 'Cloudflare Worker',
          active: Number(parsed.active ?? 0),
          max: Number(parsed.max ?? 20),
          requiresAuth,
          ...(warning ? { warning } : {}),
          latencyMs,
          policy: parsed.policy && typeof parsed.policy === 'object' ? parsed.policy : undefined,
        };
      }
      return {
        ok: false as const,
        latencyMs,
        error: `Worker merespons status ${result.status}. Pastikan kode worker ShawtLive sudah ter-deploy.`,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: safeServerErrorMessage(err, 'Gagal menghubungi Cloudflare Worker.'),
      };
    }
  };

  // Cek kesehatan & latensi worker (Jalur 1 — satu atau dua worker bawaan — atau Jalur 2)
  app.post('/api/relay/probe', async (req, res) => {
    const target = req.body?.target === 'dev' ? 'dev' : 'custom';

    if (target === 'dev') {
      if (DEV_WORKERS.length === 0) {
        res.json({
          ok: true,
          mode: 'builtin',
          label: 'Relay Bawaan Server',
          active: activeRelaySessions,
          max: DEV_WORKER_MAX_SLOTS,
          latencyMs: 1,
          policy: PATH1_POLICY,
        });
        return;
      }

      const rawIndex = req.body?.index;
      if (rawIndex !== undefined && rawIndex !== null) {
        const index = Number(rawIndex);
        if (!Number.isInteger(index) || index < 0 || index >= DEV_WORKERS.length) {
          res.status(400).json({ ok: false, error: 'Indeks Cloudflare Worker Jalur 1 tidak valid.' });
          return;
        }
        const single = await probeWorkerUrl(DEV_WORKERS[index].url);
        res.status(single.ok ? 200 : 502).json(single);
        return;
      }

      const workers = await Promise.all(
        DEV_WORKERS.map(async (w) => ({
          index: w.index,
          configuredLabel: w.label,
          ...(await probeWorkerUrl(w.url)),
        })),
      );
      const healthy = workers.filter((w) => w.ok);
      if (healthy.length > 0) {
        const first = healthy[0];
        const totalActive = healthy.reduce((sum, w) => sum + (w.active ?? 0), 0);
        const totalMax = healthy.reduce((sum, w) => sum + (w.max ?? 0), 0);
        res.json({
          ok: true,
          mode: 'worker',
          label: first.configuredLabel || first.label,
          active: totalActive,
          max: totalMax,
          requiresAuth: first.requiresAuth,
          ...(first.warning ? { warning: first.warning } : {}),
          latencyMs: first.latencyMs,
          policy: first.policy,
          workers,
        });
        return;
      }
      res.status(502).json({
        ok: false,
        error:
          workers.length > 1
            ? 'Semua Worker bawaan Jalur 1 tidak dapat dihubungi.'
            : workers[0]?.error || 'Gagal menghubungi Cloudflare Worker.',
        workers,
      });
      return;
    }

    const rawUrl = String(req.body?.url ?? '').trim();
    if (!rawUrl) {
      res.status(400).json({ ok: false, error: 'URL Cloudflare Worker belum diisi.' });
      return;
    }
    const single = await probeWorkerUrl(rawUrl);
    res.status(single.ok ? 200 : 502).json(single);
  });

  // Uji koneksi TCP/TLS ke server Icecast/SHOUTcast/Radio.co
  app.post('/api/test-server', async (req, res) => {
    const start = Date.now();
    try {
      const host = req.body?.host;
      const protocol = req.body?.protocol;
      const basePort = sanitizePort(req.body?.port);
      const tlsEnabled = Boolean(req.body?.tls);
      const targetPort =
        protocol === 'shoutcast1' || protocol === 'shoutcast2' ? sanitizePort(basePort + 1) : basePort;
      const resolved = await resolvePublicHost(host);

      await new Promise<void>((resolve, reject) => {
        const sock = tlsEnabled
          ? tls.connect({
              host: resolved.ip,
              port: targetPort,
              servername: net.isIP(resolved.hostname) ? undefined : resolved.hostname,
              rejectUnauthorized: req.body?.rejectUnauthorized ?? true,
              ca: sanitizeCustomCa(req.body?.customCa),
            })
          : net.connect({ host: resolved.ip, port: targetPort, family: resolved.family });
        sock.setTimeout(5000);
        sock.once(tlsEnabled ? 'secureConnect' : 'connect', () => {
          sock.destroy();
          resolve();
        });
        sock.once('timeout', () => {
          sock.destroy();
          reject(new Error(`Timeout menghubungi port ${targetPort}.`));
        });
        sock.once('error', () => {
          sock.destroy();
          reject(new Error('Gagal terhubung ke server tujuan.'));
        });
      });

      res.json({
        ok: true,
        latencyMs: Date.now() - start,
        testedPort: targetPort,
        message:
          protocol === 'icecast' || protocol === 'radioco'
            ? `Port ${targetPort} (${tlsEnabled ? 'TLS' : 'TCP'}) dapat dijangkau. Username, password, mountpoint & metode PUT/SOURCE diverifikasi saat siaran dimulai.`
            : `Port ${targetPort} (${tlsEnabled ? 'TLS' : 'TCP'}) dapat dijangkau.`,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: safeServerErrorMessage(err, 'Server tidak dapat dijangkau.'),
      });
    }
  });

  // Update judul lagu (metadata) — BUTT 1.47.0 compliant URL encoding
  app.post('/api/metadata', async (req, res) => {
    try {
      const protocol = req.body?.protocol;
      if (!isValidProtocol(protocol)) {
        res.status(400).json({ ok: false, error: 'Protokol server tidak didukung untuk update metadata.' });
        return;
      }
      const resolved = await resolvePublicHost(req.body?.host);
      const port = sanitizePort(req.body?.port);
      const candidates = buildMetadataCandidates({
        protocol,
        host: resolved.hostname,
        port,
        tls: Boolean(req.body?.tls),
        mountpoint: req.body?.mountpoint,
        username: req.body?.username,
        password: String(req.body?.password ?? ''),
        shoutcastSid: Number(req.body?.shoutcastSid ?? 1),
        song: String(req.body?.song ?? ''),
      });

      let lastStatus = 502;
      let lastError = 'Gagal memperbarui metadata judul siaran.';
      let allNetworkFailed = true;

      for (const cand of candidates) {
        try {
          const result = await safeHttpRequest(cand.url, {
            headers: cand.headers,
            timeoutMs: 6000,
            maxBytes: 16 * 1024,
            rejectUnauthorized: req.body?.rejectUnauthorized ?? true,
            ca: sanitizeCustomCa(req.body?.customCa),
          });
          allNetworkFailed = false;
          const check = inspectMetadataResponse(protocol, result.status, result.text);
          if (check.ok) {
            res.json({ ok: true, status: result.status, method: cand.label });
            return;
          }
          lastStatus = result.status;
          lastError = check.reason || `Server menolak pembaruan judul siaran (HTTP ${result.status}).`;
          if (result.status === 401 || result.status === 403 || (result.status >= 200 && result.status < 300)) {
            break;
          }
        } catch (err) {
          lastError = safeServerErrorMessage(err, 'Gagal memperbarui metadata judul siaran.');
        }
      }

      res.status(allNetworkFailed ? 502 : 502).json({
        ok: false,
        status: lastStatus,
        error: lastError,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: safeServerErrorMessage(err, 'Gagal memperbarui metadata judul siaran.'),
      });
    }
  });

  // Ambil statistik pendengar (mendukung URL/mountpoint kustom seperti BUTT 1.45.0)
  app.post('/api/stats', async (req, res) => {
    try {
      const protocol = req.body?.protocol;
      if (!isValidProtocol(protocol)) {
        res.json({ ok: true, listeners: null });
        return;
      }
      const customUrl = String(req.body?.customStatsUrl ?? '').trim();
      const customMount = String(req.body?.customStatsMount ?? '').trim();
      const mount = customMount || normalizeMountpoint(req.body?.mountpoint);
      const tlsEnabled = Boolean(req.body?.tls);
      const scheme = tlsEnabled ? 'https' : 'http';

      let candidateUrls = customUrl ? [customUrl] : [];
      if (candidateUrls.length === 0) {
        const resolved = await resolvePublicHost(req.body?.host);
        const port = sanitizePort(req.body?.port);
        const formattedHost = formatHostForUrl(resolved.hostname);
        if (protocol === 'icecast' || protocol === 'radioco') {
          candidateUrls = [`${scheme}://${formattedHost}:${port}/status-json.xsl`];
        } else {
          const rawSid = Number(req.body?.shoutcastSid ?? 1);
          const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;
          candidateUrls =
            protocol === 'shoutcast1'
              ? [
                  `${scheme}://${formattedHost}:${port}/7.html`,
                  `${scheme}://${formattedHost}:${port}/stats?sid=1&json=1`,
                ]
              : [
                  `${scheme}://${formattedHost}:${port}/stats?sid=${sid}&json=1`,
                  `${scheme}://${formattedHost}:${port}/7.html`,
                ];
        }
      }

      for (const targetUrl of candidateUrls) {
        try {
          const result = await safeHttpRequest(targetUrl, {
            timeoutMs: 4500,
            maxBytes: 128 * 1024,
            headers: { 'User-Agent': 'Mozilla/5.0 (ShawtLive; BUTT-compatible)' },
            rejectUnauthorized: req.body?.rejectUnauthorized ?? true,
            ca: sanitizeCustomCa(req.body?.customCa),
          });
          if (result.status >= 200 && result.status < 300) {
            const listeners = parseListenerCount(protocol, result.text, mount);
            if (typeof listeners === 'number') {
              res.json({ ok: true, listeners });
              return;
            }
          }
        } catch {
          // try next candidate URL
        }
      }
      res.json({ ok: true, listeners: null });
    } catch {
      // BUTT 1.45.0: jangan tampilkan 0 jika server tidak menyediakan statistik
      res.json({ ok: true, listeners: null });
    }
  });

  // Ambil judul lagu dari URL eksternal (fitur BUTT Song Update from URL)
  app.post('/api/song-from-url', async (req, res) => {
    try {
      const url = String(req.body?.url ?? '').trim();
      const jsonPath = String(req.body?.jsonPath ?? '').trim();
      const result = await safeHttpRequest(url, { timeoutMs: 5000, maxBytes: 128 * 1024 });
      if (result.status < 200 || result.status >= 300) {
        res.status(502).json({ ok: false, error: `HTTP ${result.status}` });
        return;
      }
      let song = '';
      if (jsonPath) {
        const parsed = JSON.parse(result.text);
        song = extractJsonPath(parsed, jsonPath);
      } else {
        song = result.text.split(/\r?\n/)[0] ?? '';
      }
      res.json({ ok: true, song: cleanHeaderValue(song, 250) });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: safeServerErrorMessage(err, 'Gagal membaca judul lagu dari URL.'),
      });
    }
  });

  // Telemetri & feedback proxy Layer 1 (meneruskan ke Cloudflare Worker tanpa membocorkan secret)
  app.options('/api/register', (req, res) => {
    const { allowed } = applyTelemetryCors(req, res);
    if (!allowed) {
      res.status(403).json({ status: 'error', message: 'origin_not_allowed' });
      return;
    }
    res.status(204).end();
  });

  app.get('/api/register', async (req, res) => {
    const { allowed } = applyTelemetryCors(req, res);
    if (!allowed) {
      res.status(403).json({ status: 'error', message: 'origin_not_allowed' });
      return;
    }
    const deep = req.query.deep === '1';
    const summary = {
      ok: Boolean(TELEMETRY_WORKER_URL),
      configured: Boolean(TELEMETRY_WORKER_URL),
      via: TELEMETRY_WORKER_URL ? ('worker' as const) : ('none' as const),
    };
    if (!deep || !TELEMETRY_WORKER_URL) {
      res.json(summary);
      return;
    }
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`tel-deep:${ip}`, 15, 60_000)) {
      res.status(429).json({ status: 'error', message: 'rate_limited' });
      return;
    }
    if (TELEMETRY_WORKER_SECRET) {
      const supplied = String(req.headers['x-worker-secret'] || '').trim();
      if (!supplied || !timingSafeEqualSecret(supplied, TELEMETRY_WORKER_SECRET)) {
        res.status(403).json({ status: 'error', message: 'unauthorized' });
        return;
      }
    }
    try {
      const headers: Record<string, string> = {};
      if (TELEMETRY_WORKER_SECRET) headers['X-Worker-Secret'] = TELEMETRY_WORKER_SECRET;
      const result = await safeHttpRequest(TELEMETRY_WORKER_URL, {
        method: 'GET',
        headers,
        timeoutMs: 6000,
        maxBytes: 16_384,
      });
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(result.text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
      res.json({
        ...summary,
        ok: result.status === 200 && Boolean(parsed?.configured),
        workerStatus: result.status,
        workerConfigured: Boolean(parsed?.configured),
      });
    } catch {
      res.json({ ...summary, ok: false, workerStatus: 502 });
    }
  });

  app.post('/api/register', async (req, res) => {
    const { allowed } = applyTelemetryCors(req, res);
    if (!allowed) {
      res.status(403).json({ status: 'error', message: 'origin_not_allowed' });
      return;
    }

    const validated = parseAndValidateTelemetryPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ status: 'error', message: validated.error });
      return;
    }

    const ip = req.ip || 'unknown';
    const isFeedback = validated.payload.action === 'feedback';
    const withinLimit = checkRateLimit(
      isFeedback ? `tel-fb:${ip}` : `tel-ping:${ip}`,
      isFeedback ? 5 : 20,
      60_000,
    );
    if (!withinLimit) {
      res.status(429).json({ status: 'error', message: 'rate_limited' });
      return;
    }

    if (!TELEMETRY_WORKER_URL) {
      res.status(503).json({ status: 'error', message: 'telemetry_endpoint_not_configured' });
      return;
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (TELEMETRY_WORKER_SECRET) {
        headers['X-Worker-Secret'] = TELEMETRY_WORKER_SECRET;
      }
      const upstream = await safeHttpRequest(TELEMETRY_WORKER_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(validated.payload),
        timeoutMs: 8000,
        maxBytes: 16_384,
      });
      let data: Record<string, unknown> | null = null;
      try {
        data = JSON.parse(upstream.text) as Record<string, unknown>;
      } catch {
        data = null;
      }
      if (!data || typeof data !== 'object') {
        res.status(502).json({ status: 'error', message: 'invalid_worker_response' });
        return;
      }
      res.status(upstream.status).json(data);
    } catch {
      res.status(502).json({ status: 'error', message: 'worker_unreachable' });
    }
  });

  // Kembalikan JSON 404 untuk endpoint /api yang tidak dikenal
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = (request.url || '').split('?')[0];
    if (pathname === '/ws/relay') {
      if (DISABLE_BUILTIN_RELAY && DEV_WORKERS.length > 0) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (!isAllowedOrigin(request, { requireOrigin: isProd })) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
      return;
    }
    if (isProd) {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, request: http.IncomingMessage) => {
    const sendJson = (obj: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(obj));
      }
    };

    const clientIp = getClientIp(request);
    if (activeRelaySessions >= DEV_WORKER_MAX_SLOTS) {
      sendJson({
        type: 'error',
        code: 'CAPACITY_FULL',
        message: `Jalur relay bawaan penuh (${activeRelaySessions}/${DEV_WORKER_MAX_SLOTS}).`,
      });
      ws.close(1013, 'Capacity full');
      return;
    }
    const ipCount = activeRelayByIp.get(clientIp) ?? 0;
    if (clientIp !== 'unknown' && ipCount >= DEV_WORKER_MAX_PER_IP) {
      sendJson({
        type: 'error',
        code: 'IP_LIMIT',
        message: `Batas maksimal ${DEV_WORKER_MAX_PER_IP} koneksi bersamaan per alamat IP tercapai.`,
      });
      ws.close(1013, 'Too many connections from IP');
      return;
    }

    activeRelaySessions += 1;
    if (clientIp !== 'unknown') activeRelayByIp.set(clientIp, ipCount + 1);
    let released = false;
    let connecting = false;
    let upstream: net.Socket | tls.TLSSocket | null = null;
    let ffmpeg: ChildProcessWithoutNullStreams | null = null;
    let ready = false;
    let sessionMode: 'client-mp3' | 'server-ffmpeg' = 'client-mp3';
    let bytesSent = 0;
    let stallSince = 0;
    let lastActivityAt = Date.now();
    let textWindowStart = lastActivityAt;
    let textWindowCount = 0;
    let rateWindowStart = lastActivityAt;
    let rateWindowBytes = 0;
    let rateWindowFrames = 0;
    let overLimitStreak = 0;

    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (!released) {
        released = true;
        activeRelaySessions = Math.max(0, activeRelaySessions - 1);
        if (clientIp !== 'unknown') {
          const cur = (activeRelayByIp.get(clientIp) ?? 1) - 1;
          if (cur <= 0) activeRelayByIp.delete(clientIp);
          else activeRelayByIp.set(clientIp, cur);
        }
      }
      connecting = false;
      ready = false;
      if (ffmpeg) {
        const proc = ffmpeg;
        ffmpeg = null;
        try { proc.stdin.end(); } catch {}
        try { proc.kill('SIGTERM'); } catch {}
        setTimeout(() => {
          try { if (proc.exitCode === null) proc.kill('SIGKILL'); } catch {}
        }, 2000).unref();
      }
      if (upstream) {
        try { upstream.destroy(); } catch {}
        upstream = null;
      }
    };

    idleTimer = setTimeout(() => {
      if (!ready && !connecting && !released && ws.readyState === WebSocket.OPEN) {
        sendJson({ type: 'error', code: 'TIMEOUT', message: 'Tidak ada perintah koneksi yang diterima.' });
        cleanup();
        ws.close(1008, 'Idle timeout');
      }
    }, 15_000);

    heartbeatTimer = setInterval(() => {
      if (released) return;
      if (Date.now() - lastActivityAt > 60_000) {
        sendJson({ type: 'error', code: 'HEARTBEAT_TIMEOUT', message: 'Koneksi tidak aktif terlalu lama dan diputus otomatis.' });
        cleanup();
        ws.close(1001, 'Heartbeat timeout');
      }
    }, 15_000);

    ws.on('pong', () => {
      lastActivityAt = Date.now();
    });

    ws.on('message', async (raw, isBinary) => {
      if (released) return;
      if (!isBinary) {
        const now = Date.now();
        const rawBuf = rawDataToBuffer(raw);
        if (rawBuf.length > 32_768) {
          sendJson({ type: 'error', code: 'FRAME_TOO_LARGE', message: 'Pesan kontrol terlalu besar.' });
          cleanup();
          ws.close(1009, 'Message too large');
          return;
        }
        if (now - textWindowStart >= 5_000) {
          textWindowStart = now;
          textWindowCount = 0;
        }
        textWindowCount += 1;
        if (textWindowCount > 30) {
          sendJson({ type: 'error', code: 'RATE_LIMIT', message: 'Terlalu banyak pesan kontrol.' });
          cleanup();
          ws.close(1008, 'Control flood');
          return;
        }

        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        lastActivityAt = now;

        if (msg.type === 'ping') {
          sendJson({
            type: 'pong',
            ts: msg.ts,
            active: activeRelaySessions,
            max: DEV_WORKER_MAX_SLOTS,
            bytesSent,
          });
          return;
        }
        if (msg.type === 'disconnect') {
          cleanup();
          ws.close(1000, 'Client disconnect');
          return;
        }
        if (msg.type === 'connect' && !connecting && !upstream && !released) {
          connecting = true;
          if (idleTimer !== null) {
            clearTimeout(idleTimer);
            idleTimer = null;
          }
          const protocol = msg.protocol;
          if (!isValidProtocol(protocol)) {
            sendJson({ type: 'error', code: 'INVALID_PROTOCOL', message: 'Protokol server tidak valid.' });
            cleanup();
            ws.close(1008);
            return;
          }
          const rawEnc = (msg.encoding && typeof msg.encoding === 'object'
            ? msg.encoding
            : {}) as Record<string, unknown>;
          const encoding = clampEncoding(msg.encoding as ConnectPayload['encoding']);
          if (DEV_WORKER_LOCKED) {
            const rawBitrate = Number(rawEnc.bitrate);
            let violation: string | null = null;
            if (encoding.mode !== 'client-mp3') {
              violation = 'Jalur 1 hanya mendukung encoder MP3 dari browser (tanpa transcoding server).';
            } else if (encoding.codec !== 'mp3') {
              violation = 'Jalur 1 terkunci pada codec MP3.';
            } else if (!PATH1_LOCKED_BITRATE_SET.has(rawBitrate)) {
              violation = 'Bitrate Jalur 1 dibatasi 32 hingga 64 kbps.';
            } else if (encoding.channels !== 1) {
              violation = 'Kanal Jalur 1 terkunci pada Mono (1 kanal).';
            } else if (encoding.sampleRate !== 44100) {
              violation = 'Sample rate Jalur 1 terkunci pada 44100 Hz.';
            } else if (encoding.bitrateMode !== 'cbr') {
              violation = 'Mode bitrate Jalur 1 terkunci pada CBR.';
            }
            if (violation) {
              sendJson({
                type: 'error',
                code: 'POLICY_VIOLATION',
                message: `${violation} Beralih ke Jalur 2 untuk setelan bebas.`,
              });
              cleanup();
              ws.close(1008, 'Policy violation');
              return;
            }
          }
          if (encoding.mode === 'server-ffmpeg' && !hasFfmpeg) {
            sendJson({
              type: 'error',
              code: 'NO_FFMPEG',
              message: 'FFmpeg tidak tersedia di server. Gunakan mode Worker Browser (MP3).',
            });
            cleanup();
            ws.close(1011);
            return;
          }

          const payload: ConnectPayload = {
            host: String(msg.host ?? ''),
            port: Number(msg.port ?? 8000),
            protocol,
            icecastMethod: msg.icecastMethod === 'ICE1' ? 'ICE1' : msg.icecastMethod === 'SOURCE' ? 'SOURCE' : 'PUT',
            mountpoint: String(msg.mountpoint ?? '/stream'),
            username: String(msg.username ?? 'source'),
            password: String(msg.password ?? ''),
            shoutcastSid: Number(msg.shoutcastSid ?? 1),
            tls: Boolean(msg.tls),
            rejectUnauthorized: msg.rejectUnauthorized !== false,
            customCa: typeof msg.customCa === 'string' ? msg.customCa : undefined,
            streamInfo: (msg.streamInfo as ConnectPayload['streamInfo']) ?? {},
            encoding,
          };

          try {
            const sock = await openUpstreamSocket(payload);
            if (released || ws.readyState !== WebSocket.OPEN) {
              try { sock.destroy(); } catch {}
              return;
            }
            upstream = sock;

            sock.on('error', () => {
              sendJson({ type: 'error', code: 'UPSTREAM_ERROR', message: 'Koneksi server terputus.' });
              cleanup();
              ws.close(1011);
            });
            sock.on('close', () => {
              if (!released) {
                sendJson({ type: 'error', code: 'UPSTREAM_CLOSED', message: 'Server radio menutup koneksi.' });
                cleanup();
                ws.close(1011);
              }
            });

            sessionMode = encoding.mode;
            if (encoding.mode === 'server-ffmpeg') {
              const args = buildFfmpegArgs(encoding, { hasLibfdkAac });
              const proc = spawn('ffmpeg', args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
              if (released || ws.readyState !== WebSocket.OPEN) {
                try { proc.kill('SIGTERM'); } catch {}
                return;
              }
              ffmpeg = proc;
              proc.stdin.on('error', () => {
                if (!released) {
                  sendJson({ type: 'error', code: 'ENCODER_ERROR', message: 'Pipa input encoder FFmpeg terputus.' });
                  cleanup();
                  ws.close(1011);
                }
              });
              proc.stdout.on('data', (chunk: Buffer) => {
                if (!upstream || upstream.destroyed || released) return;
                const ts = Date.now();
                if (upstream.writableLength + chunk.length <= PATH1_POLICY.maxPendingBytes) {
                  stallSince = 0;
                  upstream.write(chunk);
                  bytesSent += chunk.length;
                } else if (!stallSince) {
                  stallSince = ts;
                } else if (ts - stallSince >= 15_000) {
                  sendJson({
                    type: 'error',
                    code: 'UPSTREAM_SLOW',
                    message: 'Server radio tujuan terlalu lambat menerima audio.',
                  });
                  cleanup();
                  ws.close(1011, 'Upstream slow');
                }
              });
              proc.stderr.on('data', () => {
                // Jangan kirim detail stderr mentah ke client
              });
              proc.on('error', () => {
                if (!released) {
                  sendJson({ type: 'error', code: 'ENCODER_ERROR', message: 'Encoder FFmpeg mengalami gangguan.' });
                  cleanup();
                  ws.close(1011);
                }
              });
              proc.on('close', () => {
                if (!released) {
                  sendJson({ type: 'error', code: 'ENCODER_EXIT', message: 'Encoder FFmpeg berhenti tak terduga.' });
                  cleanup();
                  ws.close(1011);
                }
              });
            }

            connecting = false;
            ready = true;
            lastActivityAt = Date.now();
            rateWindowStart = lastActivityAt;
            rateWindowBytes = 0;
            rateWindowFrames = 0;
            overLimitStreak = 0;
            stallSince = 0;
            sendJson({
              type: 'connected',
              active: activeRelaySessions,
              max: DEV_WORKER_MAX_SLOTS,
              label: 'Relay Bawaan Server',
              policy: PATH1_POLICY,
            });
          } catch (err) {
            if (!released) {
              const rawMsg = err instanceof Error ? err.message : '';
              const isSafeMsg =
                Boolean(rawMsg) &&
                !/\b(ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|EPIPE|ERR_)\b/i.test(rawMsg) &&
                !/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(rawMsg);
              sendJson({
                type: 'error',
                code: 'CONNECT_FAILED',
                message: isSafeMsg ? rawMsg : 'Gagal terhubung ke server radio tujuan. Periksa host, port, dan TLS.',
              });
              cleanup();
              ws.close(1011);
            }
          }
        }
        return;
      }

      if (!ready) return;
      const buf = rawDataToBuffer(raw);
      if (buf.length === 0) return;
      const effectiveMaxFrameBytes = !DEV_WORKER_LOCKED && sessionMode === 'server-ffmpeg'
        ? 65_536
        : PATH1_POLICY.maxFrameBytes;
      const effectiveMaxBytesPerSec = !DEV_WORKER_LOCKED && sessionMode === 'server-ffmpeg'
        ? 240_000
        : PATH1_POLICY.maxBytesPerSec;

      if (buf.length > effectiveMaxFrameBytes) {
        sendJson({ type: 'error', code: 'FRAME_TOO_LARGE', message: 'Ukuran paket audio melebihi batas aman.' });
        cleanup();
        ws.close(1009, 'Frame too large');
        return;
      }

      const now = Date.now();
      lastActivityAt = now;
      rateWindowBytes += buf.length;
      rateWindowFrames += 1;
      const elapsed = now - rateWindowStart;
      if (elapsed >= 5000) {
        const bps = (rateWindowBytes * 1000) / elapsed;
        const fps = (rateWindowFrames * 1000) / elapsed;
        if (bps > effectiveMaxBytesPerSec || fps > PATH1_POLICY.maxFramesPerSec) {
          overLimitStreak += 1;
          if (overLimitStreak >= 2) {
            sendJson({
              type: 'error',
              code: 'RATE_LIMIT',
              message: DEV_WORKER_LOCKED
                ? 'Laju data audio melebihi batas aman Jalur 1 (maks 64 kbps).'
                : 'Laju data audio melebihi batas server.',
            });
            cleanup();
            ws.close(1008, 'Rate limit exceeded');
            return;
          }
        } else {
          overLimitStreak = 0;
        }
        rateWindowStart = now;
        rateWindowBytes = 0;
        rateWindowFrames = 0;
      }

      const targetStream =
        sessionMode === 'server-ffmpeg'
          ? ffmpeg && !ffmpeg.stdin.destroyed && ffmpeg.stdin.writable
            ? ffmpeg.stdin
            : null
          : upstream;
      if (!targetStream || targetStream.destroyed) return;
      if (targetStream.writableLength + buf.length <= PATH1_POLICY.maxPendingBytes) {
        stallSince = 0;
        targetStream.write(buf);
        if (targetStream === upstream) bytesSent += buf.length;
      } else {
        if (!stallSince) {
          stallSince = now;
        } else if (now - stallSince >= 15_000) {
          sendJson({
            type: 'error',
            code: 'UPSTREAM_SLOW',
            message: 'Server radio tujuan terlalu lambat menerima audio.',
          });
          cleanup();
          ws.close(1011, 'Upstream slow');
        }
      }
    });

    ws.on('close', () => {
      cleanup();
    });
    ws.on('error', () => {
      cleanup();
    });
  });

  const resolveOrigin = (req: express.Request): string => {
    const envOrigin = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\/[^\s"'<>]+$/i.test(envOrigin)) return envOrigin;
    const host = (req.get('host') || `localhost:${PORT}`).replace(/[^a-zA-Z0-9.:-]/g, '');
    const proto = req.protocol === 'https' ? 'https' : 'http';
    return `${proto}://${host}`;
  };

  app.get('/robots.txt', (req, res) => {
    const origin = resolveOrigin(req);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /ws/\nSitemap: ${origin}/sitemap.xml\n`,
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = resolveOrigin(req);
    const lastmod = '2026-12-21';
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${origin}/</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n  <url>\n    <loc>${origin}/landing</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.9</priority>\n  </url>\n</urlset>\n`,
    );
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    const escapeHtmlAttr = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest' ||
            base === 'index.html' ||
            base === 'shawt-processor.js'
          ) {
            res.setHeader('Cache-Control', 'no-cache');
            if (base === 'manifest.webmanifest') {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            }
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      const origin = resolveOrigin(req);
      const isLanding = req.path.replace(/\/+$/, '') === '/landing';
      const title = isLanding
        ? 'ShawtLive — Studio Siaran Radio Online dari Browser & Ponsel'
        : 'ShawtLive — Aplikasi Siaran Radio Web & Studio DSP';
      const description = isLanding
        ? 'Mulai siaran radio ke Icecast, SHOUTcast, Radio.co & WebRTC WHIP langsung dari browser. Dilengkapi DSP peredam dengung, EQ 10 pita, dan rekam lokal offline.'
        : 'Siaran radio web langsung ke Icecast, SHOUTcast, Radio.co & WebRTC WHIP dari browser atau ponsel. Lengkap dengan DSP, EQ 10 pita, rekam lokal & PWA offline.';
      const canonical = `${origin}${isLanding ? '/landing' : '/'}`;
      const ogImage = `${origin}/og-image.png`;
      try {
        let html = fs.readFileSync(indexHtmlPath, 'utf8');
        html = html
          .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(title)}</title>`)
          .replace(
            /(<meta\s+name="description"\s+content=")[^"]*(")/i,
            `$1${escapeHtmlAttr(description)}$2`,
          )
          .replace(
            /(<meta\s+property="og:title"\s+content=")[^"]*(")/i,
            `$1${escapeHtmlAttr(title)}$2`,
          )
          .replace(
            /(<meta\s+property="og:description"\s+content=")[^"]*(")/i,
            `$1${escapeHtmlAttr(description)}$2`,
          )
          .replace(
            /(<meta\s+property="og:image"\s+content=")[^"]*(")/i,
            `$1${escapeHtmlAttr(ogImage)}$2`,
          )
          .replace(
            /(<meta\s+name="twitter:title"\s+content=")[^"]*(")/i,
            `$1${escapeHtmlAttr(title)}$2`,
          )
          .replace(
            /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/i,
            `$1${escapeHtmlAttr(description)}$2`,
          )
          .replace(
            /(<meta\s+name="twitter:image"\s+content=")[^"]*(")/i,
            `$1${escapeHtmlAttr(ogImage)}$2`,
          )
          .replace(
            '</head>',
            `<link rel="canonical" href="${escapeHtmlAttr(canonical)}" /><meta property="og:url" content="${escapeHtmlAttr(canonical)}" /></head>`,
          );
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
      } catch {
        res.sendFile(indexHtmlPath);
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ShawtLive server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ShawtLive server:', err);
  process.exit(1);
});
