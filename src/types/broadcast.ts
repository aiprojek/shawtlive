export type ServerType = 'icecast' | 'shoutcast1' | 'shoutcast2' | 'radioco' | 'whip';
export type AudioCodec = 'mp3' | 'ogg' | 'opus' | 'aac' | 'flac';
export type RecCodec = 'wav' | 'mp3' | 'webm-opus';
export type EncodingEngine = 'client-mp3' | 'server-ffmpeg';
export type ChannelRouting = 'stereo' | 'mono' | 'left' | 'right' | 'swap';
export type SecondarySourceMode = 'none' | 'device' | 'display' | 'file' | 'tone';
export type RelayPathChoice = 'path1' | 'path2';
export type VuStyle = 'led' | 'gradient';

export interface ServerProfile {
  id: string;
  name: string;
  type: ServerType;
  host: string;
  port: number;
  password: string;
  username: string;
  mountpoint: string;
  shoutcastSid: number;
  icecastMethod: 'PUT' | 'SOURCE' | 'ICE1';
  tls: boolean;
  // WebRTC WHIP (RFC 9725)
  whipUrl: string;
  whipToken: string;
  whipTurnUrl?: string;
  whipTurnUsername?: string;
  whipTurnCredential?: string;
  // BUTT 1.45.0: custom listener statistics URL & mountpoint
  customStatsUrl: string;
  customStatsMount: string;
}

export interface StreamInfoProfile {
  id: string;
  name: string;
  description: string;
  genre: string;
  url: string;
  irc: string;
  icq: string;
  aim: string;
  isPublic: boolean;
}

export interface AudioSettings {
  primaryDeviceId: string;
  primaryGainDb: number;
  primaryMuted: boolean;
  secondaryMode: SecondarySourceMode;
  secondaryDeviceId: string;
  secondaryGainDb: number;
  secondaryMuted: boolean;
  crossfader: number; // -1 (primary only) .. 0 (center) .. +1 (secondary only)
  toneFreqHz: 440 | 1000;
  toneLevelDb: number;
  routing: ChannelRouting;
  sampleRate: 22050 | 24000 | 32000 | 44100 | 48000;
  channels: 1 | 2;
  bufferSize: 256 | 512 | 1024 | 2048 | 4096;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  monitorEnabled: boolean;
  monitorGainDb: number;
  monitorDeviceId: string;
  signalThresholdDb: number;
  silenceThresholdDb: number;
  duckingEnabled: boolean;
  duckingDepthDb: number;
  duckingThresholdDb: number;
  duckingReleaseMs: number;
  pttEnabled: boolean;
  soundboardGainDb: number;
}

export interface EncodingSettings {
  engine: EncodingEngine;
  codec: AudioCodec;
  bitrate: number;
  bitrateMode: 'cbr' | 'vbr' | 'abr';
  mp3Quality: number; // 0..9
  mp3StereoMode: 'auto' | 'stereo' | 'joint';
  vorbisQuality: number; // -1..10
  vorbisMinBitrate: number;
  vorbisMaxBitrate: number;
  opusApp: 'audio' | 'voip' | 'lowdelay';
  opusBandwidth: 'fullband' | 'superwideband' | 'wideband' | 'mediumband' | 'narrowband';
  aacProfile: 'auto' | 'aac_low' | 'aac_he' | 'aac_he_v2';
  flacLevel: number; // 0..8
  whipStereo: boolean;
  whipDtx: boolean;
  whipFec: boolean;
  whipBitrateKbps: number;
}

export interface CustomEqPreset {
  id: string;
  name: string;
  gains: number[]; // 10 bands, -15..+15 dB
}

