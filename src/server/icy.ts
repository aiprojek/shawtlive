import { formatHostForUrl } from './ssrf.ts';

export type ServerProtocol = 'icecast' | 'shoutcast1' | 'shoutcast2' | 'radioco';
export type AudioCodec = 'mp3' | 'ogg' | 'opus' | 'aac' | 'flac';

export interface StreamInfoPayload {
  name?: string;
  description?: string;
  genre?: string;
  url?: string;
  irc?: string;
  icq?: string;
  aim?: string;
  isPublic?: boolean;
}

export interface EncodingPayload {
  mode: 'client-mp3' | 'server-ffmpeg';
  codec: AudioCodec;
  sampleRate: number;
  channels: 1 | 2;
  bitrate: number;
  bitrateMode?: 'cbr' | 'vbr' | 'abr';
  mp3Quality?: number;
  mp3StereoMode?: 'auto' | 'stereo' | 'joint';
  vorbisQuality?: number;
  vorbisMinBitrate?: number;
  vorbisMaxBitrate?: number;
  opusApp?: 'audio' | 'voip' | 'lowdelay';
  opusBandwidth?: 'fullband' | 'superwideband' | 'wideband' | 'mediumband' | 'narrowband';
  aacProfile?: 'auto' | 'aac_low' | 'aac_he' | 'aac_he_v2';
  flacLevel?: number;
}

export interface ConnectPayload {
  host: string;
  port: number;
  protocol: ServerProtocol;
  icecastMethod?: 'PUT' | 'SOURCE' | 'ICE1';
  mountpoint?: string;
  username?: string;
  password: string;
  shoutcastSid?: number;
  tls?: boolean;
  rejectUnauthorized?: boolean;
  customCa?: string;
  streamInfo?: StreamInfoPayload;
  encoding: EncodingPayload;
}

export function cleanHeaderValue(raw: unknown, maxLen = 256): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\0]+/g, ' ').trim().slice(0, maxLen);
}

export function cleanSecretValue(raw: unknown, maxLen = 256): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\0]+/g, '').slice(0, maxLen);
}

export function normalizeMountpoint(raw: unknown): string {
  const cleaned = cleanHeaderValue(raw, 200).replace(/\s+/g, '');
  if (!cleaned) return '/stream';
  const collapsed = (cleaned.startsWith('/') ? cleaned : `/${cleaned}`).replace(/^\/+/, '/');
  return collapsed;
}

export function isRootMountpoint(raw: unknown): boolean {
  const cleaned = cleanHeaderValue(raw, 200).replace(/\s+/g, '');
  if (!cleaned) return false;
  const normalized = (cleaned.startsWith('/') ? cleaned : `/${cleaned}`).replace(/^\/+/, '/');
  return normalized === '/';
}

export function extractFinalHttpStatusLine(rawResponse: string): string {
  const lines = String(rawResponse ?? '').split(/\r?\n/);
  let lastStatusLine = '';
  let firstNonEmpty = '';
  for (const line of lines) {
    const cleanLine = line.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 160);
    if (!cleanLine) continue;
    if (!firstNonEmpty) firstNonEmpty = cleanLine;
    if (/^(?:HTTP\/1\.\d|ICY|ICE\/1\.\d)\s+\d{3}\b/i.test(cleanLine)) {
      lastStatusLine = cleanLine;
    }
  }
  return lastStatusLine || firstNonEmpty;
}

export function isIcecastSuccessStatusLine(statusLine: string): boolean {
  return /^(?:HTTP\/1\.\d|ICY|ICE\/1\.\d)\s+(100|200)\b/i.test(String(statusLine ?? '').trim());
}

export function shouldFallbackIcecastPutToSource(statusLine: string): boolean {
  const cleanLine = String(statusLine ?? '').trim();
  // Server menutup koneksi kosong atau membalas non-HTTP saat menerima PUT
  if (!cleanLine) return true;
  if (!/^(?:HTTP\/1\.\d|ICY|ICE\/1\.\d)\s+\d{3}\b/i.test(cleanLine)) return true;
  // Kode penolakan metode/header PUT (jangan retry pada 401/403/404 agar tidak memicu blokir)
  return /^(?:HTTP|ICE)\/1\.\d\s+(400|405|411|417|501)\b/i.test(cleanLine);
}

