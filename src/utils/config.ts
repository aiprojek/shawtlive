import {
  createDefaultConfig,
  createDefaultServer,
  createDefaultStreamInfo,
} from '../types/broadcast';
import type {
  AudioCodec,
  ChannelRouting,
  CustomEqPreset,
  MidiAction,
  MidiBinding,
  RecCodec,
  SecondarySourceMode,
  ServerProfile,
  ServerType,
  ShawtConfig,
  StreamInfoProfile,
} from '../types/broadcast';

const STORAGE_KEY = 'shawtlive_config_v1';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RESERVED_INI_SECTIONS = new Set([
  'main',
  'audio',
  'record',
  'dsp',
  'tls',
  'gui',
  'shawtlive_relay',
  'shawtlive_stream',
  'shawtlive_audio',
  'shawtlive_encoding',
  'shawtlive_dsp',
  'shawtlive_recording',
  'shawtlive_midi',
  'shawtlive_tls',
  'shawtlive_misc',
]);
const VALID_MIDI_ACTIONS = new Set<MidiAction>([
  'toggleBroadcast',
  'startBroadcast',
  'stopBroadcast',
  'toggleRecord',
  'startRecord',
  'stopRecord',
  'splitRecord',
  'toggleMute',
  'masterGain',
  'crossfader',
  'primaryGain',
  'secondaryGain',
]);
const VALID_SERVER_TYPES = new Set<ServerType>(['icecast', 'shoutcast1', 'shoutcast2', 'radioco', 'whip']);
const VALID_SECONDARY_MODES = new Set<SecondarySourceMode>(['none', 'device', 'display', 'file', 'tone']);
const VALID_ROUTINGS = new Set<ChannelRouting>(['stereo', 'mono', 'left', 'right', 'swap']);
const VALID_SAMPLE_RATES = new Set([22050, 24000, 32000, 44100, 48000]);
const VALID_BUFFER_SIZES = new Set([256, 512, 1024, 2048, 4096]);
const VALID_CODECS = new Set<AudioCodec>(['mp3', 'ogg', 'opus', 'aac', 'flac']);
const VALID_REC_CODECS = new Set<RecCodec>(['wav', 'mp3', 'webm-opus']);
const VALID_MP3_STEREO = new Set(['auto', 'stereo', 'joint']);
const VALID_OPUS_APP = new Set(['audio', 'voip', 'lowdelay']);
const VALID_OPUS_BW = new Set(['fullband', 'superwideband', 'wideband', 'mediumband', 'narrowband']);
const VALID_AAC_PROFILE = new Set(['auto', 'aac_low', 'aac_he', 'aac_he_v2']);

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function iniLineVal(val: unknown): string {
  return String(val ?? '').replace(/[\r\n\0]+/g, ' ').trim();
}

function iniSectionName(val: unknown): string {
  const cleaned = iniLineVal(val).replace(/[[\];]+/g, ' ').trim();
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned)) return 'Unnamed';
  return cleaned;
}

function allocUniqueSection(rawName: unknown, used: Set<string>, fallbackPrefix: string): string {
  let base = iniSectionName(rawName);
  if (RESERVED_INI_SECTIONS.has(base.toLowerCase()) || FORBIDDEN_KEYS.has(base)) {
    base = `${fallbackPrefix} ${base}`;
  }
  let candidate = base;
  let counter = 2;
  while (used.has(candidate.toLowerCase()) || FORBIDDEN_KEYS.has(candidate)) {
    candidate = `${base} (${counter})`;
    counter += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToUtf8(b64: string): string {
  try {
    const bin = atob(b64.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

function parseJsonStringField(raw: string | undefined, fallback: string): string {
  if (raw === undefined) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'string' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function parseBoolIni(primary: string | undefined, fallbackIni: string | undefined, defaultVal: boolean): boolean {
  const val = primary !== undefined ? primary : fallbackIni;
  if (val === undefined || val === '') return defaultVal;
  return val === '1' || val.toLowerCase() === 'true';
}

function parseNumIni(primary: string | undefined, fallbackIni: string | undefined, defaultVal: number): number {
  const raw = primary !== undefined && primary !== '' ? primary : fallbackIni;
  if (raw === undefined || raw === '') return defaultVal;
  const n = Number(raw);
  return Number.isFinite(n) ? n : defaultVal;
}

function safeAssign<T extends object>(base: T, raw: unknown): T {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const src = raw as Record<string, unknown>;
  const out = { ...base };
  for (const key of Object.keys(base) as Array<keyof T>) {
    const k = String(key);
    if (FORBIDDEN_KEYS.has(k)) continue;
    const val = src[k];
    if (val === undefined) continue;
    const baseVal = base[key];
    if (Array.isArray(baseVal)) {
      if (Array.isArray(val)) out[key] = val as T[keyof T];
    } else if (baseVal && typeof baseVal === 'object') {
      out[key] = safeAssign(baseVal as object, val) as T[keyof T];
    } else if (typeof val === typeof baseVal) {
      out[key] = val as T[keyof T];
    }
  }
  return out;
}

function sanitizeMidiBindings(raw: unknown): Partial<Record<MidiAction, MidiBinding>> {
  const out: Partial<Record<MidiAction, MidiBinding>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k) || !VALID_MIDI_ACTIONS.has(k as MidiAction)) continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const rec = v as Record<string, unknown>;
    const kind = rec.kind === 'cc' || rec.kind === 'note' ? rec.kind : null;
    if (!kind) continue;
    const num = Math.round(clampNum(rec.number, 0, 127, -1));
    if (num < 0) continue;
    const channel = Math.round(clampNum(rec.channel, 0, 16, 0));
    const mode = rec.mode === 'toggle' || rec.mode === 'hold' ? rec.mode : undefined;
    out[k as MidiAction] = mode ? { kind, number: num, channel, mode } : { kind, number: num, channel };
  }
  return out;
}

function sanitizeCustomEqPresets(raw: unknown): CustomEqPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomEqPreset[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const item of raw) {
    if (out.length >= 24) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 40) : '';
    if (!name || FORBIDDEN_KEYS.has(name) || seenNames.has(name.toLowerCase())) continue;
    if (!Array.isArray(rec.gains) || rec.gains.length !== 10) continue;
    const gains = rec.gains.map((g) => clampNum(g, -15, 15, 0));
    const rawId = typeof rec.id === 'string' ? rec.id.trim().slice(0, 64) : '';
    const id =
      rawId && !seenIds.has(rawId) && !FORBIDDEN_KEYS.has(rawId)
        ? rawId
        : `eq-${out.length + 1}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)}`;
    seenIds.add(id);
    seenNames.add(name.toLowerCase());
    out.push({ id, name, gains });
  }
  return out;
}

function sanitizeServer(raw: unknown): ServerProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const type = VALID_SERVER_TYPES.has(r.type as ServerType) ? (r.type as ServerType) : 'icecast';
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 128) : undefined;
  return createDefaultServer({
    id,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 120) : 'Server Radio',
    type,
    host: typeof r.host === 'string' ? r.host.trim().slice(0, 253) : '',
    port: Math.round(clampNum(r.port, 1, 65535, 8000)),
    password: typeof r.password === 'string' ? r.password.slice(0, 512) : '',
    username: typeof r.username === 'string' ? r.username.slice(0, 128) : 'source',
    mountpoint: typeof r.mountpoint === 'string' ? r.mountpoint.slice(0, 200) : '/live',
    shoutcastSid: Math.round(clampNum(r.shoutcastSid, 1, 999, 1)),
    icecastMethod: r.icecastMethod === 'ICE1' ? 'ICE1' : r.icecastMethod === 'SOURCE' ? 'SOURCE' : 'PUT',
    tls: Boolean(r.tls),
    whipUrl: typeof r.whipUrl === 'string' ? r.whipUrl.trim().slice(0, 1024) : '',
    whipToken: typeof r.whipToken === 'string' ? r.whipToken.trim().slice(0, 1024) : '',
    whipTurnUrl: typeof r.whipTurnUrl === 'string' ? r.whipTurnUrl.trim().slice(0, 512) : '',
    whipTurnUsername: typeof r.whipTurnUsername === 'string' ? r.whipTurnUsername.trim().slice(0, 256) : '',
    whipTurnCredential: typeof r.whipTurnCredential === 'string' ? r.whipTurnCredential.trim().slice(0, 512) : '',
    customStatsUrl: typeof r.customStatsUrl === 'string' ? r.customStatsUrl.trim().slice(0, 1024) : '',
    customStatsMount: typeof r.customStatsMount === 'string' ? r.customStatsMount.trim().slice(0, 200) : '',
  });
}

