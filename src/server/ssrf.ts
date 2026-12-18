import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export interface ResolvedHost {
  hostname: string;
  ip: string;
  family: 4 | 6;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

export const BLOCKED_PORTS = new Set([
  7, 9, 19, 22, 23, 25, 53, 110, 111, 135, 137, 138, 139, 143,
  161, 162, 389, 445, 465, 514, 587, 636, 993, 995, 1433, 1521,
  2049, 2375, 2376, 3306, 3389, 5432, 5672, 5900, 6379, 9200,
  11211, 27017,
]);

export function formatHostForUrl(host: string): string {
  const clean = host.trim();
  return clean.includes(':') && !clean.startsWith('[') ? `[${clean}]` : clean;
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

function expandIPv6(rawIp: string): number[] | null {
  const ip = rawIp.toLowerCase().split('%')[0];
  if (!ip) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || !net.isIPv4(tok)) return null;
        const v4 = tok.split('.').map((n) => Number.parseInt(n, 10));
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateIPv6(rawIp: string): boolean {
  const g = expandIPv6(rawIp);
  if (!g) return true;

  const allZeroHead5 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  // ::/128 (unspecified) and ::1/128 (loopback)
  if (allZeroHead5 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
  // ::ffff:0:0/96 (IPv4-mapped) and ::/96 (deprecated IPv4-compatible)
  if (allZeroHead5 && (g[5] === 0xffff || g[5] === 0)) {
    const ipv4 = `${(g[6] >> 8) & 255}.${g[6] & 255}.${(g[7] >> 8) & 255}.${g[7] & 255}`;
    return isPrivateIPv4(ipv4);
  }
  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
  if (g[0] === 0x0064 && g[1] === 0xff9b && (g[2] === 0x0001 || (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0))) {
    return true;
  }
  // 100::/64 (discard-only)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // 2001::/32 (Teredo), 2001:10::/28 (ORCHID), 2001:20::/28 (ORCHIDv2), 2001:db8::/32 (documentation)
  if (
    g[0] === 0x2001 &&
    (g[1] === 0x0000 || (g[1] & 0xfff0) === 0x0010 || (g[1] & 0xfff0) === 0x0020 || g[1] === 0x0db8)
  ) {
    return true;
  }
  // 2002::/16 (6to4 relay)
  if (g[0] === 0x2002) return true;
  // fc00::/7 (ULA)
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (multicast)
  if ((g[0] & 0xff00) === 0xff00) return true;
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIPv4(ip);
  if (kind === 6) return isPrivateIPv6(ip);
  return true;
}

export function isTrustedProxyAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  let ip = addr.trim().toLowerCase();
  if (!ip) return false;
  const pct = ip.indexOf('%');
  if (pct >= 0) ip = ip.slice(0, pct);
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) ip = mapped;
  }
  const fam = net.isIP(ip);
  if (fam === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return false;
    const [a, b] = parts;
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (fam === 6) {
    return ip === '::1' || /^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip);
  }
  return false;
}

function isAmbiguousNumericHost(host: string): boolean {
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;
  const labels = host.split('.');
  if (labels.length <= 4 && labels.every((l) => /^(0x[0-9a-f]+|\d+)$/i.test(l))) {
    if (labels.length !== 4) return true; // shorthand 127.1
    if (labels.some((l) => /^0x/i.test(l) || (l.length > 1 && l.startsWith('0')))) return true; // hex/octal
    if (labels.some((l) => Number.parseInt(l, 10) > 255)) return true;
  }
  return false;
}

export function publicError(message: string): Error & { isPublic: true } {
  const err = new Error(message) as Error & { isPublic: true };
  err.isPublic = true;
  return err;
}

export function safeServerErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const rec = err as { isPublic?: boolean; message?: unknown; name?: unknown };
    if (rec.isPublic === true && typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message;
    }
    if (rec.name === 'TimeoutError' || rec.name === 'AbortError') {
      return 'Waktu tunggu server tujuan habis.';
    }
  }
  return fallback;
}

export function sanitizeHostname(raw: unknown): string {
  if (typeof raw !== 'string') throw publicError('Alamat host tidak valid.');
  const host = raw.trim().replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host || host.length > 253) throw publicError('Alamat host tidak valid.');
  if (net.isIPv6(host)) {
    return host;
  }
  if (/[\s\r\n\0/\\@:?#]/.test(host)) {
    throw publicError('Alamat host mengandung karakter yang tidak diizinkan.');
  }
  if (isAmbiguousNumericHost(host)) {
    throw publicError('Format alamat IP tidak valid. Gunakan format standar IPv4 (mis. 203.0.113.10) atau nama domain.');
  }
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    throw publicError('Alamat host lokal atau internal tidak diizinkan.');
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) {
    throw publicError('Alamat host mengandung karakter yang tidak valid.');
  }
  return host;
}