export function codecMimeType(codec: AudioCodec): string {
  switch (codec) {
    case 'mp3':
      return 'audio/mpeg';
    case 'ogg':
    case 'opus':
      return 'application/ogg';
    case 'aac':
      return 'audio/aacp';
    case 'flac':
      return 'application/ogg';
  }
}

export function buildIcecastHandshake(payload: ConnectPayload, method: 'PUT' | 'SOURCE' | 'ICE1'): string {
  const mount = normalizeMountpoint(payload.mountpoint);
  const user = cleanHeaderValue(payload.username || 'source', 128) || 'source';
  const pass = cleanSecretValue(payload.password, 256);
  const auth = Buffer.from(`${user}:${pass}`, 'utf8').toString('base64');
  const info = payload.streamInfo ?? {};
  const mime = codecMimeType(payload.encoding.codec);
  const audioInfo = `bitrate=${payload.encoding.bitrate};channels=${payload.encoding.channels};samplerate=${payload.encoding.sampleRate}`;

  const lines: string[] = [];
  if (method === 'PUT') {
    lines.push(`PUT ${mount} HTTP/1.1`);
    lines.push(`Host: ${formatHostForUrl(cleanHeaderValue(payload.host))}:${payload.port}`);
    lines.push('Expect: 100-continue');
  } else if (method === 'ICE1') {
    lines.push(`SOURCE ${mount} ICE/1.0`);
    lines.push(`Host: ${formatHostForUrl(cleanHeaderValue(payload.host))}:${payload.port}`);
  } else {
    lines.push(`SOURCE ${mount} HTTP/1.0`);
    lines.push(`Host: ${formatHostForUrl(cleanHeaderValue(payload.host))}:${payload.port}`);
  }

  lines.push(`Authorization: Basic ${auth}`);
  lines.push('User-Agent: ShawtLive/1.0 (BUTT 1.47 compatible)');
  lines.push(`Content-Type: ${mime}`);
  lines.push(`ice-name: ${cleanHeaderValue(info.name) || 'ShawtLive Broadcast'}`);
  if (info.genre) lines.push(`ice-genre: ${cleanHeaderValue(info.genre)}`);
  if (info.description) lines.push(`ice-description: ${cleanHeaderValue(info.description)}`);
  if (info.url) lines.push(`ice-url: ${cleanHeaderValue(info.url)}`);
  if (info.irc) lines.push(`ice-irc: ${cleanHeaderValue(info.irc)}`);
  if (info.icq) lines.push(`ice-icq: ${cleanHeaderValue(info.icq)}`);
  if (info.aim) lines.push(`ice-aim: ${cleanHeaderValue(info.aim)}`);
  lines.push(`ice-public: ${info.isPublic ? '1' : '0'}`);
  lines.push(`ice-audio-info: ${audioInfo}`);
  lines.push('');
  lines.push('');
  return lines.join('\r\n');
}

export function buildShoutcastPasswordLine(payload: ConnectPayload): string {
  const pass = cleanSecretValue(payload.password, 256);
  const rawUser = cleanHeaderValue(payload.username, 128);
  const user = rawUser && rawUser.toLowerCase() !== 'source' ? rawUser : '';
  const rawSid = payload.shoutcastSid ?? 1;
  const sid: number = Number.isInteger(rawSid) && rawSid > 1 ? rawSid : 1;
  if (payload.protocol === 'shoutcast2') {
    const base = user ? `${user}:${pass}` : pass;
    return sid > 1 ? `${base}:#${sid}\r\n` : `${base}\r\n`;
  }
  return `${pass}\r\n`;
}

export function buildShoutcastHeaders(payload: ConnectPayload): string {
  const info = payload.streamInfo ?? {};
  const mime = payload.encoding.codec === 'aac' ? 'audio/aacp' : 'audio/mpeg';
  const lines = [
    `content-type:${mime}`,
    `icy-name:${cleanHeaderValue(info.name) || 'ShawtLive Broadcast'}`,
    `icy-genre:${cleanHeaderValue(info.genre) || 'Various'}`,
  ];
  const infoUrl = cleanHeaderValue(info.url);
  if (infoUrl) lines.push(`icy-url:${infoUrl}`);
  lines.push(
    `icy-irc:${cleanHeaderValue(info.irc) || 'N/A'}`,
    `icy-icq:${cleanHeaderValue(info.icq) || 'N/A'}`,
    `icy-aim:${cleanHeaderValue(info.aim) || 'N/A'}`,
    `icy-pub:${info.isPublic ? '1' : '0'}`,
    `icy-br:${payload.encoding.bitrate}`,
    `icy-sr:${payload.encoding.sampleRate}`,
    `icy-reset:1`,
    '',
    '',
  );
  return lines.join('\r\n');
}