function sanitizeStreamInfo(raw: unknown): StreamInfoProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 128) : undefined;
  return createDefaultStreamInfo({
    id,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 120) : 'Radio ShawtLive',
    description: typeof r.description === 'string' ? r.description.slice(0, 500) : '',
    genre: typeof r.genre === 'string' ? r.genre.slice(0, 120) : 'Various',
    url: typeof r.url === 'string' ? r.url.slice(0, 512) : '',
    irc: typeof r.irc === 'string' ? r.irc.slice(0, 128) : '',
    icq: typeof r.icq === 'string' ? r.icq.slice(0, 128) : '',
    aim: typeof r.aim === 'string' ? r.aim.slice(0, 128) : '',
    isPublic: r.isPublic !== false,
  });
}

function sanitizeConfig(raw: unknown, defaults: ShawtConfig): ShawtConfig {
  const merged = safeAssign(defaults, raw);
  const rawObj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  merged.version = 1;

  // Preserve dynamic midi.bindings map stripped by safeAssign
  const rawMidi =
    rawObj.midi && typeof rawObj.midi === 'object' && !Array.isArray(rawObj.midi)
      ? (rawObj.midi as Record<string, unknown>)
      : {};
  merged.midi.bindings = sanitizeMidiBindings(rawMidi.bindings);
  merged.midi.channel = Math.round(clampNum(merged.midi.channel, 0, 16, 0));
  merged.midi.deviceId = String(merged.midi.deviceId ?? '').slice(0, 256);

  // Sanitize server & stream info arrays and deduplicate IDs
  const seenSrvIds = new Set<string>();
  const rawServers = Array.isArray(rawObj.servers) ? rawObj.servers : [];
  merged.servers = rawServers
    .map(sanitizeServer)
    .filter((s): s is ServerProfile => s !== null)
    .map((s) => {
      if (seenSrvIds.has(s.id)) {
        const fresh = createDefaultServer({ ...s, id: undefined });
        seenSrvIds.add(fresh.id);
        return fresh;
      }
      seenSrvIds.add(s.id);
      return s;
    });
  merged.activeServerId = merged.servers.some((s) => s.id === merged.activeServerId)
    ? merged.activeServerId
    : (merged.servers[0]?.id ?? '');

  const seenInfoIds = new Set<string>();
  const rawInfos = Array.isArray(rawObj.streamInfos) ? rawObj.streamInfos : [];
  merged.streamInfos = rawInfos
    .map(sanitizeStreamInfo)
    .filter((i): i is StreamInfoProfile => i !== null)
    .map((i) => {
      if (seenInfoIds.has(i.id)) {
        const fresh = createDefaultStreamInfo({ ...i, id: undefined });
        seenInfoIds.add(fresh.id);
        return fresh;
      }
      seenInfoIds.add(i.id);
      return i;
    });
  if (merged.streamInfos.length === 0) {
    merged.streamInfos = defaults.streamInfos;
  }
  merged.activeStreamInfoId = merged.streamInfos.some((i) => i.id === merged.activeStreamInfoId)
    ? merged.activeStreamInfoId
    : merged.streamInfos[0].id;

  // Misc
  merged.misc.screenScale = clampNum(merged.misc.screenScale, 0.85, 1.2, 1);
  merged.misc.vuStyle = merged.misc.vuStyle === 'gradient' ? 'gradient' : 'led';
  merged.misc.onboardingDismissed = Boolean(merged.misc.onboardingDismissed);
  merged.misc.shareRadioNameInTelemetry = merged.misc.shareRadioNameInTelemetry !== false;

  // Audio
  merged.audio.primaryDeviceId = String(merged.audio.primaryDeviceId ?? 'default').slice(0, 256) || 'default';
  merged.audio.primaryGainDb = clampNum(merged.audio.primaryGainDb, -60, 24, 0);
  merged.audio.secondaryMode = VALID_SECONDARY_MODES.has(merged.audio.secondaryMode)
    ? merged.audio.secondaryMode
    : 'none';
  merged.audio.secondaryDeviceId = String(merged.audio.secondaryDeviceId ?? '').slice(0, 256);
  merged.audio.secondaryGainDb = clampNum(merged.audio.secondaryGainDb, -60, 24, -3);
  merged.audio.crossfader = clampNum(merged.audio.crossfader, -1, 1, 0);
  merged.audio.toneFreqHz = merged.audio.toneFreqHz === 440 ? 440 : 1000;
  merged.audio.toneLevelDb = clampNum(merged.audio.toneLevelDb, -60, 0, -12);
  merged.audio.routing = VALID_ROUTINGS.has(merged.audio.routing) ? merged.audio.routing : 'stereo';
  merged.audio.sampleRate = (VALID_SAMPLE_RATES.has(merged.audio.sampleRate)
    ? merged.audio.sampleRate
    : defaults.audio.sampleRate) as ShawtConfig['audio']['sampleRate'];
  merged.audio.channels = merged.audio.channels === 1 ? 1 : 2;
  merged.audio.bufferSize = (VALID_BUFFER_SIZES.has(merged.audio.bufferSize)
    ? merged.audio.bufferSize
    : defaults.audio.bufferSize) as ShawtConfig['audio']['bufferSize'];
  merged.audio.monitorGainDb = clampNum(merged.audio.monitorGainDb, -60, 12, -6);
  merged.audio.monitorDeviceId = String(merged.audio.monitorDeviceId ?? 'default').slice(0, 256) || 'default';
  merged.audio.signalThresholdDb = clampNum(merged.audio.signalThresholdDb, -80, 0, -42);
  merged.audio.silenceThresholdDb = clampNum(merged.audio.silenceThresholdDb, -80, 0, -54);
  if (merged.audio.signalThresholdDb < merged.audio.silenceThresholdDb) {
    merged.audio.signalThresholdDb = merged.audio.silenceThresholdDb;
  }
  merged.audio.duckingEnabled = Boolean(merged.audio.duckingEnabled);
  merged.audio.duckingDepthDb = clampNum(merged.audio.duckingDepthDb, -30, -3, -12);
  merged.audio.duckingThresholdDb = clampNum(merged.audio.duckingThresholdDb, -55, -10, -32);
  merged.audio.duckingReleaseMs = Math.round(clampNum(merged.audio.duckingReleaseMs, 150, 2000, 600));
  merged.audio.pttEnabled = Boolean(merged.audio.pttEnabled);
  merged.audio.soundboardGainDb = clampNum(merged.audio.soundboardGainDb, -36, 12, -3);

  // Encoding
  merged.encoding.codec = VALID_CODECS.has(merged.encoding.codec) ? merged.encoding.codec : 'mp3';
  merged.encoding.engine = merged.encoding.engine === 'server-ffmpeg' ? 'server-ffmpeg' : 'client-mp3';
  merged.encoding.bitrate = Math.round(clampNum(merged.encoding.bitrate, 32, 320, 64));
  merged.encoding.bitrateMode =
    merged.encoding.bitrateMode === 'vbr' || merged.encoding.bitrateMode === 'abr'
      ? merged.encoding.bitrateMode
      : 'cbr';
  merged.encoding.mp3Quality = Math.round(clampNum(merged.encoding.mp3Quality, 0, 9, 3));
  merged.encoding.mp3StereoMode = (VALID_MP3_STEREO.has(merged.encoding.mp3StereoMode)
    ? merged.encoding.mp3StereoMode
    : 'joint') as ShawtConfig['encoding']['mp3StereoMode'];
  merged.encoding.vorbisQuality = clampNum(merged.encoding.vorbisQuality, -1, 10, 3);
  merged.encoding.vorbisMinBitrate = Math.round(clampNum(merged.encoding.vorbisMinBitrate, 0, 500, 0));
  merged.encoding.vorbisMaxBitrate = Math.round(clampNum(merged.encoding.vorbisMaxBitrate, 0, 500, 0));
  if (
    merged.encoding.vorbisMinBitrate > 0 &&
    merged.encoding.vorbisMaxBitrate > 0 &&
    merged.encoding.vorbisMaxBitrate < merged.encoding.vorbisMinBitrate
  ) {
    merged.encoding.vorbisMaxBitrate = merged.encoding.vorbisMinBitrate;
  }
  merged.encoding.opusApp = (VALID_OPUS_APP.has(merged.encoding.opusApp)
    ? merged.encoding.opusApp
    : 'audio') as ShawtConfig['encoding']['opusApp'];
  merged.encoding.opusBandwidth = (VALID_OPUS_BW.has(merged.encoding.opusBandwidth)
    ? merged.encoding.opusBandwidth
    : 'fullband') as ShawtConfig['encoding']['opusBandwidth'];
  merged.encoding.aacProfile = (VALID_AAC_PROFILE.has(merged.encoding.aacProfile)
    ? merged.encoding.aacProfile
    : 'auto') as ShawtConfig['encoding']['aacProfile'];
  merged.encoding.flacLevel = Math.round(clampNum(merged.encoding.flacLevel, 0, 8, 5));
  merged.encoding.whipBitrateKbps = Math.round(clampNum(merged.encoding.whipBitrateKbps, 16, 510, 128));

  // DSP
  merged.dsp.streamGainDb = clampNum(merged.dsp.streamGainDb, -30, 30, 0);
  merged.dsp.recordGainDb = clampNum(merged.dsp.recordGainDb, -30, 30, 0);
  merged.dsp.highPassFreqHz = merged.dsp.highPassFreqHz === 120 ? 120 : 80;
  merged.dsp.deHumEnabled = merged.dsp.deHumEnabled !== false;
  merged.dsp.gateThresholdDb = clampNum(merged.dsp.gateThresholdDb, -72, 0, defaults.dsp.gateThresholdDb);
  merged.dsp.eqPreset = String(merged.dsp.eqPreset ?? 'Flat').slice(0, 64) || 'Flat';
  if (!Array.isArray(merged.dsp.eqGains) || merged.dsp.eqGains.length !== 10) {
    merged.dsp.eqGains = [...defaults.dsp.eqGains];
  } else {
    merged.dsp.eqGains = merged.dsp.eqGains.map((g) => clampNum(g, -15, 15, 0));
  }
  const rawDsp =
    rawObj.dsp && typeof rawObj.dsp === 'object' && !Array.isArray(rawObj.dsp)
      ? (rawObj.dsp as Record<string, unknown>)
      : {};
  merged.dsp.customEqPresets = sanitizeCustomEqPresets(rawDsp.customEqPresets);
  merged.dsp.compThresholdDb = clampNum(merged.dsp.compThresholdDb, -40, 0, defaults.dsp.compThresholdDb);
  merged.dsp.compRatio = clampNum(merged.dsp.compRatio, 1, 20, defaults.dsp.compRatio);
  merged.dsp.compAttackMs = clampNum(merged.dsp.compAttackMs, 1, 500, defaults.dsp.compAttackMs);
  merged.dsp.compReleaseMs = clampNum(merged.dsp.compReleaseMs, 20, 1000, defaults.dsp.compReleaseMs);
  merged.dsp.compKneeDb = clampNum(merged.dsp.compKneeDb, 0, 40, defaults.dsp.compKneeDb);
  merged.dsp.compMakeupDb = clampNum(merged.dsp.compMakeupDb, 0, 24, defaults.dsp.compMakeupDb);
  merged.dsp.limiterCeilingDb = clampNum(merged.dsp.limiterCeilingDb, -6, 0, defaults.dsp.limiterCeilingDb);

  // Recording
  merged.recording.codec = VALID_REC_CODECS.has(merged.recording.codec) ? merged.recording.codec : 'wav';
  merged.recording.channels = merged.recording.channels === 1 ? 1 : 2;
  merged.recording.bitrate = Math.round(clampNum(merged.recording.bitrate, 32, 320, 192));
  merged.recording.filenameTemplate =
    String(merged.recording.filenameTemplate ?? defaults.recording.filenameTemplate).slice(0, 200) ||
    defaults.recording.filenameTemplate;
  merged.recording.splitMinutes = Math.max(0, Math.round(clampNum(merged.recording.splitMinutes, 0, 1440, 0)));
  merged.recording.startOnSignalSec = Math.round(clampNum(merged.recording.startOnSignalSec, 0, 3600, 0));
  merged.recording.stopOnSilenceSec = Math.round(clampNum(merged.recording.stopOnSilenceSec, 0, 3600, 0));

  // Stream & Song
  merged.stream.reconnectDelaySec = Math.round(clampNum(merged.stream.reconnectDelaySec, 1, 300, 5));
  merged.stream.maxReconnectAttempts = Math.round(clampNum(merged.stream.maxReconnectAttempts, 0, 1000, 0));
  merged.stream.connectOnSignalSec = Math.round(clampNum(merged.stream.connectOnSignalSec, 0, 3600, 0));
  merged.stream.disconnectOnSilenceSec = Math.round(clampNum(merged.stream.disconnectOnSilenceSec, 0, 3600, 0));
  merged.stream.songPrefix = String(merged.stream.songPrefix ?? '').slice(0, 120);
  merged.stream.songSuffix = String(merged.stream.songSuffix ?? '').slice(0, 120);
  merged.stream.songDelaySec = Math.round(clampNum(merged.stream.songDelaySec, 0, 3600, 0));
  merged.stream.songFileIntervalSec = Math.round(clampNum(merged.stream.songFileIntervalSec, 2, 3600, 5));
  merged.stream.songUrl = String(merged.stream.songUrl ?? '').trim().slice(0, 1024);
  merged.stream.songUrlJsonPath = String(merged.stream.songUrlJsonPath ?? '').trim().slice(0, 256);
  merged.stream.songUrlIntervalSec = Math.round(clampNum(merged.stream.songUrlIntervalSec, 2, 3600, 10));
  merged.stream.statsIntervalSec = Math.round(clampNum(merged.stream.statsIntervalSec, 2, 3600, 15));
  merged.stream.songHistory = Array.isArray(merged.stream.songHistory)
    ? merged.stream.songHistory
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.slice(0, 250))
        .slice(0, 12)
    : [];

  // Relay (BYOK Worker / Jalur 2)
  merged.relay.preferredPath = merged.relay.preferredPath === 'path2' ? 'path2' : 'path1';
  merged.relay.autoFailover = Boolean(merged.relay.autoFailover);
  merged.relay.path2Label =
    String(merged.relay.path2Label ?? defaults.relay.path2Label).trim().slice(0, 120) ||
    defaults.relay.path2Label;
  merged.relay.path2Url = String(merged.relay.path2Url ?? '').trim().slice(0, 1024);
  merged.relay.path2Token = String(merged.relay.path2Token ?? '').trim().slice(0, 512);

  // TLS
  merged.tls.customCaPem = typeof merged.tls.customCaPem === 'string' ? merged.tls.customCaPem.slice(0, 32_768) : '';

  return merged;
}