export interface DspSettings {
  applyToStream: boolean;
  applyToRecord: boolean;
  streamGainDb: number;
  recordGainDb: number;
  rememberGain: boolean;
  highPassEnabled: boolean;
  highPassFreqHz: 80 | 120;
  deHumEnabled: boolean;
  gateEnabled: boolean;
  gateThresholdDb: number;
  eqEnabled: boolean;
  eqPreset: string;
  eqGains: number[]; // 10 bands, -15..+15 dB
  customEqPresets: CustomEqPreset[];
  compressorEnabled: boolean;
  compThresholdDb: number; // -40..0
  compRatio: number; // 1..20
  compAttackMs: number; // 1..500
  compReleaseMs: number; // 20..1000
  compKneeDb: number; // 0..40
  compMakeupDb: number; // 0..24
  compAggressive: boolean;
  limiterEnabled: boolean;
  limiterCeilingDb: number; // -6..0
}

export interface RecordingSettings {
  codec: RecCodec;
  bitrate: number;
  channels: 1 | 2;
  filenameTemplate: string;
  autoStartOnConnect: boolean;
  autoStopOnDisconnect: boolean;
  askBeforeStart: boolean;
  splitMinutes: number;
  syncToFullHour: boolean;
  startOnSignalSec: number;
  stopOnSilenceSec: number;
}

export interface StreamSettings {
  connectAtStartup: boolean;
  autoReconnect: boolean;
  reconnectDelaySec: number;
  maxReconnectAttempts: number; // 0 = unlimited
  connectOnSignalSec: number;
  disconnectOnSilenceSec: number;
  songPrefix: string;
  songSuffix: string;
  songDelaySec: number;
  songUpdateFromFile: boolean;
  songFileIntervalSec: number;
  songFileFirstLineOnly: boolean;
  songUpdateFromUrl: boolean;
  songUrl: string;
  songUrlJsonPath: string;
  songUrlIntervalSec: number;
  songUpdateFromDeck: boolean;
  fetchListenerStats: boolean;
  statsIntervalSec: number;
  songHistory: string[];
}

export interface RelaySettings {
  preferredPath: RelayPathChoice;
  autoFailover: boolean;
  path2Label: string;
  path2Url: string;
  path2Token: string;
}

export type MidiAction =
  | 'toggleBroadcast'
  | 'startBroadcast'
  | 'stopBroadcast'
  | 'toggleRecord'
  | 'startRecord'
  | 'stopRecord'
  | 'splitRecord'
  | 'toggleMute'
  | 'masterGain'
  | 'crossfader'
  | 'primaryGain'
  | 'secondaryGain';

export interface MidiBinding {
  kind: 'cc' | 'note';
  number: number; // 0..127
  channel: number; // 0 = any, 1..16
  mode?: 'toggle' | 'hold';
}

export interface MidiSettings {
  enabled: boolean;
  deviceId: string;
  channel: number; // 0 = all, 1..16
  bindings: Partial<Record<MidiAction, MidiBinding>>;
}

export interface TlsSettings {
  ignoreCertErrors: boolean;
  customCaPem: string;
}

export interface MiscSettings {
  screenScale: number; // 0.85..1.20 (BUTT 1.47.0)
  vuStyle: VuStyle;
  vuPeakHold: boolean;
  showVuMeter: boolean;
  wakeLockEnabled: boolean;
  confirmBeforeStop: boolean;
  onboardingDismissed: boolean;
  shareRadioNameInTelemetry: boolean;
}

export interface ShawtConfig {
  version: number;
  servers: ServerProfile[];
  activeServerId: string;
  streamInfos: StreamInfoProfile[];
  activeStreamInfoId: string;
  audio: AudioSettings;
  encoding: EncodingSettings;
  dsp: DspSettings;
  recording: RecordingSettings;
  stream: StreamSettings;
  relay: RelaySettings;
  midi: MidiSettings;
  tls: TlsSettings;
  misc: MiscSettings;
}

export interface RelayPolicy {
  locked: boolean;
  allowedBitrates: number[];
  codec: 'mp3';
  engine: 'client-mp3';
  bitrateMode: 'cbr';
  sampleRate: 44100;
  channels: 1;
  bufferSize: 4096;
  batchMs: number;
  pingIntervalMs: number;
  maxPendingBytes: number;
  maxFrameBytes: number;
  maxBytesPerSec: number;
  maxFramesPerSec: number;
}