export interface UpstreamErrorContext {
  triedFallback?: boolean;
  fallbackFrom?: 'PUT' | 'SOURCE' | 'ICE1';
  method?: 'PUT' | 'SOURCE' | 'ICE1';
  tls?: boolean;
}

function formatIcecastMethodLabel(method?: 'PUT' | 'SOURCE' | 'ICE1'): string {
  if (method === 'ICE1') return 'SOURCE ICE/1.0';
  if (method === 'SOURCE') return 'SOURCE';
  if (method === 'PUT') return 'PUT';
  return 'PUT/SOURCE';
}

export function explainShoutcastRejection(rawResponse: string): string {
  const text = String(rawResponse ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 160);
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

export function explainUpstreamError(
  protocol: ServerProtocol,
  rawResponse: string,
  context?: UpstreamErrorContext,
): string {
  if (protocol === 'shoutcast1' || protocol === 'shoutcast2') {
    return explainShoutcastRejection(rawResponse);
  }
  const statusLine = extractFinalHttpStatusLine(rawResponse);
  if (protocol === 'radioco') {
    if (/401|403|invalid password|unauthorized/i.test(statusLine)) {
      return 'Radio.co menolak koneksi. Pastikan ada jadwal Live Event aktif saat ini dan password/DJ login sudah benar.';
    }
  }
  const tlsNote = context?.tls === true ? 'TLS' : context?.tls === false ? 'non-TLS' : 'TCP/TLS';
  const methodNote = formatIcecastMethodLabel(context?.method);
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
    const modeNote = context?.triedFallback
      ? context?.fallbackFrom
        ? `${formatIcecastMethodLabel(context.fallbackFrom)} → ${methodNote}`
        : context?.method === 'PUT'
          ? 'SOURCE → PUT'
          : 'PUT → SOURCE'
      : methodNote;
    if (protocol === 'radioco') {
      return `Radio.co menutup koneksi tanpa respons (${modeNote}, ${tlsNote}). Periksa SSL/TLS, port, jadwal Live Event, atau coba tipe SHOUTcast jika panel memakai kredensial DJ SHOUTcast.`;
    }
    return `Server menutup koneksi tanpa respons (${modeNote}, ${tlsNote}). Periksa kecocokan SSL/TLS, port source/DJ (bukan port listener/panel), username ("source" vs username DJ), mountpoint sesuai panel (/, /stream, /live), atau coba tipe SHOUTcast bila server bukan Icecast murni.`;
  }
  return `Server menolak koneksi: ${statusLine}`;
}

const ALLOWED_SAMPLE_RATES = new Set([22050, 24000, 32000, 44100, 48000]);
const ALLOWED_BITRATES = new Set([32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]);
const ALLOWED_OPUS_BW = new Set(['narrowband', 'mediumband', 'wideband', 'superwideband', 'fullband']);
const ALLOWED_OPUS_APP = new Set(['audio', 'voip', 'lowdelay']);