export function normalizeConfig(
  raw: unknown,
  options?: { applyRememberGain?: boolean },
): ShawtConfig {
  const defaults = createDefaultConfig();
  const merged = sanitizeConfig(raw, defaults);
  if (options?.applyRememberGain && !merged.dsp.rememberGain) {
    merged.dsp.streamGainDb = 0;
  }
  return merged;
}

export function loadLegacyConfigRaw(): unknown | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function clearLegacyConfig(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access restrictions
  }
}

export function saveLegacyConfigFallback(config: ShawtConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or access issues in fallback mode
  }
}

export function summarizeConfig(config: ShawtConfig): string {
  const parts: string[] = [
    `${config.servers.length} server`,
    `${config.streamInfos.length} info stream`,
    config.relay.path2Url.trim() ? 'Jalur 2 terisi' : 'Jalur 2 kosong',
  ];
  const midiCount = Object.keys(config.midi.bindings).length;
  if (midiCount > 0) parts.push(`${midiCount} MIDI`);
  return parts.join(' · ');
}

export function exportJsonConfig(config: ShawtConfig, includeSecrets = false): string {
  const clean = sanitizeConfig(config, createDefaultConfig());
  const copy: ShawtConfig = includeSecrets
    ? clean
    : {
        ...clean,
        servers: clean.servers.map((s) => ({
          ...s,
          password: '',
          whipToken: '',
          whipTurnCredential: '',
        })),
        relay: {
          ...clean.relay,
          path2Token: '',
        },
      };
  return JSON.stringify(copy, null, 2);
}

export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes < 1024 ** 4) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
}

export function formatDb(db: number): string {
  if (!Number.isFinite(db) || db <= -90) return '-∞ dB';
  const sign = db > 0.05 ? '+' : '';
  return `${sign}${db.toFixed(1)} dB`;
}