export interface DevWorkerInfo {
  index: number;
  label: string;
  wsUrl: string;
  requiresAuth: boolean;
}

export interface RelayServerConfig {
  devWorkerConfigured: boolean;
  devWorkerWsUrl: string | null;
  devWorkerLabel: string;
  devWorkerRequiresAuth: boolean;
  devWorkers?: DevWorkerInfo[];
  builtinRelayDisabled?: boolean;
  builtinRelayAvailable?: boolean;
  path1Policy: RelayPolicy;
  builtInRelay: {
    active: number;
    max: number;
    hasFfmpeg: boolean;
    hasLibfdkAac?: boolean;
  };
}

export interface MeterSnapshot {
  peakL: number;
  peakR: number;
  rmsL: number;
  rmsR: number;
  holdL: number;
  holdR: number;
  clipL: boolean;
  clipR: boolean;
  gainReductionDb: number;
  signalSec: number;
  silenceSec: number;
  hasSignal: boolean;
}

export type ConnectionState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error';

export interface LogEntry {
  id: string;
  ts: number;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface SavedRecording {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  createdAt: number;
  codec: RecCodec;
}

export interface BroadcastSessionSongEvent {
  at: number;
  title: string;
}

export type BroadcastStopReason = 'manual' | 'timer' | 'silence' | 'network' | 'error';

export interface BroadcastSessionRecord {
  id: string;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  serverName: string;
  protocol: ServerType;
  bitrate: number;
  peakListeners: number | null;
  avgListeners: number | null;
  listenerSamples: number;
  songChanges: BroadcastSessionSongEvent[];
  reconnectCount: number;
  bytesSent: number;
  stopReason: BroadcastStopReason;
}

export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_BAND_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;

export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Suara Penyiar': [-6, -3, -1, 1.5, 0, 2, 4, 3.5, 1.5, -1],
  'Radio Hangat': [-4, 1, 2.5, 1.5, -1, 0.5, 2.5, 2, 0.5, -1.5],
  'Audio Punch': [3, 4, 2, 0, -1, 0, 2, 3.5, 3, 2],
  'Bass Boost': [5.5, 4.5, 3, 1, 0, 0, 0.5, 1, 0.5, 0],
  'Vokal Jernih': [-8, -5, -2, -1, 0.5, 3, 5, 4, 2, 0],
};

export const BITRATE_OPTIONS = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] as const;
export const PATH1_SAFE_BITRATES = [32, 40, 48, 56, 64] as const;
export const SAMPLE_RATE_OPTIONS = [22050, 24000, 32000, 44100, 48000] as const;
export const BUFFER_SIZE_OPTIONS = [256, 512, 1024, 2048, 4096] as const;
export const SCREEN_SCALE_OPTIONS = [0.85, 0.92, 1, 1.08, 1.15] as const;

export const DEFAULT_PATH1_POLICY: RelayPolicy = {
  locked: true,
  allowedBitrates: [...PATH1_SAFE_BITRATES],
  codec: 'mp3',
  engine: 'client-mp3',
  bitrateMode: 'cbr',
  sampleRate: 44100,
  channels: 1,
  bufferSize: 4096,
  batchMs: 250,
  pingIntervalMs: 15_000,
  maxPendingBytes: 65_536,
  maxFrameBytes: 32_768,
  maxBytesPerSec: 14_336,
  maxFramesPerSec: 20,
};

export interface EffectiveStreamParams {
  locked: boolean;
  engine: EncodingEngine;
  codec: AudioCodec;
  bitrate: number;
  bitrateMode: 'cbr' | 'vbr' | 'abr';
  sampleRate: AudioSettings['sampleRate'];
  channels: 1 | 2;
  bufferSize: AudioSettings['bufferSize'];
  batchMs: number;
  pingIntervalMs: number;
  maxPendingBytes: number;
  allowedBitrates: readonly number[];
}