function finiteOr(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function clampEncoding(raw: Partial<EncodingPayload> | undefined): EncodingPayload {
  const codec: AudioCodec =
    raw?.codec === 'ogg' || raw?.codec === 'opus' || raw?.codec === 'aac' || raw?.codec === 'flac'
      ? raw.codec
      : 'mp3';
  const sampleRate = ALLOWED_SAMPLE_RATES.has(Number(raw?.sampleRate))
    ? Number(raw?.sampleRate)
    : 44100;
  const channels: 1 | 2 = Number(raw?.channels) === 1 ? 1 : 2;
  const bitrate = ALLOWED_BITRATES.has(Number(raw?.bitrate)) ? Number(raw?.bitrate) : 128;

  // BUTT 1.47.0 fix: ensure Vorbis VBR max >= min (never mistakenly use min as upper limit)
  const rawMin = Number(raw?.vorbisMinBitrate ?? 0);
  const rawMax = Number(raw?.vorbisMaxBitrate ?? 0);
  const vorbisMinBitrate = ALLOWED_BITRATES.has(rawMin) ? rawMin : 0;
  let vorbisMaxBitrate = ALLOWED_BITRATES.has(rawMax) ? rawMax : 0;
  if (vorbisMinBitrate > 0 && vorbisMaxBitrate > 0 && vorbisMaxBitrate < vorbisMinBitrate) {
    vorbisMaxBitrate = vorbisMinBitrate;
  }

  return {
    mode: raw?.mode === 'server-ffmpeg' ? 'server-ffmpeg' : 'client-mp3',
    codec,
    sampleRate,
    channels,
    bitrate,
    bitrateMode: raw?.bitrateMode === 'vbr' || raw?.bitrateMode === 'abr' ? raw.bitrateMode : 'cbr',
    mp3Quality: Math.min(9, Math.max(0, Math.round(finiteOr(raw?.mp3Quality, 3)))),
    mp3StereoMode:
      raw?.mp3StereoMode === 'stereo' || raw?.mp3StereoMode === 'joint'
        ? raw.mp3StereoMode
        : 'auto',
    vorbisQuality: Math.min(10, Math.max(-1, finiteOr(raw?.vorbisQuality, 3))),
    vorbisMinBitrate,
    vorbisMaxBitrate,
    opusApp: ALLOWED_OPUS_APP.has(String(raw?.opusApp))
      ? (raw?.opusApp as 'audio' | 'voip' | 'lowdelay')
      : 'audio',
    opusBandwidth: ALLOWED_OPUS_BW.has(String(raw?.opusBandwidth))
      ? (raw?.opusBandwidth as EncodingPayload['opusBandwidth'])
      : 'fullband',
    aacProfile:
      raw?.aacProfile === 'aac_low' || raw?.aacProfile === 'aac_he' || raw?.aacProfile === 'aac_he_v2'
        ? raw.aacProfile
        : 'auto',
    flacLevel: Math.min(8, Math.max(0, Math.round(finiteOr(raw?.flacLevel, 5)))),
  };
}

const OPUS_BANDWIDTH_CUTOFF: Record<NonNullable<EncodingPayload['opusBandwidth']>, number> = {
  narrowband: 4000,
  mediumband: 6000,
  wideband: 8000,
  superwideband: 12000,
  fullband: 20000,
};

export function buildFfmpegArgs(enc: EncodingPayload, opts?: { hasLibfdkAac?: boolean }): string[] {
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    's16le',
    '-ar',
    String(enc.sampleRate),
    '-ac',
    String(enc.channels),
    '-i',
    'pipe:0',
    '-fflags',
    '+nobuffer+flush_packets',
    '-flush_packets',
    '1',
  ];

  switch (enc.codec) {
    case 'mp3':
      args.push('-c:a', 'libmp3lame');
      if (enc.bitrateMode === 'vbr') {
        args.push('-q:a', String(enc.mp3Quality ?? 3));
      } else {
        args.push('-b:a', `${enc.bitrate}k`);
        if (enc.bitrateMode === 'abr') args.push('-abr', '1');
      }
      if (enc.channels === 2 && enc.mp3StereoMode === 'joint') {
        args.push('-joint_stereo', '1');
      } else if (enc.channels === 2 && enc.mp3StereoMode === 'stereo') {
        args.push('-joint_stereo', '0');
      }
      args.push('-f', 'mp3', 'pipe:1');
      break;

    case 'ogg':
      args.push('-c:a', 'libvorbis');
      if (enc.bitrateMode === 'vbr') {
        args.push('-q:a', String(enc.vorbisQuality ?? 3));
        if (enc.vorbisMinBitrate && enc.vorbisMinBitrate > 0) {
          args.push('-minrate', `${enc.vorbisMinBitrate}k`);
        }
        if (enc.vorbisMaxBitrate && enc.vorbisMaxBitrate > 0) {
          args.push('-maxrate', `${enc.vorbisMaxBitrate}k`);
        }
      } else {
        args.push('-b:a', `${enc.bitrate}k`);
      }
      args.push('-f', 'ogg', 'pipe:1');
      break;

    case 'opus':
      args.push('-c:a', 'libopus', '-ar', '48000', '-b:a', `${enc.bitrate}k`);
      args.push('-application', enc.opusApp ?? 'audio');
      if (enc.opusBandwidth && OPUS_BANDWIDTH_CUTOFF[enc.opusBandwidth]) {
        args.push('-cutoff', String(OPUS_BANDWIDTH_CUTOFF[enc.opusBandwidth]));
      }
      args.push('-vbr', enc.bitrateMode === 'cbr' ? 'off' : 'on');
      args.push('-frame_duration', '20');
      args.push('-f', 'ogg', 'pipe:1');
      break;

    case 'aac':
      if (opts?.hasLibfdkAac) {
        args.push('-c:a', 'libfdk_aac', '-b:a', `${enc.bitrate}k`);
        if (enc.aacProfile && enc.aacProfile !== 'auto') {
          args.push('-profile:a', enc.aacProfile);
        }
      } else {
        // Native FFmpeg AAC encoder does not support aac_he / aac_he_v2; fall back cleanly to AAC-LC
        args.push('-c:a', 'aac', '-b:a', `${enc.bitrate}k`, '-profile:a', 'aac_low');
      }
      args.push('-f', 'adts', 'pipe:1');
      break;

    case 'flac':
      args.push('-c:a', 'flac', '-compression_level', String(enc.flacLevel ?? 5));
      args.push('-f', 'ogg', 'pipe:1');
      break;
  }

  return args;
}