export function sanitizePort(raw: unknown, opts?: { allowRestricted?: boolean }): number {
  const port = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw publicError('Port server harus antara 1 sampai 65535.');
  }
  if (!opts?.allowRestricted && BLOCKED_PORTS.has(port)) {
    throw publicError(`Port ${port} diblokir karena termasuk port layanan non-streaming.`);
  }
  return port;
}

export async function resolvePublicHost(rawHost: unknown): Promise<ResolvedHost> {
  const hostname = sanitizeHostname(rawHost);
  const literalKind = net.isIP(hostname);
  if (literalKind === 4 || literalKind === 6) {
    if (isBlockedIp(hostname)) {
      throw publicError('Koneksi ke alamat IP privat atau lokal tidak diizinkan.');
    }
    return { hostname, ip: hostname, family: literalKind };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: false });
  } catch {
    throw publicError(`Host "${hostname}" tidak ditemukan (DNS gagal).`);
  }
  if (!records.length) {
    throw publicError(`Host "${hostname}" tidak memiliki alamat IP.`);
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw publicError('Host mengarah ke alamat jaringan privat atau lokal yang diblokir.');
    }
  }
  const preferred = records.find((r) => r.family === 4) ?? records[0];
  return {
    hostname,
    ip: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}

export interface SafeHttpOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  rejectUnauthorized?: boolean;
  ca?: string;
}

export interface SafeHttpResult {
  status: number;
  contentType: string;
  text: string;
}

export async function safeHttpRequest(
  rawUrl: string,
  options: SafeHttpOptions = {},
): Promise<SafeHttpResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw publicError('Format URL tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw publicError('Hanya protokol http dan https yang diizinkan.');
  }

  const isHttps = parsed.protocol === 'https:';
  const port = parsed.port ? sanitizePort(parsed.port) : isHttps ? 443 : 80;
  const resolved = await resolvePublicHost(parsed.hostname);
  const timeoutMs = options.timeoutMs ?? 6000;
  const maxBytes = options.maxBytes ?? 256 * 1024;
  const formattedHost = formatHostForUrl(resolved.hostname);
  const hostHeader = parsed.port ? `${formattedHost}:${port}` : formattedHost;

  return new Promise<SafeHttpResult>((resolve, reject) => {
    const reqHeaders: Record<string, string> = {
      'User-Agent': 'ShawtLive/1.0 (BUTT-compatible)',
      ...options.headers,
      Host: hostHeader,
      Connection: 'close',
    };
    if (options.body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(options.body, 'utf8'));
    }

    const baseOpts: http.RequestOptions = {
      host: resolved.ip,
      family: resolved.family,
      port,
      path: `${parsed.pathname}${parsed.search}`,
      method: options.method ?? 'GET',
      headers: reqHeaders,
      timeout: timeoutMs,
    };

    const req = isHttps
      ? https.request({
          ...baseOpts,
          servername: net.isIP(resolved.hostname) ? undefined : resolved.hostname,
          rejectUnauthorized: options.rejectUnauthorized ?? true,
          ca: options.ca || undefined,
        })
      : http.request(baseOpts);

    let settled = false;
    const finish = (err: Error | null, res?: SafeHttpResult) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else if (res) resolve(res);
    };

    req.on('timeout', () => {
      req.destroy();
      finish(publicError('Waktu koneksi ke server habis (timeout).'));
    });

    req.on('error', () => {
      finish(publicError('Gagal menghubungi server tujuan.'));
    });

    req.on('response', (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        finish(publicError(`Server merespons redirect (${status}) yang tidak diikuti demi keamanan.`));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          req.destroy();
          finish(publicError('Respons server terlalu besar.'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        finish(null, {
          status,
          contentType: String(res.headers['content-type'] ?? ''),
          text: Buffer.concat(chunks).toString('utf8'),
        });
      });
      res.on('error', () => finish(publicError('Gagal membaca respons server tujuan.')));
    });

    if (options.body !== undefined) {
      req.write(options.body, 'utf8');
    }
    req.end();
  });
}