export function clampPath1Bitrate(bitrate: number, allowed: readonly number[] = PATH1_SAFE_BITRATES): number {
  if (allowed.includes(bitrate)) return bitrate;
  const min = allowed[0] ?? 32;
  const max = allowed[allowed.length - 1] ?? 64;
  return bitrate < min ? min : max;
}

export function resolveEffectiveStreamParams(args: {
  pathChoice: RelayPathChoice;
  isWhip: boolean;
  audio: AudioSettings;
  encoding: EncodingSettings;
  policy: RelayPolicy;
  isCloudflareWorker: boolean;
  hasFfmpeg: boolean;
}): EffectiveStreamParams {
  const { pathChoice, isWhip, audio, encoding, policy, isCloudflareWorker, hasFfmpeg } = args;
  if (!isWhip && pathChoice === 'path1' && policy.locked) {
    const allowed = policy.allowedBitrates?.length ? policy.allowedBitrates : [...PATH1_SAFE_BITRATES];
    return {
      locked: true,
      engine: 'client-mp3',
      codec: 'mp3',
      bitrate: clampPath1Bitrate(encoding.bitrate, allowed),
      bitrateMode: 'cbr',
      sampleRate: 44100,
      channels: 1,
      bufferSize: 4096,
      batchMs: policy.batchMs || 250,
      pingIntervalMs: policy.pingIntervalMs || 15_000,
      maxPendingBytes: policy.maxPendingBytes || 65_536,
      allowedBitrates: allowed,
    };
  }
  const engine: EncodingEngine = isCloudflareWorker || !hasFfmpeg ? 'client-mp3' : encoding.engine;
  const codec: AudioCodec = engine === 'client-mp3' ? 'mp3' : encoding.codec;
  return {
    locked: false,
    engine,
    codec,
    bitrate: encoding.bitrate,
    bitrateMode: encoding.bitrateMode,
    sampleRate: audio.sampleRate,
    channels: audio.channels,
    bufferSize: audio.bufferSize,
    batchMs: 80,
    pingIntervalMs: 5_000,
    maxPendingBytes: 131_072,
    allowedBitrates: BITRATE_OPTIONS,
  };
}

export function createDefaultServer(partial?: Partial<ServerProfile>): ServerProfile {
  const generatedId = crypto.randomUUID
    ? crypto.randomUUID()
    : `srv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const validId = typeof partial?.id === 'string' && partial.id.trim() ? partial.id.trim() : generatedId;
  return {
    name: 'Server Radio Baru',
    type: 'icecast',
    host: '',
    port: 8000,
    password: '',
    username: 'source',
    mountpoint: '/live',
    shoutcastSid: 1,
    icecastMethod: 'PUT',
    tls: false,
    whipUrl: '',
    whipToken: '',
    whipTurnUrl: '',
    whipTurnUsername: '',
    whipTurnCredential: '',
    customStatsUrl: '',
    customStatsMount: '',
    ...partial,
    id: validId,
  };
}

export function createDefaultStreamInfo(partial?: Partial<StreamInfoProfile>): StreamInfoProfile {
  const generatedId = crypto.randomUUID
    ? crypto.randomUUID()
    : `info-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const validId = typeof partial?.id === 'string' && partial.id.trim() ? partial.id.trim() : generatedId;
  return {
    name: 'Radio ShawtLive',
    description: 'Siaran langsung melalui ShawtLive',
    genre: 'Various',
    url: '',
    irc: '',
    icq: '',
    aim: '',
    isPublic: true,
    ...partial,
    id: validId,
  };
}