export interface MetadataCandidate {
  url: string;
  headers: Record<string, string>;
  label: string;
}

export function buildMetadataCandidates(params: {
  protocol: ServerProtocol;
  host: string;
  port: number;
  tls?: boolean;
  mountpoint?: string;
  username?: string;
  password: string;
  shoutcastSid?: number;
  song: string;
}): MetadataCandidate[] {
  const scheme = params.tls ? 'https' : 'http';
  const song = cleanHeaderValue(params.song, 300);
  const formattedHost = formatHostForUrl(params.host);
  const pass = cleanSecretValue(params.password, 256);
  const user = cleanHeaderValue(params.username || '', 128);
  const ua = 'Mozilla/5.0 (ShawtLive; BUTT-compatible)';

  if (params.protocol === 'icecast' || params.protocol === 'radioco') {
    const mount = normalizeMountpoint(params.mountpoint);
    const effectiveUser = user || 'source';
    const auth = Buffer.from(`${effectiveUser}:${pass}`, 'utf8').toString('base64');
    // BUTT 1.47.0: URL-encode mountpoint when submitting a new song
    const qs = `mode=updinfo&mount=${encodeURIComponent(mount)}&song=${encodeURIComponent(song)}`;
    return [
      {
        label: 'icecast-basic',
        url: `${scheme}://${formattedHost}:${params.port}/admin/metadata?${qs}`,
        headers: { Authorization: `Basic ${auth}`, 'User-Agent': ua },
      },
    ];
  }

  const rawSid = params.shoutcastSid ?? 1;
  const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;
  const scUser = user && user.toLowerCase() !== 'source' ? user : '';
  const encodedSong = encodeURIComponent(song);
  const encodedPass = encodeURIComponent(pass);
  const candidates: MetadataCandidate[] = [];

  if (params.protocol === 'shoutcast2' && scUser) {
    const combinedPass = `${scUser}:${pass}`;
    candidates.push({
      label: 'sc2-userpass-query',
      url: `${scheme}://${formattedHost}:${params.port}/admin.cgi?pass=${encodeURIComponent(combinedPass)}&sid=${sid}&mode=updinfo&song=${encodedSong}`,
      headers: { 'User-Agent': ua },
    });
    candidates.push({
      label: 'sc2-userpass-basic',
      url: `${scheme}://${formattedHost}:${params.port}/admin.cgi?pass=${encodedPass}&sid=${sid}&mode=updinfo&song=${encodedSong}`,
      headers: {
        Authorization: `Basic ${Buffer.from(combinedPass, 'utf8').toString('base64')}`,
        'User-Agent': ua,
      },
    });
  }

  candidates.push({
    label: 'sc-pass-sid',
    url: `${scheme}://${formattedHost}:${params.port}/admin.cgi?pass=${encodedPass}&sid=${sid}&mode=updinfo&song=${encodedSong}`,
    headers: { 'User-Agent': ua },
  });

  candidates.push({
    label: 'sc-admin-basic',
    url: `${scheme}://${formattedHost}:${params.port}/admin.cgi?pass=${encodedPass}&sid=${sid}&mode=updinfo&song=${encodedSong}`,
    headers: {
      Authorization: `Basic ${Buffer.from(`admin:${pass}`, 'utf8').toString('base64')}`,
      'User-Agent': ua,
    },
  });

  if (params.protocol === 'shoutcast1' || sid === 1) {
    candidates.push({
      label: 'sc1-legacy-no-sid',
      url: `${scheme}://${formattedHost}:${params.port}/admin.cgi?mode=updinfo&pass=${encodedPass}&song=${encodedSong}`,
      headers: { 'User-Agent': ua },
    });
  }

  return candidates;
}