export function dbToLinear(db: number): number {
  if (db <= -90) return 0;
  return Math.pow(10, db / 20);
}

export function linearToDb(val: number): number {
  if (val <= 0.00001) return -96;
  return 20 * Math.log10(val);
}

export function recCodecExtension(codec: RecCodec): string {
  if (codec === 'mp3') return 'mp3';
  if (codec === 'webm-opus') return 'webm';
  return 'wav';
}

export function recCodecMime(codec: RecCodec): string {
  if (codec === 'mp3') return 'audio/mpeg';
  if (codec === 'webm-opus') return 'audio/webm;codecs=opus';
  return 'audio/wav';
}

export function formatRecordingFilename(template: string, index: number, codec: RecCodec, date = new Date()): string {
  const cleanedTpl = (template || 'rec_%Y%m%d-%H%M%S_%i')
    .replace(/[\\/:*?"<>|\0]+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  const safeTpl = cleanedTpl && cleanedTpl.replace(/_+/g, '') ? cleanedTpl : 'rec_%Y%m%d-%H%M%S_%i';
  const base = safeTpl
    .replace(/%Y/g, String(date.getFullYear()))
    .replace(/%m/g, String(date.getMonth() + 1).padStart(2, '0'))
    .replace(/%d/g, String(date.getDate()).padStart(2, '0'))
    .replace(/%H/g, String(date.getHours()).padStart(2, '0'))
    .replace(/%M/g, String(date.getMinutes()).padStart(2, '0'))
    .replace(/%S/g, String(date.getSeconds()).padStart(2, '0'))
    .replace(/%i/g, String(index))
    .replace(/^\.+|\.+$/g, '')
    .trim();
  const ext = recCodecExtension(codec);
  const finalBase = base && base.replace(/_+/g, '') ? base : `rec_${date.getTime()}_${index}`;
  if (finalBase.toLowerCase().endsWith(`.${ext}`)) return finalBase;
  return `${finalBase}.${ext}`;
}

export function serverTypeLabel(type: ServerType): string {
  switch (type) {
    case 'icecast':
      return 'Icecast';
    case 'shoutcast1':
      return 'SHOUTcast v1';
    case 'shoutcast2':
      return 'SHOUTcast v2';
    case 'radioco':
      return 'Radio.co';
    case 'whip':
      return 'WebRTC WHIP';
  }
}

export function exportButtRc(config: ShawtConfig, opts?: { includeSecrets?: boolean }): string {
  const includeSecrets = Boolean(opts?.includeSecrets);
  const cfg = sanitizeConfig(config, createDefaultConfig());
  const usedSections = new Set<string>(RESERVED_INI_SECTIONS);
  const srvSectionMap = new Map<string, string>();
  const infoSectionMap = new Map<string, string>();

  const srvEntries = cfg.servers.map((srv) => {
    const sec = allocUniqueSection(srv.name, usedSections, 'Server');
    srvSectionMap.set(srv.id, sec);
    return { srv, sec };
  });
  const infoEntries = cfg.streamInfos.map((info) => {
    const sec = allocUniqueSection(info.name, usedSections, 'Info');
    infoSectionMap.set(info.id, sec);
    return { info, sec };
  });

  const activeSrv = cfg.servers.find((s) => s.id === cfg.activeServerId) ?? cfg.servers[0];
  const activeInfo = cfg.streamInfos.find((i) => i.id === cfg.activeStreamInfoId) ?? cfg.streamInfos[0];
  const srvNames = srvEntries.map((e) => e.sec).join(';');
  const infoNames = infoEntries.map((e) => e.sec).join(';');

  const lines: string[] = [
    '# ShawtLive configuration file (BUTT 1.47.0 compatible + full ShawtLive state)',
    '',
    '[main]',
    `server = ${activeSrv ? (srvSectionMap.get(activeSrv.id) ?? '') : ''}`,
    `srv_ent = ${srvNames}`,
    `icy = ${activeInfo ? (infoSectionMap.get(activeInfo.id) ?? '') : ''}`,
    `icy_ent = ${infoNames}`,
    `num_of_srv = ${cfg.servers.length}`,
    `num_of_icy = ${cfg.streamInfos.length}`,
    `song_path = `,
    `song_update = ${cfg.stream.songUpdateFromFile ? 1 : 0}`,
    `song_delay = ${cfg.stream.songDelaySec}`,
    `song_prefix = ${iniLineVal(cfg.stream.songPrefix)}`,
    `song_suffix = ${iniLineVal(cfg.stream.songSuffix)}`,
    `gain = ${cfg.dsp.streamGainDb}`,
    `signal_threshold = ${cfg.audio.signalThresholdDb}`,
    `silence_threshold = ${cfg.audio.silenceThresholdDb}`,
    `connect_at_startup = ${cfg.stream.connectAtStartup ? 1 : 0}`,
    `force_reconnecting = ${cfg.stream.autoReconnect ? 1 : 0}`,
    `reconnect_delay = ${cfg.stream.reconnectDelaySec}`,
    `sig_detection = ${cfg.stream.connectOnSignalSec}`,
    `sil_detection = ${cfg.stream.disconnectOnSilenceSec}`,
    `remember_gain = ${cfg.dsp.rememberGain ? 1 : 0}`,
    `screen_scaling = ${Math.round(cfg.misc.screenScale * 100)}`,
    '',
    '[audio]',
    `samplerate = ${cfg.audio.sampleRate}`,
    `bitrate = ${cfg.encoding.bitrate}`,
    `channel = ${cfg.audio.channels}`,
    `codec = ${cfg.encoding.codec}`,
    `buffer_ms = ${Math.round((cfg.audio.bufferSize / cfg.audio.sampleRate) * 1000)}`,
    `resample_mode = 0`,
    `silence_level = ${cfg.audio.silenceThresholdDb}`,
    `signal_level = ${cfg.audio.signalThresholdDb}`,
    '',
    '[record]',
    `bitrate = ${cfg.recording.bitrate}`,
    `codec = ${cfg.recording.codec === 'webm-opus' ? 'opus' : cfg.recording.codec}`,
    `start_rec = ${cfg.recording.autoStartOnConnect ? 1 : 0}`,
    `stop_rec = ${cfg.recording.autoStopOnDisconnect ? 1 : 0}`,
    `rec_after_launch = 0`,
    `sync_to_hour = ${cfg.recording.syncToFullHour ? 1 : 0}`,
    `split_time = ${cfg.recording.splitMinutes}`,
    `filename = ${iniLineVal(cfg.recording.filenameTemplate)}`,
    `silence_threshold = ${cfg.recording.stopOnSilenceSec}`,
    `signal_threshold = ${cfg.recording.startOnSignalSec}`,
    '',
    '[dsp]',
    `equalizer = ${cfg.dsp.eqEnabled ? 1 : 0}`,
    `equalizer_rec = ${cfg.dsp.applyToRecord ? 1 : 0}`,
    `eq_preset = ${iniLineVal(cfg.dsp.eqPreset)}`,
    ...cfg.dsp.eqGains.map((g, i) => `eq_gain${i + 1} = ${g.toFixed(2)}`),
    `compressor = ${cfg.dsp.compressorEnabled ? 1 : 0}`,
    `compressor_rec = ${cfg.dsp.applyToRecord ? 1 : 0}`,
    `aggressive_mode = ${cfg.dsp.compAggressive ? 1 : 0}`,
    `threshold = ${cfg.dsp.compThresholdDb}`,
    `ratio = ${cfg.dsp.compRatio}`,
    `attack = ${(cfg.dsp.compAttackMs / 1000).toFixed(4)}`,
    `release = ${(cfg.dsp.compReleaseMs / 1000).toFixed(4)}`,
    `makeup_gain = ${cfg.dsp.compMakeupDb}`,
    `limiter = ${cfg.dsp.limiterEnabled ? 1 : 0}`,
    '',
    '[tls]',
    `cert_ignore = ${cfg.tls.ignoreCertErrors ? 1 : 0}`,
    '',
    '[gui]',
    `vu_mode = ${cfg.misc.vuStyle === 'gradient' ? 0 : 1}`,
    `vu_peak_hold = ${cfg.misc.vuPeakHold ? 1 : 0}`,
    '',
  ];

  for (const { srv, sec } of srvEntries) {
    const typeNum = srv.type === 'icecast' ? 1 : srv.type === 'radioco' ? 2 : srv.type === 'whip' ? 3 : 0;
    lines.push(`[${sec}]`);
    lines.push(`server_id = ${iniLineVal(srv.id)}`);
    if (iniLineVal(srv.name) !== sec) {
      lines.push(`display_name = ${iniLineVal(srv.name)}`);
    }
    lines.push(`address = ${iniLineVal(srv.host)}`);
    lines.push(`port = ${srv.port}`);
    lines.push(`password = ${includeSecrets ? iniLineVal(srv.password) : ''}`);
    lines.push(`type = ${typeNum}`);
    if (srv.type === 'shoutcast2') {
      lines.push(`shoutcast_version = 2`);
      lines.push(`shoutcast_sid = ${srv.shoutcastSid}`);
    }
    lines.push(`tls = ${srv.tls ? 1 : 0}`);
    lines.push(`mount = ${iniLineVal(srv.mountpoint)}`);
    lines.push(`usr = ${iniLineVal(srv.username)}`);
    lines.push(`protocol = ${srv.icecastMethod === 'ICE1' ? 2 : srv.icecastMethod === 'SOURCE' ? 0 : 1}`);
    lines.push(`custom_stats_url = ${iniLineVal(srv.customStatsUrl)}`);
    lines.push(`custom_stats_mount = ${iniLineVal(srv.customStatsMount)}`);
    if (srv.type === 'whip') {
      lines.push(`whip_url = ${iniLineVal(srv.whipUrl)}`);
      if (includeSecrets && srv.whipToken) lines.push(`whip_token = ${iniLineVal(srv.whipToken)}`);
      if (srv.whipTurnUrl) lines.push(`whip_turn_url = ${iniLineVal(srv.whipTurnUrl)}`);
      if (srv.whipTurnUsername) lines.push(`whip_turn_user = ${iniLineVal(srv.whipTurnUsername)}`);
      if (includeSecrets && srv.whipTurnCredential) lines.push(`whip_turn_cred = ${iniLineVal(srv.whipTurnCredential)}`);
    }
    lines.push('');
  }

  for (const { info, sec } of infoEntries) {
    lines.push(`[${sec}]`);
    lines.push(`info_id = ${iniLineVal(info.id)}`);
    if (iniLineVal(info.name) !== sec) {
      lines.push(`display_name = ${iniLineVal(info.name)}`);
    }
    lines.push(`pub = ${info.isPublic ? 1 : 0}`);
    lines.push(`description = ${iniLineVal(info.description)}`);
    lines.push(`genre = ${iniLineVal(info.genre)}`);
    lines.push(`url = ${iniLineVal(info.url)}`);
    lines.push(`irc = ${iniLineVal(info.irc)}`);
    lines.push(`icq = ${iniLineVal(info.icq)}`);
    lines.push(`aim = ${iniLineVal(info.aim)}`);
    lines.push('');
  }

  // Extended ShawtLive-only sections (safely ignored by BUTT desktop, lossless round-trip in ShawtLive)
  lines.push('[shawtlive_relay]');
  lines.push(`preferred_path = ${cfg.relay.preferredPath}`);
  lines.push(`auto_failover = ${cfg.relay.autoFailover ? 1 : 0}`);
  lines.push(`path2_label = ${iniLineVal(cfg.relay.path2Label)}`);
  lines.push(`path2_url = ${iniLineVal(cfg.relay.path2Url)}`);
  lines.push(`path2_token = ${includeSecrets ? iniLineVal(cfg.relay.path2Token) : ''}`);
  lines.push('');

  lines.push('[shawtlive_stream]');
  lines.push(`max_reconnect_attempts = ${cfg.stream.maxReconnectAttempts}`);
  lines.push(`song_prefix_json = ${JSON.stringify(cfg.stream.songPrefix)}`);
  lines.push(`song_suffix_json = ${JSON.stringify(cfg.stream.songSuffix)}`);
  lines.push(`song_update_from_file = ${cfg.stream.songUpdateFromFile ? 1 : 0}`);
  lines.push(`song_file_interval_sec = ${cfg.stream.songFileIntervalSec}`);
  lines.push(`song_file_first_line_only = ${cfg.stream.songFileFirstLineOnly ? 1 : 0}`);
  lines.push(`song_update_from_url = ${cfg.stream.songUpdateFromUrl ? 1 : 0}`);
  lines.push(`song_url = ${iniLineVal(cfg.stream.songUrl)}`);
  lines.push(`song_url_json_path = ${iniLineVal(cfg.stream.songUrlJsonPath)}`);
  lines.push(`song_url_interval_sec = ${cfg.stream.songUrlIntervalSec}`);
  lines.push(`song_update_from_deck = ${cfg.stream.songUpdateFromDeck ? 1 : 0}`);
  lines.push(`fetch_listener_stats = ${cfg.stream.fetchListenerStats ? 1 : 0}`);
  lines.push(`stats_interval_sec = ${cfg.stream.statsIntervalSec}`);
  lines.push(`song_history_json = ${JSON.stringify(cfg.stream.songHistory)}`);
  lines.push('');

  lines.push('[shawtlive_audio]');
  lines.push(`primary_device_id = ${iniLineVal(cfg.audio.primaryDeviceId)}`);
  lines.push(`primary_gain_db = ${cfg.audio.primaryGainDb}`);
  lines.push(`primary_muted = ${cfg.audio.primaryMuted ? 1 : 0}`);
  lines.push(`secondary_mode = ${cfg.audio.secondaryMode}`);
  lines.push(`secondary_device_id = ${iniLineVal(cfg.audio.secondaryDeviceId)}`);
  lines.push(`secondary_gain_db = ${cfg.audio.secondaryGainDb}`);
  lines.push(`secondary_muted = ${cfg.audio.secondaryMuted ? 1 : 0}`);
  lines.push(`crossfader = ${cfg.audio.crossfader}`);
  lines.push(`tone_freq_hz = ${cfg.audio.toneFreqHz}`);
  lines.push(`tone_level_db = ${cfg.audio.toneLevelDb}`);
  lines.push(`routing = ${cfg.audio.routing}`);
  lines.push(`buffer_size = ${cfg.audio.bufferSize}`);
  lines.push(`echo_cancellation = ${cfg.audio.echoCancellation ? 1 : 0}`);
  lines.push(`noise_suppression = ${cfg.audio.noiseSuppression ? 1 : 0}`);
  lines.push(`auto_gain_control = ${cfg.audio.autoGainControl ? 1 : 0}`);
  lines.push(`monitor_enabled = ${cfg.audio.monitorEnabled ? 1 : 0}`);
  lines.push(`monitor_gain_db = ${cfg.audio.monitorGainDb}`);
  lines.push(`monitor_device_id = ${iniLineVal(cfg.audio.monitorDeviceId)}`);
  lines.push(`ducking_enabled = ${cfg.audio.duckingEnabled ? 1 : 0}`);
  lines.push(`ducking_depth_db = ${cfg.audio.duckingDepthDb}`);
  lines.push(`ducking_threshold_db = ${cfg.audio.duckingThresholdDb}`);
  lines.push(`ducking_release_ms = ${cfg.audio.duckingReleaseMs}`);
  lines.push(`ptt_enabled = ${cfg.audio.pttEnabled ? 1 : 0}`);
  lines.push(`soundboard_gain_db = ${cfg.audio.soundboardGainDb}`);
  lines.push('');

  lines.push('[shawtlive_encoding]');
  lines.push(`engine = ${cfg.encoding.engine}`);
  lines.push(`bitrate_mode = ${cfg.encoding.bitrateMode}`);
  lines.push(`mp3_quality = ${cfg.encoding.mp3Quality}`);
  lines.push(`mp3_stereo_mode = ${cfg.encoding.mp3StereoMode}`);
  lines.push(`vorbis_quality = ${cfg.encoding.vorbisQuality}`);
  lines.push(`vorbis_min_bitrate = ${cfg.encoding.vorbisMinBitrate}`);
  lines.push(`vorbis_max_bitrate = ${cfg.encoding.vorbisMaxBitrate}`);
  lines.push(`opus_app = ${cfg.encoding.opusApp}`);
  lines.push(`opus_bandwidth = ${cfg.encoding.opusBandwidth}`);
  lines.push(`aac_profile = ${cfg.encoding.aacProfile}`);
  lines.push(`flac_level = ${cfg.encoding.flacLevel}`);
  lines.push(`whip_stereo = ${cfg.encoding.whipStereo ? 1 : 0}`);
  lines.push(`whip_dtx = ${cfg.encoding.whipDtx ? 1 : 0}`);
  lines.push(`whip_fec = ${cfg.encoding.whipFec ? 1 : 0}`);
  lines.push(`whip_bitrate_kbps = ${cfg.encoding.whipBitrateKbps}`);
  lines.push('');

  lines.push('[shawtlive_dsp]');
  lines.push(`apply_to_stream = ${cfg.dsp.applyToStream ? 1 : 0}`);
  lines.push(`apply_to_record = ${cfg.dsp.applyToRecord ? 1 : 0}`);
  lines.push(`record_gain_db = ${cfg.dsp.recordGainDb}`);
  lines.push(`high_pass_enabled = ${cfg.dsp.highPassEnabled ? 1 : 0}`);
  lines.push(`high_pass_freq_hz = ${cfg.dsp.highPassFreqHz}`);
  lines.push(`de_hum_enabled = ${cfg.dsp.deHumEnabled ? 1 : 0}`);
  lines.push(`gate_enabled = ${cfg.dsp.gateEnabled ? 1 : 0}`);
  lines.push(`gate_threshold_db = ${cfg.dsp.gateThresholdDb}`);
  lines.push(`comp_attack_ms = ${cfg.dsp.compAttackMs}`);
  lines.push(`comp_release_ms = ${cfg.dsp.compReleaseMs}`);
  lines.push(`comp_knee_db = ${cfg.dsp.compKneeDb}`);
  lines.push(`limiter_ceiling_db = ${cfg.dsp.limiterCeilingDb}`);
  lines.push(`custom_eq_presets_json = ${JSON.stringify(cfg.dsp.customEqPresets)}`);
  lines.push('');

  lines.push('[shawtlive_recording]');
  lines.push(`channels = ${cfg.recording.channels}`);
  lines.push(`ask_before_start = ${cfg.recording.askBeforeStart ? 1 : 0}`);
  lines.push(`start_on_signal_sec = ${cfg.recording.startOnSignalSec}`);
  lines.push(`stop_on_silence_sec = ${cfg.recording.stopOnSilenceSec}`);
  lines.push('');

  lines.push('[shawtlive_midi]');
  lines.push(`enabled = ${cfg.midi.enabled ? 1 : 0}`);
  lines.push(`device_id = ${iniLineVal(cfg.midi.deviceId)}`);
  lines.push(`channel = ${cfg.midi.channel}`);
  lines.push(`bindings_json = ${JSON.stringify(cfg.midi.bindings)}`);
  lines.push('');

  lines.push('[shawtlive_tls]');
  lines.push(`custom_ca_b64 = ${cfg.tls.customCaPem ? utf8ToBase64(cfg.tls.customCaPem) : ''}`);
  lines.push('');

  lines.push('[shawtlive_misc]');
  lines.push(`screen_scale = ${cfg.misc.screenScale}`);
  lines.push(`show_vu_meter = ${cfg.misc.showVuMeter ? 1 : 0}`);
  lines.push(`wake_lock_enabled = ${cfg.misc.wakeLockEnabled ? 1 : 0}`);
  lines.push(`confirm_before_stop = ${cfg.misc.confirmBeforeStop ? 1 : 0}`);
  lines.push(`onboarding_dismissed = ${cfg.misc.onboardingDismissed ? 1 : 0}`);
  lines.push(`share_radio_name_in_telemetry = ${cfg.misc.shareRadioNameInTelemetry ? 1 : 0}`);
  lines.push('');

  return lines.join('\n');
}

export function importButtRcOrJson(text: string): ShawtConfig {
  const trimmed = text.trim();
  const defaults = createDefaultConfig();

  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    return sanitizeConfig(parsed, defaults);
  }

  // Parse INI-style .buttrc using null-prototype maps to prevent prototype pollution
  const sections: Record<string, Record<string, string>> = Object.create(null);
  let current = '';
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      const candidate = line.slice(1, -1).trim();
      if (!candidate || FORBIDDEN_KEYS.has(candidate)) {
        current = '';
        continue;
      }
      current = candidate;
      if (!sections[current]) sections[current] = Object.create(null);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq > 0 && current) {
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      if (k && !FORBIDDEN_KEYS.has(k)) {
        sections[current][k] = v;
      }
    }
  }

  const main = sections.main ?? Object.create(null);
  const audio = sections.audio ?? Object.create(null);
  const rec = sections.record ?? Object.create(null);
  const dsp = sections.dsp ?? Object.create(null);
  const tls = sections.tls ?? Object.create(null);
  const gui = sections.gui ?? Object.create(null);

  const extRelay = sections.shawtlive_relay ?? Object.create(null);
  const extStream = sections.shawtlive_stream ?? Object.create(null);
  const extAudio = sections.shawtlive_audio ?? Object.create(null);
  const extEnc = sections.shawtlive_encoding ?? Object.create(null);
  const extDsp = sections.shawtlive_dsp ?? Object.create(null);
  const extRec = sections.shawtlive_recording ?? Object.create(null);
  const extMidi = sections.shawtlive_midi ?? Object.create(null);
  const extTls = sections.shawtlive_tls ?? Object.create(null);
  const extMisc = sections.shawtlive_misc ?? Object.create(null);

  const srvNames = (main.srv_ent ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s && !FORBIDDEN_KEYS.has(s));
  let activeServerId = '';
  const servers = srvNames.map((secName) => {
    const s = sections[secName] ?? Object.create(null);
    const t = Number(s.type ?? 1);
    const parsedSid = Math.round(clampNum(s.shoutcast_sid, 1, 999, 1));
    const isSc2 = t === 4 || (t === 0 && (s.shoutcast_version === '2' || parsedSid > 1));
    const type: ServerType = isSc2
      ? 'shoutcast2'
      : t === 0
        ? 'shoutcast1'
        : t === 2
          ? 'radioco'
          : t === 3
            ? 'whip'
            : 'icecast';
    const srv = createDefaultServer({
      id: s.server_id || undefined,
      name: s.display_name || secName,
      type,
      host: s.address ?? '',
      port: Math.round(clampNum(s.port, 1, 65535, 8000)),
      password: s.password ?? '',
      username: s.usr || 'source',
      mountpoint: s.mount || '/stream',
      shoutcastSid: parsedSid,
      tls: s.tls === '1',
      icecastMethod: s.protocol === '2' ? 'ICE1' : s.protocol === '0' ? 'SOURCE' : 'PUT',
      customStatsUrl: s.custom_stats_url ?? '',
      customStatsMount: s.custom_stats_mount ?? '',
      whipUrl: s.whip_url ?? '',
      whipToken: s.whip_token ?? '',
      whipTurnUrl: s.whip_turn_url ?? '',
      whipTurnUsername: s.whip_turn_user ?? '',
      whipTurnCredential: s.whip_turn_cred ?? '',
    });
    if (main.server && main.server === secName) activeServerId = srv.id;
    return srv;
  });
  if (!activeServerId && servers[0]) activeServerId = servers[0].id;

  const icyNames = (main.icy_ent ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s && !FORBIDDEN_KEYS.has(s));
  let activeStreamInfoId = '';
  const streamInfos = icyNames.map((secName) => {
    const i = sections[secName] ?? Object.create(null);
    const info = createDefaultStreamInfo({
      id: i.info_id || undefined,
      name: i.display_name || secName,
      isPublic: i.pub !== '0',
      description: i.description ?? '',
      genre: i.genre ?? 'Various',
      url: i.url ?? '',
      irc: i.irc ?? '',
      icq: i.icq ?? '',
      aim: i.aim ?? '',
    });
    if (main.icy && main.icy === secName) activeStreamInfoId = info.id;
    return info;
  });
  if (!activeStreamInfoId && streamInfos[0]) activeStreamInfoId = streamInfos[0].id;

  const eqGains = defaults.dsp.eqGains.map((def, idx) => {
    const parsed = Number(dsp[`eq_gain${idx + 1}`]);
    return Number.isFinite(parsed) ? Math.max(-15, Math.min(15, parsed)) : def;
  });

  const codecRaw = (audio.codec ?? 'mp3').toLowerCase();
  const codec: AudioCodec = VALID_CODECS.has(codecRaw as AudioCodec) ? (codecRaw as AudioCodec) : 'mp3';
  const recCodecRaw = (rec.codec ?? 'wav').toLowerCase();
  const recCodec: RecCodec = recCodecRaw === 'mp3' ? 'mp3' : recCodecRaw === 'opus' ? 'webm-opus' : 'wav';
  const scalePct = Number(main.screen_scaling);
  const exactScale = Number(extMisc.screen_scale);
  const screenScale = Number.isFinite(exactScale) && exactScale > 0
    ? exactScale
    : Number.isFinite(scalePct) && scalePct >= 75 && scalePct <= 130
      ? scalePct / 100
      : 1;

  let songHistory: string[] = defaults.stream.songHistory;
  if (extStream.song_history_json) {
    try {
      const parsed = JSON.parse(extStream.song_history_json);
      if (Array.isArray(parsed)) songHistory = parsed;
    } catch {
      // ignore malformed history
    }
  }

  let midiBindings: Partial<Record<MidiAction, MidiBinding>> = {};
  if (extMidi.bindings_json) {
    try {
      midiBindings = sanitizeMidiBindings(JSON.parse(extMidi.bindings_json));
    } catch {
      midiBindings = {};
    }
  }

  const customCaPem = extTls.custom_ca_b64 ? base64ToUtf8(extTls.custom_ca_b64) : '';

  let customEqPresets: CustomEqPreset[] = [];
  if (extDsp.custom_eq_presets_json) {
    try {
      customEqPresets = sanitizeCustomEqPresets(JSON.parse(extDsp.custom_eq_presets_json));
    } catch {
      customEqPresets = [];
    }
  }

  return sanitizeConfig(
    {
      ...defaults,
      servers,
      activeServerId,
      streamInfos: streamInfos.length ? streamInfos : defaults.streamInfos,
      activeStreamInfoId: activeStreamInfoId || defaults.activeStreamInfoId,
      audio: {
        ...defaults.audio,
        primaryDeviceId: extAudio.primary_device_id || defaults.audio.primaryDeviceId,
        primaryGainDb: parseNumIni(extAudio.primary_gain_db, undefined, defaults.audio.primaryGainDb),
        primaryMuted: parseBoolIni(extAudio.primary_muted, undefined, defaults.audio.primaryMuted),
        secondaryMode: (extAudio.secondary_mode || defaults.audio.secondaryMode) as SecondarySourceMode,
        secondaryDeviceId: extAudio.secondary_device_id ?? defaults.audio.secondaryDeviceId,
        secondaryGainDb: parseNumIni(extAudio.secondary_gain_db, undefined, defaults.audio.secondaryGainDb),
        secondaryMuted: parseBoolIni(extAudio.secondary_muted, undefined, defaults.audio.secondaryMuted),
        crossfader: parseNumIni(extAudio.crossfader, undefined, defaults.audio.crossfader),
        toneFreqHz: parseNumIni(extAudio.tone_freq_hz, undefined, defaults.audio.toneFreqHz) === 440 ? 440 : 1000,
        toneLevelDb: parseNumIni(extAudio.tone_level_db, undefined, defaults.audio.toneLevelDb),
        routing: (extAudio.routing || defaults.audio.routing) as ChannelRouting,
        sampleRate: parseNumIni(audio.samplerate, undefined, 44100) as ShawtConfig['audio']['sampleRate'],
        channels: parseNumIni(audio.channel, undefined, defaults.audio.channels) === 1 ? 1 : 2,
        bufferSize: (() => {
          const explicit = parseNumIni(extAudio.buffer_size, undefined, NaN);
          if (Number.isFinite(explicit)) return explicit as ShawtConfig['audio']['bufferSize'];
          const bufMs = parseNumIni(audio.buffer_ms, undefined, NaN);
          if (!Number.isFinite(bufMs) || bufMs <= 0) return defaults.audio.bufferSize;
          const sr = parseNumIni(audio.samplerate, undefined, 44100);
          const targetSamples = (bufMs / 1000) * sr;
          const choices = [256, 512, 1024, 2048, 4096] as const;
          let best: (typeof choices)[number] = choices[0];
          for (const c of choices) {
            if (Math.abs(c - targetSamples) < Math.abs(best - targetSamples)) best = c;
          }
          return best;
        })(),
        echoCancellation: parseBoolIni(extAudio.echo_cancellation, undefined, defaults.audio.echoCancellation),
        noiseSuppression: parseBoolIni(extAudio.noise_suppression, undefined, defaults.audio.noiseSuppression),
        autoGainControl: parseBoolIni(extAudio.auto_gain_control, undefined, defaults.audio.autoGainControl),
        monitorEnabled: parseBoolIni(extAudio.monitor_enabled, undefined, defaults.audio.monitorEnabled),
        monitorGainDb: parseNumIni(extAudio.monitor_gain_db, undefined, defaults.audio.monitorGainDb),
        monitorDeviceId: extAudio.monitor_device_id || defaults.audio.monitorDeviceId,
        signalThresholdDb: parseNumIni(main.signal_threshold, audio.signal_level, defaults.audio.signalThresholdDb),
        silenceThresholdDb: parseNumIni(main.silence_threshold, audio.silence_level, defaults.audio.silenceThresholdDb),
        duckingEnabled: parseBoolIni(extAudio.ducking_enabled, undefined, defaults.audio.duckingEnabled),
        duckingDepthDb: parseNumIni(extAudio.ducking_depth_db, undefined, defaults.audio.duckingDepthDb),
        duckingThresholdDb: parseNumIni(extAudio.ducking_threshold_db, undefined, defaults.audio.duckingThresholdDb),
        duckingReleaseMs: parseNumIni(extAudio.ducking_release_ms, undefined, defaults.audio.duckingReleaseMs),
        pttEnabled: parseBoolIni(extAudio.ptt_enabled, undefined, defaults.audio.pttEnabled),
        soundboardGainDb: parseNumIni(extAudio.soundboard_gain_db, undefined, defaults.audio.soundboardGainDb),
      },
      encoding: {
        ...defaults.encoding,
        engine: extEnc.engine === 'server-ffmpeg' ? 'server-ffmpeg' : defaults.encoding.engine,
        codec,
        bitrate: parseNumIni(audio.bitrate, undefined, defaults.encoding.bitrate),
        bitrateMode: (extEnc.bitrate_mode || defaults.encoding.bitrateMode) as ShawtConfig['encoding']['bitrateMode'],
        mp3Quality: parseNumIni(extEnc.mp3_quality, undefined, defaults.encoding.mp3Quality),
        mp3StereoMode: (extEnc.mp3_stereo_mode || defaults.encoding.mp3StereoMode) as ShawtConfig['encoding']['mp3StereoMode'],
        vorbisQuality: parseNumIni(extEnc.vorbis_quality, undefined, defaults.encoding.vorbisQuality),
        vorbisMinBitrate: parseNumIni(extEnc.vorbis_min_bitrate, undefined, defaults.encoding.vorbisMinBitrate),
        vorbisMaxBitrate: parseNumIni(extEnc.vorbis_max_bitrate, undefined, defaults.encoding.vorbisMaxBitrate),
        opusApp: (extEnc.opus_app || defaults.encoding.opusApp) as ShawtConfig['encoding']['opusApp'],
        opusBandwidth: (extEnc.opus_bandwidth || defaults.encoding.opusBandwidth) as ShawtConfig['encoding']['opusBandwidth'],
        aacProfile: (extEnc.aac_profile || defaults.encoding.aacProfile) as ShawtConfig['encoding']['aacProfile'],
        flacLevel: parseNumIni(extEnc.flac_level, undefined, defaults.encoding.flacLevel),
        whipStereo: parseBoolIni(extEnc.whip_stereo, undefined, defaults.encoding.whipStereo),
        whipDtx: parseBoolIni(extEnc.whip_dtx, undefined, defaults.encoding.whipDtx),
        whipFec: parseBoolIni(extEnc.whip_fec, undefined, defaults.encoding.whipFec),
        whipBitrateKbps: parseNumIni(extEnc.whip_bitrate_kbps, undefined, defaults.encoding.whipBitrateKbps),
      },
      dsp: {
        ...defaults.dsp,
        applyToStream: parseBoolIni(extDsp.apply_to_stream, undefined, defaults.dsp.applyToStream),
        applyToRecord: parseBoolIni(extDsp.apply_to_record, dsp.equalizer_rec, defaults.dsp.applyToRecord),
        streamGainDb: parseNumIni(main.gain, undefined, defaults.dsp.streamGainDb),
        recordGainDb: parseNumIni(extDsp.record_gain_db, undefined, defaults.dsp.recordGainDb),
        rememberGain: parseBoolIni(main.remember_gain, undefined, defaults.dsp.rememberGain),
        highPassEnabled: parseBoolIni(extDsp.high_pass_enabled, undefined, defaults.dsp.highPassEnabled),
        highPassFreqHz: parseNumIni(extDsp.high_pass_freq_hz, undefined, defaults.dsp.highPassFreqHz) === 120 ? 120 : 80,
        deHumEnabled: parseBoolIni(extDsp.de_hum_enabled, undefined, defaults.dsp.deHumEnabled),
        gateEnabled: parseBoolIni(extDsp.gate_enabled, undefined, defaults.dsp.gateEnabled),
        gateThresholdDb: parseNumIni(extDsp.gate_threshold_db, undefined, defaults.dsp.gateThresholdDb),
        eqEnabled: parseBoolIni(dsp.equalizer, undefined, defaults.dsp.eqEnabled),
        eqPreset: dsp.eq_preset || defaults.dsp.eqPreset,
        eqGains,
        customEqPresets,
        compressorEnabled: parseBoolIni(dsp.compressor, undefined, defaults.dsp.compressorEnabled),
        compAggressive: parseBoolIni(dsp.aggressive_mode, undefined, defaults.dsp.compAggressive),
        compThresholdDb: parseNumIni(dsp.threshold, undefined, defaults.dsp.compThresholdDb),
        compRatio: parseNumIni(dsp.ratio, undefined, defaults.dsp.compRatio),
        compAttackMs:
          extDsp.comp_attack_ms !== undefined
            ? parseNumIni(extDsp.comp_attack_ms, undefined, defaults.dsp.compAttackMs)
            : Number.isFinite(Number(dsp.attack))
              ? Math.round(Number(dsp.attack) * 1000)
              : defaults.dsp.compAttackMs,
        compReleaseMs:
          extDsp.comp_release_ms !== undefined
            ? parseNumIni(extDsp.comp_release_ms, undefined, defaults.dsp.compReleaseMs)
            : Number.isFinite(Number(dsp.release))
              ? Math.round(Number(dsp.release) * 1000)
              : defaults.dsp.compReleaseMs,
        compKneeDb: parseNumIni(extDsp.comp_knee_db, undefined, defaults.dsp.compKneeDb),
        compMakeupDb: parseNumIni(dsp.makeup_gain, undefined, defaults.dsp.compMakeupDb),
        limiterEnabled: parseBoolIni(dsp.limiter, undefined, defaults.dsp.limiterEnabled),
        limiterCeilingDb: parseNumIni(extDsp.limiter_ceiling_db, undefined, defaults.dsp.limiterCeilingDb),
      },
      recording: {
        ...defaults.recording,
        codec: recCodec,
        bitrate: parseNumIni(rec.bitrate, undefined, defaults.recording.bitrate),
        channels: parseNumIni(extRec.channels, undefined, defaults.recording.channels) === 1 ? 1 : 2,
        autoStartOnConnect: parseBoolIni(rec.start_rec, undefined, defaults.recording.autoStartOnConnect),
        autoStopOnDisconnect: parseBoolIni(rec.stop_rec, undefined, defaults.recording.autoStopOnDisconnect),
        askBeforeStart: parseBoolIni(extRec.ask_before_start, undefined, defaults.recording.askBeforeStart),
        syncToFullHour: parseBoolIni(rec.sync_to_hour, undefined, defaults.recording.syncToFullHour),
        splitMinutes: parseNumIni(rec.split_time, undefined, defaults.recording.splitMinutes),
        filenameTemplate: rec.filename || defaults.recording.filenameTemplate,
        startOnSignalSec: parseNumIni(extRec.start_on_signal_sec, rec.signal_threshold, defaults.recording.startOnSignalSec),
        stopOnSilenceSec: parseNumIni(extRec.stop_on_silence_sec, rec.silence_threshold, defaults.recording.stopOnSilenceSec),
      },
      stream: {
        ...defaults.stream,
        connectAtStartup: parseBoolIni(main.connect_at_startup, undefined, defaults.stream.connectAtStartup),
        autoReconnect: parseBoolIni(main.force_reconnecting, undefined, defaults.stream.autoReconnect),
        reconnectDelaySec: parseNumIni(main.reconnect_delay, undefined, defaults.stream.reconnectDelaySec),
        maxReconnectAttempts: parseNumIni(extStream.max_reconnect_attempts, undefined, defaults.stream.maxReconnectAttempts),
        connectOnSignalSec: parseNumIni(main.sig_detection, undefined, defaults.stream.connectOnSignalSec),
        disconnectOnSilenceSec: parseNumIni(main.sil_detection, undefined, defaults.stream.disconnectOnSilenceSec),
        songDelaySec: parseNumIni(main.song_delay, undefined, defaults.stream.songDelaySec),
        songPrefix: parseJsonStringField(extStream.song_prefix_json, main.song_prefix ?? ''),
        songSuffix: parseJsonStringField(extStream.song_suffix_json, main.song_suffix ?? ''),
        songUpdateFromFile: parseBoolIni(extStream.song_update_from_file, main.song_update, defaults.stream.songUpdateFromFile),
        songFileIntervalSec: parseNumIni(extStream.song_file_interval_sec, undefined, defaults.stream.songFileIntervalSec),
        songFileFirstLineOnly: parseBoolIni(extStream.song_file_first_line_only, undefined, defaults.stream.songFileFirstLineOnly),
        songUpdateFromUrl: parseBoolIni(extStream.song_update_from_url, undefined, defaults.stream.songUpdateFromUrl),
        songUrl: extStream.song_url ?? defaults.stream.songUrl,
        songUrlJsonPath: extStream.song_url_json_path ?? defaults.stream.songUrlJsonPath,
        songUrlIntervalSec: parseNumIni(extStream.song_url_interval_sec, undefined, defaults.stream.songUrlIntervalSec),
        songUpdateFromDeck: parseBoolIni(extStream.song_update_from_deck, undefined, defaults.stream.songUpdateFromDeck),
        fetchListenerStats: parseBoolIni(extStream.fetch_listener_stats, undefined, defaults.stream.fetchListenerStats),
        statsIntervalSec: parseNumIni(extStream.stats_interval_sec, undefined, defaults.stream.statsIntervalSec),
        songHistory,
      },
      relay: {
        ...defaults.relay,
        preferredPath: extRelay.preferred_path === 'path2' ? 'path2' : 'path1',
        autoFailover: parseBoolIni(extRelay.auto_failover, undefined, defaults.relay.autoFailover),
        path2Label: extRelay.path2_label || defaults.relay.path2Label,
        path2Url: extRelay.path2_url ?? defaults.relay.path2Url,
        path2Token: extRelay.path2_token ?? defaults.relay.path2Token,
      },
      midi: {
        ...defaults.midi,
        enabled: parseBoolIni(extMidi.enabled, undefined, defaults.midi.enabled),
        deviceId: extMidi.device_id ?? defaults.midi.deviceId,
        channel: parseNumIni(extMidi.channel, undefined, defaults.midi.channel),
        bindings: midiBindings,
      },
      tls: {
        ...defaults.tls,
        ignoreCertErrors: parseBoolIni(tls.cert_ignore, undefined, defaults.tls.ignoreCertErrors),
        customCaPem,
      },
      misc: {
        ...defaults.misc,
        screenScale,
        vuStyle: gui.vu_mode === '0' ? 'gradient' : 'led',
        vuPeakHold: parseBoolIni(gui.vu_peak_hold, undefined, defaults.misc.vuPeakHold),
        showVuMeter: parseBoolIni(extMisc.show_vu_meter, undefined, defaults.misc.showVuMeter),
        wakeLockEnabled: parseBoolIni(extMisc.wake_lock_enabled, undefined, defaults.misc.wakeLockEnabled),
        confirmBeforeStop: parseBoolIni(extMisc.confirm_before_stop, undefined, defaults.misc.confirmBeforeStop),
        onboardingDismissed: parseBoolIni(extMisc.onboarding_dismissed, undefined, defaults.misc.onboardingDismissed),
        shareRadioNameInTelemetry: parseBoolIni(
          extMisc.share_radio_name_in_telemetry,
          undefined,
          defaults.misc.shareRadioNameInTelemetry,
        ),
      },
    },
    defaults,
  );
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