export function createDefaultConfig(): ShawtConfig {
  const defaultInfo = createDefaultStreamInfo({ id: 'default-info' });
  return {
    version: 1,
    servers: [],
    activeServerId: '',
    streamInfos: [defaultInfo],
    activeStreamInfoId: defaultInfo.id,
    audio: {
      primaryDeviceId: 'default',
      primaryGainDb: 0,
      primaryMuted: false,
      secondaryMode: 'none',
      secondaryDeviceId: '',
      secondaryGainDb: -3,
      secondaryMuted: false,
      crossfader: 0,
      toneFreqHz: 1000,
      toneLevelDb: -12,
      routing: 'stereo',
      sampleRate: 44100,
      channels: 1,
      bufferSize: 4096,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      monitorEnabled: false,
      monitorGainDb: -6,
      monitorDeviceId: 'default',
      signalThresholdDb: -42,
      silenceThresholdDb: -54,
      duckingEnabled: false,
      duckingDepthDb: -12,
      duckingThresholdDb: -32,
      duckingReleaseMs: 600,
      pttEnabled: false,
      soundboardGainDb: -3,
    },
    encoding: {
      engine: 'client-mp3',
      codec: 'mp3',
      bitrate: 64,
      bitrateMode: 'cbr',
      mp3Quality: 3,
      mp3StereoMode: 'joint',
      vorbisQuality: 3,
      vorbisMinBitrate: 0,
      vorbisMaxBitrate: 0,
      opusApp: 'audio',
      opusBandwidth: 'fullband',
      aacProfile: 'auto',
      flacLevel: 5,
      whipStereo: true,
      whipDtx: false,
      whipFec: true,
      whipBitrateKbps: 128,
    },
    dsp: {
      applyToStream: true,
      applyToRecord: true,
      streamGainDb: 0,
      recordGainDb: 0,
      rememberGain: true,
      highPassEnabled: false,
      highPassFreqHz: 80,
      deHumEnabled: true,
      gateEnabled: false,
      gateThresholdDb: -48,
      eqEnabled: false,
      eqPreset: 'Flat',
      eqGains: [...EQ_PRESETS.Flat],
      customEqPresets: [],
      compressorEnabled: false,
      compThresholdDb: -18,
      compRatio: 4,
      compAttackMs: 12,
      compReleaseMs: 180,
      compKneeDb: 12,
      compMakeupDb: 3,
      compAggressive: false,
      limiterEnabled: true,
      limiterCeilingDb: -1,
    },
    recording: {
      codec: 'wav',
      bitrate: 192,
      channels: 2,
      filenameTemplate: 'rec_%Y%m%d-%H%M%S_%i',
      autoStartOnConnect: false,
      autoStopOnDisconnect: false,
      askBeforeStart: false,
      splitMinutes: 0,
      syncToFullHour: false,
      startOnSignalSec: 0,
      stopOnSilenceSec: 0,
    },
    stream: {
      connectAtStartup: false,
      autoReconnect: true,
      reconnectDelaySec: 5,
      maxReconnectAttempts: 0,
      connectOnSignalSec: 0,
      disconnectOnSilenceSec: 0,
      songPrefix: '',
      songSuffix: '',
      songDelaySec: 0,
      songUpdateFromFile: false,
      songFileIntervalSec: 5,
      songFileFirstLineOnly: true,
      songUpdateFromUrl: false,
      songUrl: '',
      songUrlJsonPath: '',
      songUrlIntervalSec: 10,
      songUpdateFromDeck: true,
      fetchListenerStats: true,
      statsIntervalSec: 15,
      songHistory: [],
    },
    relay: {
      preferredPath: 'path1',
      autoFailover: true,
      path2Label: 'Worker Backup Saya',
      path2Url: '',
      path2Token: '',
    },
    midi: {
      enabled: false,
      deviceId: '',
      channel: 0,
      bindings: {},
    },
    tls: {
      ignoreCertErrors: false,
      customCaPem: '',
    },
    misc: {
      screenScale: 1,
      vuStyle: 'led',
      vuPeakHold: true,
      showVuMeter: true,
      wakeLockEnabled: true,
      confirmBeforeStop: false,
      onboardingDismissed: false,
      shareRadioNameInTelemetry: true,
    },
  };
}