export function buildMetadataUrl(params: {
  protocol: ServerProtocol;
  host: string;
  port: number;
  tls?: boolean;
  mountpoint?: string;
  username?: string;
  password: string;
  shoutcastSid?: number;
  song: string;
}): { url: string; headers: Record<string, string> } {
  const first = buildMetadataCandidates(params)[0];
  return { url: first.url, headers: first.headers };
}

export function inspectMetadataResponse(
  protocol: ServerProtocol,
  status: number,
  bodyText: string,
): { ok: boolean; reason?: string } {
  if (status < 200 || status >= 300) {
    if (status === 401 || status === 403) {
      return { ok: false, reason: `Otentikasi pembaruan judul ditolak server (HTTP ${status}). Periksa password/username admin atau source.` };
    }
    return { ok: false, reason: `Server menolak pembaruan judul siaran (HTTP ${status}).` };
  }

  if (protocol === 'shoutcast1' || protocol === 'shoutcast2') {
    const text = String(bodyText || '');
    if (
      /\b(invalid password|invalid administrator password|wrong password|unauthorized|not authorized|access denied)\b/i.test(text)
    ) {
      return { ok: false, reason: 'Password admin/source SHOUTcast ditolak saat memperbarui judul siaran.' };
    }
    if (/\b(stream not found|no such stream|invalid sid|unknown stream)\b/i.test(text)) {
      return { ok: false, reason: 'Stream ID (SID) SHOUTcast tidak ditemukan atau belum aktif.' };
    }
    if (/<form\b/i.test(text) && /type\s*=\s*["']?password["']?/i.test(text)) {
      return { ok: false, reason: 'SHOUTcast meminta login admin (password ditolak untuk pembaruan judul).' };
    }
  }

  return { ok: true };
}

function toListenerInt(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return Math.floor(val);
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number.parseInt(val.trim(), 10);
  return null;
}

function listenUrlMatchesMount(listenurl: unknown, targetMount: string): boolean {
  const raw = String(listenurl ?? '').trim();
  if (!raw) return false;
  try {
    const pathname = new URL(raw).pathname.replace(/^\/+/, '/');
    return pathname === targetMount;
  } catch {
    const normalized = (raw.startsWith('/') ? raw : `/${raw}`).split(/[?#]/)[0].replace(/^\/+/, '/');
    return normalized === targetMount;
  }
}

export function parseListenerCount(
  protocol: ServerProtocol,
  text: string,
  mountpoint?: string,
): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Icecast /status-json.xsl or custom JSON (AzuraCast etc.)
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed) as Record<string, unknown>;
      // AzuraCast style
      const listenersObj = data.listeners as Record<string, unknown> | undefined;
      if (listenersObj) {
        const current = toListenerInt(listenersObj.current);
        if (current !== null) return current;
      }
      const direct = toListenerInt(data.listeners);
      if (direct !== null) return direct;
      // SHOUTcast JSON stats
      const scCurrent = toListenerInt(data.currentlisteners);
      if (scCurrent !== null) return scCurrent;
      // Icecast icestats
      const icestats = data.icestats as Record<string, unknown> | undefined;
      if (icestats?.source) {
        const sources = Array.isArray(icestats.source) ? icestats.source : [icestats.source];
        const target = normalizeMountpoint(mountpoint);
        const match = sources.find((s) =>
          listenUrlMatchesMount((s as Record<string, unknown>)?.listenurl, target),
        ) as Record<string, unknown> | undefined;
        const picked = match ?? (sources.length === 1 ? (sources[0] as Record<string, unknown>) : undefined);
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

  // SHOUTcast XML /7.html fallback (BUTT 1.45.0 safe handling when streamhidestats=all)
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

  // Plain integer from custom stats URL
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  return null;
}
