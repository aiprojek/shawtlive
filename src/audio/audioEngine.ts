import {
  DEFAULT_PATH1_POLICY,
  EQ_BANDS,
  resolveEffectiveStreamParams,
} from '../types/broadcast';
import type {
  AudioSettings,
  DevWorkerInfo,
  DspSettings,
  EffectiveStreamParams,
  EncodingSettings,
  MeterSnapshot,
  RecCodec,
  RelayPathChoice,
  RelayServerConfig,
  RelaySettings,
  ServerProfile,
  ShawtConfig,
  StreamInfoProfile,
  TlsSettings,
} from '../types/broadcast';
import { dbToLinear, linearToDb } from '../utils/config';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildWavBlob } from './wavEncoder';
import { WhipPublisher } from './whipClient';

export interface EngineCallbacks {
  onMeter: (snapshot: MeterSnapshot) => void;
  onLog: (level: 'info' | 'success' | 'warn' | 'error', message: string) => void;
  onStreamState: (state: {
    status: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error';
    activePath?: RelayPathChoice | 'whip' | null;
    activePathLabel?: string;
    bytesSent?: number;
    latencyMs?: number | null;
    error?: string | null;
    healthWarning?: string | null;
    slotInfo?: { active: number; max: number } | null;
  }) => void;
  onRecordProgress: (bytes: number) => void;
  onRecordDraftStart?: (draft: {
    id: string;
    codec: RecCodec;
    channels: 1 | 2;
    sampleRate: number;
    startedAt: number;
  }) => Promise<void> | void;
  onRecordDraftChunk?: (
    draftId: string,
    index: number,
    blob: Blob,
    totalBytes: number,
  ) => Promise<void> | void;
  onRecordFinalized: (
    blob: Blob | null,
    codec: RecCodec,
    durationSec: number,
    draftId?: string,
    meta?: { sampleRate: number; channels: 1 | 2 },
  ) => void;
  onDeckTrackLoaded?: (name: string) => void;
  onDeckTrackName?: (name: string) => void;
  onDeckTrackEnded?: () => void;
  onDisplayCaptureEnded?: () => void;
  onRecordError?: (message: string) => void;
}

interface RecSession {
  id: string;
  codec: RecCodec;
  channels: 1 | 2;
  sampleRate: number;
  startedAt: number;
  bytes: number;
  chunks: Array<Uint8Array<ArrayBuffer> | Blob>;
  pendingRaw: Uint8Array<ArrayBuffer>[];
  pendingRawBytes: number;
  lastFlushTs: number;
  chunkIndex: number;
  persistedAny: boolean;
  draftFailed: boolean;
  flushChain: Promise<void>;
  worker: Worker | null;
  mediaRecorder: MediaRecorder | null;
  mediaChunks: Blob[];
  warnedRam: boolean;
  finalized: boolean;
}

export interface StreamStartArgs {
  server: ServerProfile;
  streamInfo: StreamInfoProfile;
  audio: AudioSettings;
  encoding: EncodingSettings;
  relay: RelaySettings;
  relayServerConfig: RelayServerConfig;
  tls: TlsSettings;
}

export function isWebmRecordingSupported(): boolean {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return false;
  }
  return (
    MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ||
    MediaRecorder.isTypeSupported('audio/webm')
  );
}

function normalizeWsUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let base = trimmed.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  if (!/^wss?:\/\//i.test(base)) base = `wss://${base}`;
  return base.endsWith('/ws') ? base : `${base}/ws`;
}

function isRelayFailoverError(code?: string): boolean {
  return (
    code === 'CAPACITY_FULL' ||
    code === 'RELAY_UNREACHABLE' ||
    code === 'CLOSED' ||
    code === 'IP_LIMIT' ||
    code === 'TIMEOUT'
  );
}

export class ShawtAudioEngine {
  private ctx: AudioContext | null = null;
  private initialized = false;
  private workletLoaded = false;
  private ctxSampleRateRetried = false;

  // Input nodes
  private primaryStream: MediaStream | null = null;
  private primarySource: MediaStreamAudioSourceNode | null = null;
  private micAttachGen = 0;
  private primaryGain: GainNode | null = null;
  private primaryPttGain: GainNode | null = null;
  private primaryCrossGain: GainNode | null = null;
  private primaryAnalyser: AnalyserNode | null = null;
  private primaryAnalyserBuf = new Float32Array(256);

  private secondaryStream: MediaStream | null = null;
  private secondaryStreamKind: 'device' | 'display' | null = null;
  private secondaryDeviceId = '';
  private secondarySource: MediaStreamAudioSourceNode | null = null;
  private secondaryGain: GainNode | null = null;
  private secondaryCrossGain: GainNode | null = null;
  private secondaryDuckGain: GainNode | null = null;
  private soundboardGain: GainNode | null = null;
  private activePadSources = new Map<string, AudioBufferSourceNode>();
  private padPlayGen = new Map<string, number>();
  private decodedPadCache = new Map<string, { size: number; updatedAt: number; buffer: AudioBuffer }>();
  private secondaryOsc: OscillatorNode | null = null;
  private deckAudioEl: HTMLAudioElement | null = null;
  private deckSource: MediaElementAudioSourceNode | null = null;
  private deckObjectUrl: string | null = null;
  private deckTrackName = '';
  private lastEmittedDeckTrack = '';

  private mixBus: GainNode | null = null;
  private gateWorklet: AudioWorkletNode | null = null;
  private hpFilter: BiquadFilterNode | null = null;
  private hpFilter2: BiquadFilterNode | null = null;
  private deHumNotches: BiquadFilterNode[] = [];
  private deHissShelf: BiquadFilterNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  private compMakeup: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;

  // Dual routing (DSP vs dry) for stream & record
  private streamDspGain: GainNode | null = null;
  private streamDryGain: GainNode | null = null;
  private streamOutGain: GainNode | null = null;
  private masterMuteGain: GainNode | null = null;

  private recordDspGain: GainNode | null = null;
  private recordDryGain: GainNode | null = null;
  private recordOutGain: GainNode | null = null;

  private monitorGain: GainNode | null = null;
  private monitorDest: MediaStreamAudioDestinationNode | null = null;
  private monitorAudioEl: HTMLAudioElement | null = null;
  private activeMonitorSinkId = 'default';

  private streamWorklet: AudioWorkletNode | null = null;
  private recordWorklet: AudioWorkletNode | null = null;
  private whipDest: MediaStreamAudioDestinationNode | null = null;
  private recMediaDest: MediaStreamAudioDestinationNode | null = null;
  private silentSink: GainNode | null = null;
  private keepaliveDest: MediaStreamAudioDestinationNode | null = null;
  private keepaliveGain: GainNode | null = null;
  private keepaliveOsc: OscillatorNode | null = null;
  private keepaliveAudioEl: HTMLAudioElement | null = null;

  // Streaming state
  private ws: WebSocket | null = null;
  private streamWorker: Worker | null = null;
  private whip: WhipPublisher | null = null;
  private pingTimer: number | null = null;
  private initialPingTimer: number | null = null;
  private earlyVerifyPingTimer: number | null = null;
  private batchTimer: number | null = null;
  private bytesWatchdogTimer: number | null = null;
  private whipStatsTimer: number | null = null;
  private pendingStreamChunks: Uint8Array<ArrayBuffer>[] = [];
  private pendingStreamBytes = 0;
  private configuredBufferSize: AudioSettings['bufferSize'] = 4096;
  private activeBufferSizeOverride: AudioSettings['bufferSize'] | null = null;
  private lastBytesEmitTs = 0;
  private lastStreamFlushTs = 0;
  private lastPingSentTs = 0;
  private bytesSent = 0;
  private isStreaming = false;
  private broadcastAttemptId = 0;
  private activeStreamEngine: 'client-mp3' | 'server-ffmpeg' = 'client-mp3';
  private masterMuted = false;
  private currentStreamGainDb = 0;
  private currentAudioMode: AudioSettings['secondaryMode'] = 'none';
  private currentPrimaryMuted = false;
  private currentSecondaryMuted = false;
  private currentCrossfader = 0;
  private streamConnectedTs = 0;
  private streamSilentSince = 0;
  private streamSilenceWarned = false;
  private streamBytesWarned = false;
  private streamUpstreamWarned = false;
  private streamUpstreamConfirmed = false;
  private lastReportedWorkerDrops = 0;
  private silenceHealthWarning: string | null = null;
  private transportHealthWarning: string | null = null;
  private lastHealthWarning: string | null = null;
  private activeRelayHost = '';
  private activeIsCloudflareWorker = false;
  private workerStatsUnsupported = false;
  private droppedBatchCount = 0;
  private lastDropWarnTs = 0;
  private metadataSeq = 0;
  private pendingMetadataResolvers = new Map<
    string,
    { timer: number; resolve: (res: { ok: boolean; status?: number; error?: string }) => void }
  >();
  private pendingStatsResolvers = new Map<
    string,
    { timer: number; resolve: (res: { ok: boolean; unsupported?: boolean; listeners: number | null }) => void }
  >();

  // Talkover / Auto-Ducking / PTT / Soundboard
  private duckingEnabled = false;
  private duckingDepthDb = -12;
  private duckingThresholdDb = -32;
  private duckingReleaseMs = 600;
  private manualTalkover = false;
  private duckHoldUntilTs = 0;
  private pttEnabled = false;
  private pttPressed = false;
  private soundboardGainDb = -3;

  // Recording state
  private isRecording = false;
  private activeRecSession: RecSession | null = null;
  private drainingRecWorker: Worker | null = null;
  private recordFlushResolvers: Array<() => void> = [];
  private pendingRecFinalizations: Set<Promise<void>> = new Set();

  // Metering & silence/signal tracking
  private holdL = -96;
  private holdR = -96;
  private holdTsL = 0;
  private holdTsR = 0;
  private signalThresholdDb = -42;
  private silenceThresholdDb = -54;
  private signalSec = 0;
  private silenceSec = 0;
  private lastMeterTs = 0;

  private callbacks: EngineCallbacks;

  constructor(callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
  }

  getDeckAudioElement(): HTMLAudioElement | null {
    return this.deckAudioEl;
  }

  getActiveRecordDraftId(): string | null {
    return this.activeRecSession?.id ?? null;
  }

  getSampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  isArmed(): boolean {
    return this.initialized && this.ctx !== null && this.ctx.state !== 'closed';
  }

  async resumeIfSuspended(): Promise<void> {
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
  }

  private startBackgroundKeepalive(): void {
    if (!this.ctx || this.ctx.state === 'closed') return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (this.keepaliveDest && this.keepaliveGain && !this.keepaliveOsc) {
      try {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 440;
        osc.connect(this.keepaliveGain);
        osc.start();
        this.keepaliveOsc = osc;
      } catch {
        // ignore
      }
    }
    if (this.keepaliveAudioEl && this.keepaliveAudioEl.paused) {
      this.keepaliveAudioEl.play().catch(() => {});
    }
  }

  private stopBackgroundKeepaliveIfIdle(): void {
    if (this.isStreaming || this.isRecording) return;
    if (this.keepaliveAudioEl && !this.keepaliveAudioEl.paused) {
      try {
        this.keepaliveAudioEl.pause();
      } catch {
        // ignore
      }
    }
    if (this.keepaliveOsc) {
      try {
        this.keepaliveOsc.stop();
        this.keepaliveOsc.disconnect();
      } catch {
        // ignore
      }
      this.keepaliveOsc = null;
    }
  }

  ensureBackgroundKeepalive(): void {
    if (this.isStreaming || this.isRecording) {
      this.startBackgroundKeepalive();
    }
  }

  private isSampleRateMismatchError(err: unknown): boolean {
    if (err && typeof err === 'object' && 'detectedMicSampleRate' in err) {
      return true;
    }
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /different sample[- ]rate|beda sample[- ]rate/i.test(msg);
  }

  private async resetContextForSampleRate(targetRate: number, config: ShawtConfig): Promise<void> {
    if (this.primarySource) {
      try { this.primarySource.disconnect(); } catch {}
      this.primarySource = null;
    }
    if (this.primaryStream) {
      this.primaryStream.getTracks().forEach((t) => t.stop());
      this.primaryStream = null;
    }
    if (this.secondarySource) {
      try { this.secondarySource.disconnect(); } catch {}
      this.secondarySource = null;
    }
    if (this.secondaryStream) {
      this.secondaryStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      this.secondaryStream = null;
    }
    if (this.secondaryOsc) {
      try { this.secondaryOsc.stop(); this.secondaryOsc.disconnect(); } catch {}
      this.secondaryOsc = null;
    }
    if (this.monitorAudioEl) {
      this.monitorAudioEl.srcObject = null;
    }
    if (this.keepaliveAudioEl) {
      this.keepaliveAudioEl.srcObject = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.onstatechange = null;
      await this.ctx.close().catch(() => {});
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    try {
      this.ctx = new AudioCtx({ latencyHint: 'interactive', sampleRate: targetRate });
    } catch {
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    }
    this.ctx.onstatechange = () => {
      if ((this.isStreaming || this.isRecording) && this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    };
    this.workletLoaded = false;
    this.initialized = false;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    await this.ctx.audioWorklet.addModule('/worklets/shawt-processor.js');
    this.workletLoaded = true;
    this.buildGraph(config);
    this.initialized = true;
  }

  async ensureInitialized(config: ShawtConfig, requestMic = true): Promise<void> {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      // Gunakan sample rate bawaan perangkat agar cocok dengan mikrofon di Firefox/Linux;
      // encoderWorker melakukan resampling otomatis ke target bitrate/sample rate siaran.
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      if (this.ctx.sampleRate !== config.audio.sampleRate) {
        this.callbacks.onLog(
          'info',
          `AudioContext berjalan di ${this.ctx.sampleRate} Hz bawaan perangkat (resampling otomatis ke ${config.audio.sampleRate} Hz saat siaran).`,
        );
      }
      this.ctx.onstatechange = () => {
        if ((this.isStreaming || this.isRecording) && this.ctx && this.ctx.state === 'suspended') {
          void this.ctx.resume().catch(() => {});
        }
      };
      this.workletLoaded = false;
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.workletLoaded) {
      try {
        await this.ctx.audioWorklet.addModule('/worklets/shawt-processor.js');
      } catch {
        throw new Error('Gagal memuat modul AudioWorklet. Pastikan browser mendukung Web Audio modern.');
      }
      this.workletLoaded = true;
    }

    if (!this.initialized) {
      this.buildGraph(config);
      this.initialized = true;
    }

    if (requestMic && !this.primaryStream) {
      try {
        await this.attachPrimaryMic(config.audio);
      } catch (err) {
        const mismatchRate =
          err && typeof err === 'object' && 'detectedMicSampleRate' in err
            ? Number((err as { detectedMicSampleRate?: unknown }).detectedMicSampleRate)
            : 0;
        if (
          this.isSampleRateMismatchError(err) &&
          !this.ctxSampleRateRetried &&
          !this.isStreaming &&
          !this.isRecording &&
          !this.deckSource &&
          Number.isFinite(mismatchRate) &&
          mismatchRate >= 8000 &&
          mismatchRate <= 192000 &&
          mismatchRate !== this.ctx.sampleRate
        ) {
          this.ctxSampleRateRetried = true;
          this.callbacks.onLog(
            'info',
            `Sample rate mikrofon (${mismatchRate} Hz) berbeda dari AudioContext (${this.ctx.sampleRate} Hz). Menyesuaikan AudioContext ke ${mismatchRate} Hz...`,
          );
          await this.resetContextForSampleRate(mismatchRate, config);
          await this.attachPrimaryMic(config.audio);
        } else {
          throw err;
        }
      }
    }

    this.applyAudioSettings(config.audio);
    this.applyDspSettings(config.dsp);
    await this.syncSecondarySource(config.audio);
  }

  private buildGraph(config: ShawtConfig): void {
    const ctx = this.ctx!;
    this.primaryGain = ctx.createGain();
    this.primaryPttGain = ctx.createGain();
    this.primaryCrossGain = ctx.createGain();
    this.primaryAnalyser = ctx.createAnalyser();
    this.primaryAnalyser.fftSize = 256;
    this.primaryAnalyser.smoothingTimeConstant = 0.2;

    this.secondaryGain = ctx.createGain();
    this.secondaryCrossGain = ctx.createGain();
    this.secondaryDuckGain = ctx.createGain();
    this.soundboardGain = ctx.createGain();
    this.mixBus = ctx.createGain();

    this.primaryGain.connect(this.primaryPttGain);
    this.primaryPttGain.connect(this.primaryCrossGain).connect(this.mixBus);
    this.primaryPttGain.connect(this.primaryAnalyser);

    this.secondaryGain.connect(this.secondaryCrossGain).connect(this.secondaryDuckGain).connect(this.mixBus);
    this.soundboardGain.connect(this.secondaryDuckGain);

    // DSP Chain: Noise Gate / Soft Expander -> 24dB/oct HPF -> De-Hum Notches -> 10-band EQ -> De-Hiss Shelf -> Compressor -> Makeup -> Limiter
    this.gateWorklet = new AudioWorkletNode(ctx, 'shawt-audio-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    this.gateWorklet.port.postMessage({
      type: 'config',
      captureEnabled: false,
      meterEnabled: false,
      routing: 'stereo',
      gateEnabled: false,
      softExpanderEnabled: false,
    });

    this.hpFilter = ctx.createBiquadFilter();
    this.hpFilter.type = 'highpass';
    this.hpFilter.Q.value = 0.707;

    this.hpFilter2 = ctx.createBiquadFilter();
    this.hpFilter2.type = 'highpass';
    this.hpFilter2.Q.value = 0.707;

    this.deHumNotches = [50, 60, 100, 120].map((freq) => {
      const f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = freq;
      f.Q.value = 10;
      f.gain.value = 0;
      return f;
    });

    this.deHissShelf = ctx.createBiquadFilter();
    this.deHissShelf.type = 'highshelf';
    this.deHissShelf.frequency.value = 10000;
    this.deHissShelf.gain.value = 0;

    this.eqFilters = EQ_BANDS.map((freq) => {
      const f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.4;
      f.gain.value = 0;
      return f;
    });

    this.compressor = ctx.createDynamicsCompressor();
    this.compMakeup = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.06;
    this.limiter.knee.value = 0;

    let head: AudioNode = this.mixBus;
    head.connect(this.gateWorklet);
    this.gateWorklet.connect(this.hpFilter);
    this.hpFilter.connect(this.hpFilter2);
    head = this.hpFilter2;
    for (const notch of this.deHumNotches) {
      head.connect(notch);
      head = notch;
    }
    for (const band of this.eqFilters) {
      head.connect(band);
      head = band;
    }
    head.connect(this.deHissShelf);
    this.deHissShelf.connect(this.compressor);
    this.compressor.connect(this.compMakeup);
    this.compMakeup.connect(this.limiter);
    const dspTail: AudioNode = this.limiter;

    // Stream branch
    this.streamDspGain = ctx.createGain();
    this.streamDryGain = ctx.createGain();
    this.streamOutGain = ctx.createGain();
    this.masterMuteGain = ctx.createGain();

    dspTail.connect(this.streamDspGain).connect(this.streamOutGain);
    this.mixBus.connect(this.streamDryGain).connect(this.streamOutGain);
    this.streamOutGain.connect(this.masterMuteGain);

    // Stream AudioWorklet tap (always active for metering, capture toggled when streaming)
    this.streamWorklet = new AudioWorkletNode(ctx, 'shawt-audio-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    this.streamWorklet.port.onmessage = (e) => this.handleStreamWorkletMessage(e.data);

    this.whipDest = ctx.createMediaStreamDestination();
    this.silentSink = ctx.createGain();
    this.silentSink.gain.value = 0;

    this.masterMuteGain.connect(this.streamWorklet);
    this.streamWorklet.connect(this.whipDest);
    this.streamWorklet.connect(this.silentSink);
    this.silentSink.connect(ctx.destination);

    // Monitor (Headphones) output
    this.monitorGain = ctx.createGain();
    this.monitorGain.gain.value = 0;
    this.monitorDest = ctx.createMediaStreamDestination();
    this.masterMuteGain.connect(this.monitorGain);
    this.monitorGain.connect(this.monitorDest);

    this.monitorAudioEl = document.createElement('audio');
    this.monitorAudioEl.autoplay = false;
    this.monitorAudioEl.srcObject = this.monitorDest.stream;

    // Sub-audible background keepalive stream (isolated from mixBus/stream/record)
    // so mobile/desktop browsers keep MediaSession, AudioContext, and WebSocket active when minimized.
    this.keepaliveDest = ctx.createMediaStreamDestination();
    this.keepaliveGain = ctx.createGain();
    this.keepaliveGain.gain.value = 0.000001;
    this.keepaliveGain.connect(this.keepaliveDest);
    this.keepaliveAudioEl = document.createElement('audio');
    this.keepaliveAudioEl.loop = true;
    this.keepaliveAudioEl.setAttribute('playsinline', '');
    this.keepaliveAudioEl.volume = 0.01;
    this.keepaliveAudioEl.srcObject = this.keepaliveDest.stream;

    // Record branch
    this.recordDspGain = ctx.createGain();
    this.recordDryGain = ctx.createGain();
    this.recordOutGain = ctx.createGain();
    dspTail.connect(this.recordDspGain).connect(this.recordOutGain);
    this.mixBus.connect(this.recordDryGain).connect(this.recordOutGain);

    this.recordWorklet = new AudioWorkletNode(ctx, 'shawt-audio-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    this.recordWorklet.port.postMessage({
      type: 'config',
      meterEnabled: false,
      gateEnabled: false,
      softExpanderEnabled: false,
    });
    this.streamWorklet.port.postMessage({
      type: 'config',
      gateEnabled: false,
      softExpanderEnabled: false,
    });
    this.recordWorklet.port.onmessage = (e) => this.handleRecordWorkletMessage(e.data);
    this.recMediaDest = ctx.createMediaStreamDestination();
    this.recordOutGain.connect(this.recordWorklet);
    this.recordWorklet.connect(this.recMediaDest);
    this.recordWorklet.connect(this.silentSink);

    this.applyAudioSettings(config.audio);
    this.applyDspSettings(config.dsp);
  }

  async attachPrimaryMic(audio: AudioSettings): Promise<void> {
    if (!this.ctx || !this.primaryGain) return;
    const attachGen = ++this.micAttachGen;

    if (this.primarySource) {
      try { this.primarySource.disconnect(); } catch {}
      this.primarySource = null;
    }
    if (this.primaryStream) {
      this.primaryStream.getTracks().forEach((t) => t.stop());
      this.primaryStream = null;
    }

    const browserVoiceActive =
      Boolean(audio.echoCancellation) ||
      Boolean(audio.noiseSuppression) ||
      Boolean(audio.autoGainControl);

    const constraints: MediaTrackConstraints = {
      echoCancellation: Boolean(audio.echoCancellation),
      noiseSuppression: Boolean(audio.noiseSuppression),
      autoGainControl: Boolean(audio.autoGainControl),
      channelCount: { ideal: audio.channels },
    };
    // Hindari paksaan sampleRate non-native saat WebRTC voice processing aktif;
    // selain itu arahkan ke sample rate AudioContext aktif agar selaras di Firefox.
    if (!browserVoiceActive) {
      constraints.sampleRate = { ideal: this.ctx.sampleRate };
    }
    const hasSpecificDevice = Boolean(audio.primaryDeviceId && audio.primaryDeviceId !== 'default');
    if (hasSpecificDevice) {
      constraints.deviceId = { exact: audio.primaryDeviceId };
    }

    let lastStream: MediaStream | null = null;
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      } catch (innerErr) {
        const errName = innerErr instanceof Error ? innerErr.name : '';
        if (hasSpecificDevice && (errName === 'OverconstrainedError' || errName === 'NotFoundError')) {
          this.callbacks.onLog('warn', 'Perangkat mikrofon tersimpan tidak ditemukan. Beralih ke mikrofon default sistem.');
          const fallbackConstraints = { ...constraints };
          delete fallbackConstraints.deviceId;
          stream = await navigator.mediaDevices.getUserMedia({ audio: fallbackConstraints });
        } else {
          throw innerErr;
        }
      }
      lastStream = stream;

      if (attachGen !== this.micAttachGen || !this.ctx || this.ctx.state === 'closed' || !this.primaryGain) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const tracks = stream.getAudioTracks();
      const trackSettings = tracks[0]?.getSettings?.();
      this.primarySource = this.ctx.createMediaStreamSource(stream);
      this.primarySource.connect(this.primaryGain);

      this.primaryStream = stream;
      tracks.forEach((track) => {
        track.onended = () => {
          if (this.primaryStream === stream && this.isStreaming) {
            this.callbacks.onLog('warn', 'Perangkat mikrofon utama terputus di tengah siaran.');
          }
        };
        track.onmute = () => {
          if (this.primaryStream === stream && this.isStreaming) {
            this.callbacks.onLog(
              'warn',
              'Mikrofon utama dibisukan oleh perangkat/sistem (mis. saat aplikasi di latar belakang atau dipakai aplikasi lain).',
            );
          }
        };
        track.onunmute = () => {
          if (this.primaryStream === stream && this.isStreaming) {
            this.callbacks.onLog('info', 'Mikrofon utama kembali mengirimkan suara.');
          }
        };
      });

      const micSr = trackSettings?.sampleRate ?? this.ctx.sampleRate;
      const ecLabel = trackSettings?.echoCancellation ? 'On' : 'Off';
      const nsLabel = trackSettings?.noiseSuppression ? 'On' : 'Off';
      const agcLabel = trackSettings?.autoGainControl ? 'On' : 'Off';
      this.callbacks.onLog(
        'info',
        `Mikrofon utama aktif (${micSr} Hz · EC:${ecLabel} · NS:${nsLabel} · AGC:${agcLabel}).`,
      );
    } catch (err) {
      if (lastStream && this.primaryStream !== lastStream) {
        lastStream.getTracks().forEach((t) => t.stop());
      }
      if (attachGen !== this.micAttachGen) return;
      if (this.isSampleRateMismatchError(err)) {
        const micSr = lastStream?.getAudioTracks?.()[0]?.getSettings?.()?.sampleRate;
        const ctxSr = this.ctx?.sampleRate;
        const detail =
          micSr && ctxSr
            ? `Sample rate mikrofon (${micSr} Hz) berbeda dengan AudioContext (${ctxSr} Hz).`
            : 'Sample rate mikrofon berbeda dengan AudioContext browser.';
        const friendly = new Error(
          `Tidak dapat mengakses mikrofon: ${detail} Browser ini belum mendukung penyambungan beda sample rate — samakan sample rate perangkat audio sistem atau gunakan Chrome/Edge.`,
        ) as Error & { detectedMicSampleRate?: number };
        if (micSr) friendly.detectedMicSampleRate = micSr;
        this.callbacks.onLog('warn', friendly.message);
        throw friendly;
      }
      const msg = err instanceof Error ? err.message : 'Izin mikrofon ditolak.';
      this.callbacks.onLog('warn', `Mikrofon tidak dapat dibuka: ${msg}`);
      throw new Error(`Tidak dapat mengakses mikrofon: ${msg}`);
    }
  }

  async syncSecondarySource(audio: AudioSettings): Promise<void> {
    if (!this.ctx || !this.secondaryGain) return;

    const stopTone = () => {
      if (this.secondaryOsc) {
        try { this.secondaryOsc.stop(); this.secondaryOsc.disconnect(); } catch {}
        this.secondaryOsc = null;
      }
    };
    const stopSecStream = () => {
      if (this.secondarySource) {
        try { this.secondarySource.disconnect(); } catch {}
        this.secondarySource = null;
      }
      if (this.secondaryStream) {
        this.secondaryStream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
        this.secondaryStream = null;
      }
      this.secondaryStreamKind = null;
      this.secondaryDeviceId = '';
    };

    if (audio.secondaryMode !== 'tone') stopTone();
    if (audio.secondaryMode !== 'device' && audio.secondaryMode !== 'display') stopSecStream();
    if (audio.secondaryMode === 'display' && this.secondaryStreamKind === 'device') stopSecStream();
    if (audio.secondaryMode !== 'file' && this.deckAudioEl && !this.deckAudioEl.paused) {
      this.deckAudioEl.pause();
    }

    if (audio.secondaryMode === 'tone') {
      if (!this.secondaryOsc) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = audio.toneFreqHz;
        osc.connect(this.secondaryGain);
        osc.start();
        this.secondaryOsc = osc;
      } else {
        this.secondaryOsc.frequency.setTargetAtTime(audio.toneFreqHz, this.ctx.currentTime, 0.02);
      }
    } else if (audio.secondaryMode === 'device') {
      const desiredId = audio.secondaryDeviceId || '';
      const needsSwitch =
        !this.secondaryStream ||
        this.secondaryStreamKind !== 'device' ||
        this.secondaryDeviceId !== desiredId;
      if (needsSwitch) {
        stopSecStream();
        try {
          const c: MediaTrackConstraints = {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          };
          const hasSpecificSec = Boolean(desiredId && desiredId !== 'default');
          if (hasSpecificSec) {
            c.deviceId = { exact: desiredId };
          }
          let s: MediaStream;
          try {
            s = await navigator.mediaDevices.getUserMedia({ audio: c });
          } catch (innerErr) {
            const errName = innerErr instanceof Error ? innerErr.name : '';
            if (hasSpecificSec && (errName === 'OverconstrainedError' || errName === 'NotFoundError')) {
              this.callbacks.onLog('warn', 'Perangkat input sekunder tidak ditemukan. Beralih ke input default sistem.');
              const fallback = { ...c };
              delete fallback.deviceId;
              s = await navigator.mediaDevices.getUserMedia({ audio: fallback });
            } else {
              throw innerErr;
            }
          }
          if (!this.ctx || !this.secondaryGain) {
            s.getTracks().forEach((t) => t.stop());
            return;
          }
          this.secondaryStream = s;
          this.secondaryStreamKind = 'device';
          this.secondaryDeviceId = desiredId;
          this.secondarySource = this.ctx.createMediaStreamSource(s);
          this.secondarySource.connect(this.secondaryGain);
          this.callbacks.onLog('info', 'Input audio sekunder terhubung.');
        } catch (err) {
          stopSecStream();
          if (this.isSampleRateMismatchError(err)) {
            this.callbacks.onLog(
              'warn',
              `Input sekunder gagal: sample rate perangkat berbeda dengan AudioContext (${this.ctx?.sampleRate ?? '?'} Hz). Samakan sample rate sistem atau gunakan Chrome/Edge.`,
            );
          } else {
            this.callbacks.onLog('warn', `Input sekunder gagal: ${err instanceof Error ? err.message : 'ditolak'}`);
          }
        }
      }
    }
  }

  async captureDisplayAudio(): Promise<boolean> {
    if (!this.ctx || !this.secondaryGain) return false;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      // Hentikan track video agar hemat CPU/baterai, simpan audio saja
      stream.getVideoTracks().forEach((t) => t.stop());
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        this.callbacks.onLog('warn', 'Tab/layar yang dipilih tidak menyertakan audio.');
        return false;
      }
      if (this.secondarySource) {
        try { this.secondarySource.disconnect(); } catch {}
        this.secondarySource = null;
      }
      if (this.secondaryStream) {
        this.secondaryStream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      }
      this.secondaryStream = stream;
      this.secondaryStreamKind = 'display';
      this.secondaryDeviceId = '';
      this.secondarySource = this.ctx.createMediaStreamSource(stream);
      this.secondarySource.connect(this.secondaryGain);
      const handleEnded = () => {
        if (this.secondaryStream !== stream) return;
        if (this.secondarySource) {
          try { this.secondarySource.disconnect(); } catch {}
          this.secondarySource = null;
        }
        stream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
        this.secondaryStream = null;
        this.secondaryStreamKind = null;
        this.callbacks.onLog('info', 'Berbagi audio tab / sistem dihentikan.');
        this.callbacks.onDisplayCaptureEnded?.();
      };
      audioTracks.forEach((t) => {
        t.onended = handleEnded;
      });
      this.callbacks.onLog('success', 'Audio tab / sistem terhubung ke input sekunder.');
      return true;
    } catch (err) {
      if (this.secondaryStream && !this.secondarySource) {
        this.secondaryStream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
        this.secondaryStream = null;
        this.secondaryStreamKind = null;
      }
      if (this.isSampleRateMismatchError(err)) {
        this.callbacks.onLog(
          'warn',
          `Audio tab / sistem gagal terhubung: sample rate berbeda dengan AudioContext (${this.ctx?.sampleRate ?? '?'} Hz). Samakan sample rate sistem atau gunakan Chrome/Edge.`,
        );
      } else {
        this.callbacks.onLog('warn', 'Pengambilan audio tab / sistem dibatalkan.');
      }
      return false;
    }
  }

  loadDeckFile(file: File, autoPlay = false): void {
    if (!this.ctx || !this.secondaryGain) return;
    if (!this.deckAudioEl) {
      const el = document.createElement('audio');
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.addEventListener('play', () => {
        void this.resumeIfSuspended();
        if (this.deckTrackName && this.deckTrackName !== this.lastEmittedDeckTrack) {
          this.lastEmittedDeckTrack = this.deckTrackName;
          this.callbacks.onDeckTrackName?.(this.deckTrackName);
        }
      });
      el.addEventListener('ended', () => {
        this.callbacks.onDeckTrackEnded?.();
      });
      el.addEventListener('error', () => {
        if (!el.getAttribute('src')) return;
        const label = this.deckTrackName || 'file audio';
        this.callbacks.onLog('warn', `Gagal memutar "${label}" di Web Deck. File mungkin rusak atau formatnya tidak didukung browser.`);
      });
      this.deckAudioEl = el;
      this.deckSource = this.ctx.createMediaElementSource(el);
      this.deckSource.connect(this.secondaryGain);
    }
    if (this.deckObjectUrl) URL.revokeObjectURL(this.deckObjectUrl);
    this.deckObjectUrl = URL.createObjectURL(file);
    this.deckAudioEl.src = this.deckObjectUrl;
    const cleanName = file.name
      .replace(/\.[^.]+$/, '')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    this.deckTrackName = cleanName || file.name;
    this.lastEmittedDeckTrack = '';
    this.callbacks.onDeckTrackLoaded?.(this.deckTrackName);
    this.callbacks.onLog('info', `File deck dimuat: ${file.name}`);
    if (autoPlay) {
      void this.resumeIfSuspended();
      this.deckAudioEl.play().catch(() => {});
    }
  }

  clearDeckObjectUrl(): void {
    if (this.deckAudioEl) {
      try { this.deckAudioEl.pause(); } catch {}
      this.deckAudioEl.removeAttribute('src');
      this.deckAudioEl.load();
    }
    if (this.deckObjectUrl) {
      URL.revokeObjectURL(this.deckObjectUrl);
      this.deckObjectUrl = null;
    }
    this.deckTrackName = '';
    this.lastEmittedDeckTrack = '';
  }

  applyAudioSettings(audio: AudioSettings): void {
    this.signalThresholdDb = audio.signalThresholdDb;
    this.silenceThresholdDb = audio.silenceThresholdDb;
    this.configuredBufferSize = audio.bufferSize;
    this.currentAudioMode = audio.secondaryMode;
    this.currentPrimaryMuted = Boolean(audio.primaryMuted);
    this.currentSecondaryMuted = Boolean(audio.secondaryMuted);
    this.currentCrossfader = audio.crossfader ?? 0;
    this.duckingEnabled = Boolean(audio.duckingEnabled);
    this.duckingDepthDb = audio.duckingDepthDb ?? -12;
    this.duckingThresholdDb = audio.duckingThresholdDb ?? -32;
    this.duckingReleaseMs = audio.duckingReleaseMs ?? 600;
    this.pttEnabled = Boolean(audio.pttEnabled);
    this.soundboardGainDb = audio.soundboardGainDb ?? -3;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    if (this.primaryGain) {
      this.primaryGain.gain.setTargetAtTime(audio.primaryMuted ? 0 : dbToLinear(audio.primaryGainDb), t, 0.015);
    }
    if (this.primaryPttGain) {
      const pttOpen = !this.pttEnabled || this.pttPressed;
      this.primaryPttGain.gain.setTargetAtTime(pttOpen ? 1 : 0, t, 0.012);
    }
    if (this.secondaryGain) {
      const baseDb = audio.secondaryMode === 'tone' ? audio.toneLevelDb : audio.secondaryGainDb;
      this.secondaryGain.gain.setTargetAtTime(audio.secondaryMuted ? 0 : dbToLinear(baseDb), t, 0.015);
    }
    if (this.soundboardGain) {
      this.soundboardGain.gain.setTargetAtTime(dbToLinear(this.soundboardGainDb), t, 0.015);
    }
    if (this.secondaryDuckGain && !this.duckingEnabled) {
      const target = this.manualTalkover ? dbToLinear(this.duckingDepthDb) : 1;
      this.secondaryDuckGain.gain.setTargetAtTime(target, t, 0.04);
    }
    if (this.primaryCrossGain && this.secondaryCrossGain) {
      const hasSec = audio.secondaryMode !== 'none';
      if (!hasSec) {
        this.primaryCrossGain.gain.setTargetAtTime(1, t, 0.02);
        this.secondaryCrossGain.gain.setTargetAtTime(0, t, 0.02);
      } else {
        // -1 = primary 100%, 0 = both 100%, +1 = secondary 100% (dj mixer curve)
        const cf = Math.max(-1, Math.min(1, audio.crossfader));
        const pGain = cf > 0 ? Math.cos(cf * Math.PI * 0.5) : 1;
        const sGain = cf < 0 ? Math.cos(-cf * Math.PI * 0.5) : 1;
        this.primaryCrossGain.gain.setTargetAtTime(pGain, t, 0.02);
        this.secondaryCrossGain.gain.setTargetAtTime(sGain, t, 0.02);
      }
    }
    if (this.secondaryOsc) {
      this.secondaryOsc.frequency.setTargetAtTime(audio.toneFreqHz, t, 0.02);
    }
    if (this.monitorGain) {
      this.monitorGain.gain.setTargetAtTime(audio.monitorEnabled ? dbToLinear(audio.monitorGainDb) : 0, t, 0.02);
    }
    if (this.monitorAudioEl) {
      if (audio.monitorEnabled) {
        const elWithSink = this.monitorAudioEl as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
        const desiredSink = audio.monitorDeviceId || 'default';
        if (elWithSink.setSinkId && desiredSink !== this.activeMonitorSinkId) {
          this.activeMonitorSinkId = desiredSink;
          elWithSink.setSinkId(desiredSink === 'default' ? '' : desiredSink).catch(() => {});
        }
        this.monitorAudioEl.play().catch(() => {});
      } else if (!this.monitorAudioEl.paused) {
        this.monitorAudioEl.pause();
      }
    }
    this.streamWorklet?.port.postMessage({
      type: 'config',
      bufferSize: this.activeBufferSizeOverride ?? audio.bufferSize,
      routing: audio.routing,
    });
    this.recordWorklet?.port.postMessage({
      type: 'config',
      bufferSize: audio.bufferSize,
      routing: audio.routing,
    });
  }

  applyDspSettings(dsp: DspSettings): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const deHum = dsp.deHumEnabled !== false;
    const hpFreq = dsp.highPassEnabled ? dsp.highPassFreqHz : deHum ? 75 : 10;

    if (this.hpFilter) {
      this.hpFilter.frequency.setTargetAtTime(hpFreq, t, 0.02);
    }
    if (this.hpFilter2) {
      this.hpFilter2.frequency.setTargetAtTime(hpFreq, t, 0.02);
    }

    this.deHumNotches.forEach((f) => {
      f.gain.setTargetAtTime(deHum ? -22 : 0, t, 0.02);
    });
    if (this.deHissShelf) {
      this.deHissShelf.gain.setTargetAtTime(deHum ? -3.5 : 0, t, 0.02);
    }

    this.eqFilters.forEach((f, idx) => {
      const gain = dsp.eqEnabled ? (dsp.eqGains[idx] ?? 0) : 0;
      f.gain.setTargetAtTime(gain, t, 0.02);
    });

    if (this.compressor && this.compMakeup) {
      if (dsp.compressorEnabled) {
        this.compressor.threshold.setTargetAtTime(dsp.compThresholdDb, t, 0.02);
        this.compressor.ratio.setTargetAtTime(dsp.compAggressive ? Math.min(20, dsp.compRatio * 1.4) : dsp.compRatio, t, 0.02);
        this.compressor.attack.setTargetAtTime((dsp.compAggressive ? Math.min(dsp.compAttackMs, 4) : dsp.compAttackMs) / 1000, t, 0.02);
        this.compressor.release.setTargetAtTime(dsp.compReleaseMs / 1000, t, 0.02);
        this.compressor.knee.setTargetAtTime(dsp.compAggressive ? 0 : dsp.compKneeDb, t, 0.02);
        this.compMakeup.gain.setTargetAtTime(dbToLinear(dsp.compMakeupDb), t, 0.02);
      } else {
        this.compressor.threshold.setTargetAtTime(0, t, 0.02);
        this.compressor.ratio.setTargetAtTime(1, t, 0.02);
        this.compMakeup.gain.setTargetAtTime(1, t, 0.02);
      }
    }

    if (this.limiter) {
      this.limiter.threshold.setTargetAtTime(dsp.limiterEnabled ? dsp.limiterCeilingDb : 0, t, 0.01);
      this.limiter.ratio.setTargetAtTime(dsp.limiterEnabled ? 20 : 1, t, 0.01);
    }

    this.streamDspGain?.gain.setTargetAtTime(dsp.applyToStream ? 1 : 0, t, 0.02);
    this.streamDryGain?.gain.setTargetAtTime(dsp.applyToStream ? 0 : 1, t, 0.02);
    this.recordDspGain?.gain.setTargetAtTime(dsp.applyToRecord ? 1 : 0, t, 0.02);
    this.recordDryGain?.gain.setTargetAtTime(dsp.applyToRecord ? 0 : 1, t, 0.02);

    this.currentStreamGainDb = dsp.streamGainDb;
    this.streamOutGain?.gain.setTargetAtTime(dbToLinear(dsp.streamGainDb), t, 0.015);
    this.recordOutGain?.gain.setTargetAtTime(dbToLinear(dsp.recordGainDb), t, 0.015);

    this.gateWorklet?.port.postMessage({
      type: 'config',
      gateEnabled: dsp.gateEnabled,
      gateThresholdDb: dsp.gateThresholdDb,
      softExpanderEnabled: deHum && !dsp.gateEnabled,
    });
  }

  setMasterMuted(muted: boolean): void {
    this.masterMuted = muted;
    if (this.ctx && this.masterMuteGain) {
      this.masterMuteGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.01);
    }
  }

  isMasterMuted(): boolean {
    return this.masterMuted;
  }

  setTalkover(active: boolean): void {
    this.manualTalkover = active;
    if (this.ctx && this.secondaryDuckGain) {
      const t = this.ctx.currentTime;
      if (active) {
        this.secondaryDuckGain.gain.setTargetAtTime(dbToLinear(this.duckingDepthDb), t, 0.035);
      } else if (!this.duckingEnabled) {
        this.secondaryDuckGain.gain.setTargetAtTime(1, t, Math.max(0.08, this.duckingReleaseMs / 1000));
      }
    }
  }

  setPttActive(active: boolean): void {
    this.pttPressed = active;
    if (this.ctx && this.primaryPttGain) {
      const open = !this.pttEnabled || this.pttPressed;
      this.primaryPttGain.gain.setTargetAtTime(open ? 1 : 0, this.ctx.currentTime, 0.012);
    }
  }

  private updateDucking(nowMs: number): void {
    if (!this.ctx || !this.secondaryDuckGain) return;
    const t = this.ctx.currentTime;
    const duckLinear = dbToLinear(this.duckingDepthDb);
    if (this.manualTalkover) {
      this.secondaryDuckGain.gain.setTargetAtTime(duckLinear, t, 0.035);
      return;
    }
    if (!this.duckingEnabled) {
      this.secondaryDuckGain.gain.setTargetAtTime(1, t, 0.06);
      return;
    }
    if (this.primaryAnalyser) {
      this.primaryAnalyser.getFloatTimeDomainData(this.primaryAnalyserBuf);
      let sum = 0;
      for (let i = 0; i < this.primaryAnalyserBuf.length; i += 1) {
        const s = this.primaryAnalyserBuf[i];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / this.primaryAnalyserBuf.length);
      const db = linearToDb(rms);
      if (db >= this.duckingThresholdDb) {
        this.duckHoldUntilTs = nowMs + 180;
      }
    }
    if (nowMs < this.duckHoldUntilTs) {
      this.secondaryDuckGain.gain.setTargetAtTime(duckLinear, t, 0.035);
    } else {
      const releaseTau = Math.max(0.08, this.duckingReleaseMs / 1000);
      this.secondaryDuckGain.gain.setTargetAtTime(1, t, releaseTau);
    }
  }

  async playSoundboardPad(
    id: string,
    blob: Blob,
    updatedAt: number,
    onEnded?: () => void,
  ): Promise<boolean> {
    if (!this.ctx || !this.soundboardGain) return false;
    this.stopSoundboardPad(id);
    const gen = this.padPlayGen.get(id) ?? 0;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (!this.ctx || !this.soundboardGain || this.padPlayGen.get(id) !== gen) return false;
    try {
      const cached = this.decodedPadCache.get(id);
      let buffer: AudioBuffer;
      if (cached && cached.size === blob.size && cached.updatedAt === updatedAt) {
        buffer = cached.buffer;
      } else {
        const arr = await blob.arrayBuffer();
        if (!this.ctx || this.padPlayGen.get(id) !== gen) return false;
        buffer = await this.ctx.decodeAudioData(arr.slice(0));
        if (!this.ctx || !this.soundboardGain || this.padPlayGen.get(id) !== gen) return false;
        this.decodedPadCache.set(id, { size: blob.size, updatedAt, buffer });
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.soundboardGain);
      src.onended = () => {
        if (this.activePadSources.get(id) === src) {
          this.activePadSources.delete(id);
          onEnded?.();
        }
      };
      this.activePadSources.set(id, src);
      src.start(0);
      return true;
    } catch {
      if (this.padPlayGen.get(id) !== gen) return false;
      this.callbacks.onLog('error', 'Gagal memutar file audio soundboard. Pastikan format didukung browser.');
      onEnded?.();
      return false;
    }
  }

  stopSoundboardPad(id: string): void {
    this.padPlayGen.set(id, (this.padPlayGen.get(id) ?? 0) + 1);
    const src = this.activePadSources.get(id);
    if (!src) return;
    this.activePadSources.delete(id);
    src.onended = null;
    try {
      src.stop();
    } catch {
      // already stopped
    }
    try {
      src.disconnect();
    } catch {
      // ignore
    }
  }

  stopAllSoundboardPads(): void {
    for (const id of new Set([...this.activePadSources.keys(), ...this.padPlayGen.keys()])) {
      this.stopSoundboardPad(id);
    }
  }

  evictSoundboardCache(id: string): void {
    this.stopSoundboardPad(id);
    this.decodedPadCache.delete(id);
  }

  resetSignalCounters(): void {
    this.signalSec = 0;
    this.silenceSec = 0;
  }

  private handleStreamWorkletMessage(msg: {
    type: string;
    peakL?: number;
    peakR?: number;
    rmsL?: number;
    rmsR?: number;
    left?: Float32Array;
    right?: Float32Array;
  }): void {
    if (msg.type === 'meter') {
      const now = performance.now();
      const dt = this.lastMeterTs > 0 ? Math.min(0.25, (now - this.lastMeterTs) / 1000) : 0.033;
      this.lastMeterTs = now;
      this.updateDucking(now);

      const pL = linearToDb(msg.peakL ?? 0);
      const pR = linearToDb(msg.peakR ?? 0);
      const rL = linearToDb(msg.rmsL ?? 0);
      const rR = linearToDb(msg.rmsR ?? 0);

      if (pL >= this.holdL || now - this.holdTsL > 1100) {
        this.holdL = pL;
        this.holdTsL = now;
      } else {
        this.holdL = Math.max(pL, this.holdL - 18 * dt);
      }
      if (pR >= this.holdR || now - this.holdTsR > 1100) {
        this.holdR = pR;
        this.holdTsR = now;
      } else {
        this.holdR = Math.max(pR, this.holdR - 18 * dt);
      }

      const maxPeak = Math.max(pL, pR);
      const hasSignal = maxPeak >= this.signalThresholdDb;
      if (hasSignal) {
        this.signalSec += dt;
        this.silenceSec = 0;
      } else if (maxPeak <= this.silenceThresholdDb) {
        this.silenceSec += dt;
        this.signalSec = 0;
      }

      this.callbacks.onMeter({
        peakL: pL,
        peakR: pR,
        rmsL: rL,
        rmsR: rR,
        holdL: this.holdL,
        holdR: this.holdR,
        clipL: (msg.peakL ?? 0) >= 0.99,
        clipR: (msg.peakR ?? 0) >= 0.99,
        gainReductionDb: this.compressor ? Math.abs(this.compressor.reduction) : 0,
        signalSec: this.signalSec,
        silenceSec: this.silenceSec,
        hasSignal,
      });

      if (this.isStreaming && this.bytesSent > 0) {
        const nowMs = Date.now();
        if (maxPeak >= -55) {
          this.streamSilentSince = 0;
          this.streamSilenceWarned = false;
          this.setSilenceHealthWarning(null);
        } else if (maxPeak < -65 && nowMs - this.streamConnectedTs >= 4000) {
          if (this.streamSilentSince === 0) {
            this.streamSilentSince = nowMs;
          } else if (nowMs - this.streamSilentSince >= 4000 && !this.streamSilenceWarned) {
            this.streamSilenceWarned = true;
            const diag = this.diagnoseSilentInput();
            this.callbacks.onLog('warn', diag);
            this.setSilenceHealthWarning(diag);
          }
        }
      }
      return;
    }

    if (msg.type === 'pcm' && msg.left && msg.right) {
      if (this.isStreaming && this.streamWorker) {
        this.streamWorker.postMessage(
          { type: 'pcm', left: msg.left, right: msg.right },
          [msg.left.buffer, msg.right.buffer],
        );
      } else {
        this.forwardRecycle(this.streamWorklet, msg.left, msg.right);
      }
    }
  }

  private handleRecordWorkletMessage(msg: {
    type: string;
    left?: Float32Array;
    right?: Float32Array;
  }): void {
    if (msg.type === 'flushed') {
      const resolvers = this.recordFlushResolvers.splice(0, this.recordFlushResolvers.length);
      for (const fn of resolvers) fn();
      return;
    }
    if (msg.type === 'pcm' && msg.left && msg.right) {
      const worker =
        this.isRecording && this.activeRecSession?.worker
          ? this.activeRecSession.worker
          : this.drainingRecWorker;
      if (worker) {
        worker.postMessage(
          { type: 'pcm', left: msg.left, right: msg.right },
          [msg.left.buffer, msg.right.buffer],
        );
      } else {
        this.forwardRecycle(this.recordWorklet, msg.left, msg.right);
      }
    }
  }

  private forwardRecycle(worklet: AudioWorkletNode | null, left: unknown, right: unknown): void {
    if (!worklet || !this.ctx || this.ctx.state === 'closed') return;
    if (!(left instanceof Float32Array) || !(right instanceof Float32Array)) return;
    if (left.byteLength === 0 || right.byteLength === 0) return;
    const transfers: Transferable[] = [left.buffer];
    if (right.buffer !== left.buffer) transfers.push(right.buffer);
    try {
      worklet.port.postMessage({ type: 'recycle', left, right }, transfers);
    } catch {
      // ignore if port/buffer detached during teardown
    }
  }

  private syncHealthWarning(): void {
    const combined = this.transportHealthWarning || this.silenceHealthWarning || null;
    if (combined === this.lastHealthWarning) return;
    this.lastHealthWarning = combined;
    if (this.isStreaming) {
      this.callbacks.onStreamState({ status: 'live', healthWarning: combined });
    }
  }

  private setSilenceHealthWarning(warning: string | null): void {
    this.silenceHealthWarning = warning;
    this.syncHealthWarning();
  }

  private setTransportHealthWarning(warning: string | null): void {
    this.transportHealthWarning = warning;
    this.syncHealthWarning();
  }

  private diagnoseSilentInput(): string {
    if (this.masterMuted) {
      return 'Bisu Siaran (Mute) sedang aktif — rekaman tetap bersuara, tetapi audio ke server dibisukan.';
    }
    if (this.currentStreamGainDb <= -36) {
      return `Gain output siaran sangat rendah (${this.currentStreamGainDb} dB) — naikkan penggeser Volume Siaran.`;
    }
    if (this.pttEnabled && !this.pttPressed) {
      return 'Mode PTT aktif — tahan tombol PTT untuk mengirim suara mikrofon.';
    }
    const primaryTrack = this.primaryStream?.getAudioTracks()[0];
    if (this.currentPrimaryMuted && this.currentAudioMode === 'none') {
      return 'Input mikrofon utama sedang dibisukan.';
    }
    if (
      this.currentAudioMode === 'file' &&
      (!this.deckAudioEl || this.deckAudioEl.paused) &&
      (this.currentPrimaryMuted || this.currentCrossfader >= 0.85)
    ) {
      return 'Web Deck belum diputar. Tekan Play pada Web Deck atau aktifkan mikrofon utama.';
    }
    if (primaryTrack && (primaryTrack.muted || primaryTrack.readyState !== 'live')) {
      return 'Mikrofon dibisukan oleh perangkat/OS (mis. saat aplikasi di latar belakang atau dipakai aplikasi lain).';
    }
    return 'Data siaran terkirim, tetapi sinyal audio sangat sunyi (< -65 dBFS). Mulai bicara, putar audio di Web Deck, atau cek mikrofon.';
  }

  async startBroadcast(args: StreamStartArgs): Promise<void> {
    await this.stopBroadcast(true);
    const attemptId = ++this.broadcastAttemptId;
    this.bytesSent = 0;
    this.startBackgroundKeepalive();
    const { server } = args;

    if (server.type === 'whip') {
      await this.startWhip(args, attemptId);
      return;
    }

    if (!server.host.trim()) {
      throw new Error('Alamat host server radio belum diisi.');
    }

    const preferred = args.relay.preferredPath;
    const canFailover =
      args.relay.autoFailover &&
      preferred === 'path1' &&
      Boolean(args.relay.path2Url.trim());

    try {
      await this.connectViaRelay(args, preferred, attemptId);
    } catch (err) {
      if (this.broadcastAttemptId !== attemptId) return;
      const code = (err as { code?: string })?.code;
      if (canFailover && isRelayFailoverError(code)) {
        this.callbacks.onLog('warn', 'Jalur 1 penuh atau tidak merespons. Otomatis beralih ke Jalur 2 (Backup)...');
        await this.connectViaRelay(args, 'path2', attemptId);
        return;
      }
      throw err;
    }
  }

  private async startWhip(args: StreamStartArgs, attemptId: number): Promise<void> {
    if (!this.whipDest) throw new Error('Audio engine belum siap.');
    this.callbacks.onStreamState({
      status: 'connecting',
      activePath: 'whip',
      activePathLabel: 'WebRTC WHIP (Langsung)',
      error: null,
    });
    const whip = new WhipPublisher();
    this.whip = whip;
    let disconnectTimer: number | null = null;
    const clearDisconnectTimer = () => {
      if (disconnectTimer !== null) {
        clearTimeout(disconnectTimer);
        disconnectTimer = null;
      }
    };
    const teardownFailed = (reason: string) => {
      clearDisconnectTimer();
      this.isStreaming = false;
      if (this.whipStatsTimer !== null) {
        clearInterval(this.whipStatsTimer);
        this.whipStatsTimer = null;
      }
      if (this.whip === whip) {
        this.whip = null;
      }
      void whip.stop();
      this.callbacks.onLog('error', reason);
      this.callbacks.onStreamState({ status: 'error', error: 'Koneksi WebRTC WHIP terputus.' });
    };
    try {
      const turnUrl = args.server.whipTurnUrl?.trim();
      await whip.start(this.whipDest.stream, {
        endpointUrl: args.server.whipUrl,
        bearerToken: args.server.whipToken,
        stereo: args.encoding.whipStereo,
        dtx: args.encoding.whipDtx,
        fec: args.encoding.whipFec,
        bitrateKbps: args.encoding.whipBitrateKbps,
        turnServer: turnUrl
          ? {
              url: turnUrl,
              username: args.server.whipTurnUsername?.trim() || undefined,
              credential: args.server.whipTurnCredential || undefined,
            }
          : undefined,
        onStateChange: (st) => {
          if (this.whip !== whip || this.broadcastAttemptId !== attemptId) return;
          if (st === 'connected') {
            clearDisconnectTimer();
            return;
          }
          if (st === 'failed') {
            teardownFailed('Koneksi WebRTC WHIP terputus (failed).');
            return;
          }
          if (st === 'disconnected' && disconnectTimer === null) {
            this.callbacks.onLog('warn', 'Sinyal WebRTC WHIP melemah, menunggu pemulihan hingga 5 detik...');
            disconnectTimer = window.setTimeout(() => {
              disconnectTimer = null;
              if (this.whip === whip && this.broadcastAttemptId === attemptId) {
                teardownFailed('Koneksi WebRTC WHIP terputus (disconnected).');
              }
            }, 5000);
          }
        },
      });
      if (this.broadcastAttemptId !== attemptId || this.whip !== whip) {
        clearDisconnectTimer();
        await whip.stop();
        return;
      }
      this.isStreaming = true;
      this.callbacks.onLog('success', 'Terhubung ke WebRTC WHIP (latensi rendah).');
      this.callbacks.onStreamState({
        status: 'live',
        activePath: 'whip',
        activePathLabel: 'WebRTC WHIP (Langsung)',
        bytesSent: 0,
        latencyMs: null,
        error: null,
      });
      this.whipStatsTimer = window.setInterval(async () => {
        if (!this.isStreaming || this.whip !== whip || this.broadcastAttemptId !== attemptId) {
          clearDisconnectTimer();
          return;
        }
        const s = await whip.getStatsSummary();
        if (!this.isStreaming || this.whip !== whip || this.broadcastAttemptId !== attemptId) return;
        this.bytesSent = s.bytesSent;
        this.callbacks.onStreamState({
          status: 'live',
          activePath: 'whip',
          activePathLabel: 'WebRTC WHIP (Langsung)',
          bytesSent: s.bytesSent,
          latencyMs: s.rttMs,
        });
      }, 1500);
    } catch (err) {
      clearDisconnectTimer();
      await whip.stop();
      if (this.whip === whip) this.whip = null;
      if (this.broadcastAttemptId !== attemptId) return;
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke WHIP.';
      this.callbacks.onStreamState({ status: 'error', error: msg });
      throw err;
    }
  }

  private async fetchDevWorkerTicket(worker: DevWorkerInfo): Promise<string> {
    if (!worker.requiresAuth) return '';
    try {
      const res = await fetchWithTimeout(
        '/api/relay/dev-ticket',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ index: worker.index }),
        },
        8_000,
      );
      if (!res.ok) {
        const e = new Error(`Gagal memperoleh tiket akses ${worker.label}.`) as Error & { code?: string };
        e.code = 'RELAY_UNREACHABLE';
        throw e;
      }
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const e = new Error(`Respons tiket akses ${worker.label} tidak valid.`) as Error & { code?: string };
        e.code = 'RELAY_UNREACHABLE';
        throw e;
      }
      const data = (await res.json()) as { ticket?: string };
      return data.ticket ?? '';
    } catch (err) {
      if ((err as { code?: string })?.code) throw err;
      const e = new Error(`Tidak dapat menghubungi server tiket untuk ${worker.label}.`) as Error & { code?: string };
      e.code = 'RELAY_UNREACHABLE';
      throw e;
    }
  }

  private async connectViaRelay(
    args: StreamStartArgs,
    pathChoice: RelayPathChoice,
    attemptId: number,
  ): Promise<void> {
    const { relay, relayServerConfig } = args;

    if (pathChoice === 'path2') {
      if (!relay.path2Url.trim()) {
        throw new Error('URL Cloudflare Worker Jalur 2 (Backup) belum diisi.');
      }
      await this.connectSingleRelayEndpoint(args, {
        pathChoice: 'path2',
        wsUrl: normalizeWsUrl(relay.path2Url),
        workerToken: relay.path2Token.trim(),
        pathLabel: relay.path2Label.trim() || 'Jalur 2 (Backup)',
        isCloudflareWorker: true,
        attemptId,
      });
      return;
    }

    const devWorkers: DevWorkerInfo[] =
      relayServerConfig.devWorkers && relayServerConfig.devWorkers.length > 0
        ? relayServerConfig.devWorkers
        : relayServerConfig.devWorkerConfigured && relayServerConfig.devWorkerWsUrl
          ? [
              {
                index: 0,
                label: relayServerConfig.devWorkerLabel || 'Jalur 1 (Utama)',
                wsUrl: relayServerConfig.devWorkerWsUrl,
                requiresAuth: relayServerConfig.devWorkerRequiresAuth,
              },
            ]
          : [];

    if (devWorkers.length === 0) {
      if (relayServerConfig.builtinRelayDisabled || relayServerConfig.builtinRelayAvailable === false) {
        const e = new Error(
          'Jalur 1 belum aktif pada hosting ini. Konfigurasikan DEV_WORKER_URL atau gunakan Jalur 2 (Worker pribadi).',
        ) as Error & { code?: string };
        e.code = 'RELAY_UNREACHABLE';
        throw e;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      await this.connectSingleRelayEndpoint(args, {
        pathChoice: 'path1',
        wsUrl: `${proto}//${window.location.host}/ws/relay`,
        workerToken: '',
        pathLabel: 'Jalur 1 (Relay Bawaan)',
        isCloudflareWorker: false,
        attemptId,
      });
      return;
    }

    let lastErr: unknown = null;
    for (let i = 0; i < devWorkers.length; i += 1) {
      if (this.broadcastAttemptId !== attemptId) return;
      const worker = devWorkers[i];
      const label = worker.label || `Jalur 1 (${i === 0 ? 'Utama' : `Cadangan ${i}`})`;
      try {
        const workerToken = await this.fetchDevWorkerTicket(worker);
        if (this.broadcastAttemptId !== attemptId) return;
        await this.connectSingleRelayEndpoint(args, {
          pathChoice: 'path1',
          wsUrl: worker.wsUrl,
          workerToken,
          pathLabel: label,
          isCloudflareWorker: true,
          attemptId,
        });
        return;
      } catch (err) {
        if (this.broadcastAttemptId !== attemptId) return;
        lastErr = err;
        const code = (err as { code?: string })?.code;
        const next = devWorkers[i + 1];
        if (next && isRelayFailoverError(code)) {
          const nextLabel = next.label || `Jalur 1 (Cadangan ${i + 1})`;
          this.callbacks.onLog('warn', `${label} penuh atau tidak merespons. Mencoba ${nextLabel}...`);
          continue;
        }
        throw err;
      }
    }
    throw lastErr ?? new Error('Gagal terhubung ke Jalur 1.');
  }

  private async connectSingleRelayEndpoint(
    args: StreamStartArgs,
    target: {
      pathChoice: RelayPathChoice;
      wsUrl: string;
      workerToken: string;
      pathLabel: string;
      isCloudflareWorker: boolean;
      attemptId: number;
    },
  ): Promise<void> {
    if (this.broadcastAttemptId !== target.attemptId) return;
    const { server, streamInfo, audio, encoding, relayServerConfig, tls } = args;
    const { pathChoice, wsUrl, workerToken, pathLabel, isCloudflareWorker } = target;

    this.callbacks.onStreamState({
      status: 'connecting',
      activePath: pathChoice,
      activePathLabel: pathLabel,
      error: null,
    });
    this.callbacks.onLog('info', `Menghubungkan ke ${server.host}:${server.port} via ${pathLabel}...`);

    const eff = resolveEffectiveStreamParams({
      pathChoice,
      isWhip: false,
      audio,
      encoding,
      policy: relayServerConfig.path1Policy ?? DEFAULT_PATH1_POLICY,
      isCloudflareWorker,
      hasFfmpeg: relayServerConfig.builtInRelay.hasFfmpeg,
    });

    if (eff.locked) {
      const adjusted =
        encoding.engine !== eff.engine ||
        encoding.codec !== eff.codec ||
        encoding.bitrate !== eff.bitrate ||
        encoding.bitrateMode !== eff.bitrateMode ||
        audio.sampleRate !== eff.sampleRate ||
        audio.channels !== eff.channels ||
        audio.bufferSize !== eff.bufferSize;
      if (adjusted) {
        this.callbacks.onLog(
          'info',
          `Profil aman Jalur 1 diterapkan: MP3 ${eff.bitrate} kbps ${eff.bitrateMode.toUpperCase()} · ${(eff.sampleRate / 1000).toFixed(1)} kHz · ${eff.channels === 1 ? 'Mono' : 'Stereo'} · buffer ${eff.bufferSize} (pengaturan pribadi Anda tetap tersimpan untuk Jalur 2).`,
        );
      }
    } else if (isCloudflareWorker && encoding.engine === 'server-ffmpeg') {
      this.callbacks.onLog('info', 'Cloudflare Worker memakai encoder MP3 di Web Worker browser untuk latensi rendah.');
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      let connectTimeout = 0;
      const failPending = (err: Error & { code?: string }) => {
        if (settled) return;
        clearTimeout(connectTimeout);
        settled = true;
        try { ws.close(); } catch {}
        if (this.ws === ws) this.ws = null;
        reject(err);
      };

      connectTimeout = window.setTimeout(() => {
        const e = new Error(`Waktu koneksi ke ${pathLabel} habis.`) as Error & { code?: string };
        e.code = 'RELAY_UNREACHABLE';
        failPending(e);
      }, 12_000);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        ws.send(
          JSON.stringify({
            type: 'connect',
            workerToken,
            host: server.host.trim(),
            port: server.port,
            protocol: server.type,
            icecastMethod: server.icecastMethod,
            mountpoint: server.mountpoint,
            username: server.username,
            password: server.password,
            shoutcastSid: server.shoutcastSid,
            tls: server.tls,
            ...(!isCloudflareWorker
              ? {
                  rejectUnauthorized: !tls.ignoreCertErrors,
                  customCa: tls.customCaPem || undefined,
                }
              : {}),
            streamInfo,
            encoding: {
              ...encoding,
              mode: eff.engine,
              codec: eff.codec,
              bitrate: eff.bitrate,
              bitrateMode: eff.bitrateMode,
              sampleRate: eff.sampleRate,
              channels: eff.channels,
            },
          }),
        );
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        if (typeof event.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.type === 'connected') {
          clearTimeout(connectTimeout);
          settled = true;
          let relayHost = '';
          try {
            relayHost = new URL(wsUrl).host;
          } catch {
            relayHost = wsUrl;
          }
          this.activeStreamEngine = eff.engine;
          this.activeRelayHost = relayHost;
          this.activeIsCloudflareWorker = isCloudflareWorker;
          this.configuredBufferSize = audio.bufferSize;
          this.streamConnectedTs = Date.now();
          this.streamSilentSince = 0;
          this.streamSilenceWarned = false;
          this.streamBytesWarned = false;
          this.streamUpstreamWarned = false;
          this.streamUpstreamConfirmed = false;
          this.lastReportedWorkerDrops = 0;
          this.droppedBatchCount = 0;
          this.lastDropWarnTs = 0;
          this.silenceHealthWarning = null;
          this.transportHealthWarning = null;
          this.lastHealthWarning = null;
          this.startBackgroundKeepalive();
          this.startStreamWorker(eff);
          this.isStreaming = true;
          const active = Number(msg.active ?? 0);
          const max = Number(msg.max ?? 0);
          const relayDetail = isCloudflareWorker && relayHost ? ` · ${relayHost}` : '';
          this.callbacks.onLog(
            'success',
            `On Air melalui ${pathLabel} (${eff.codec.toUpperCase()} ${eff.bitrate} kbps · ${(eff.sampleRate / 1000).toFixed(1)} kHz · ${eff.channels === 1 ? 'Mono' : 'Stereo'}${relayDetail}).`,
          );
          this.callbacks.onStreamState({
            status: 'live',
            activePath: pathChoice,
            activePathLabel: pathLabel,
            bytesSent: 0,
            latencyMs: null,
            error: null,
            healthWarning: null,
            slotInfo: max > 0 ? { active, max } : null,
          });
          const sendPing = () => {
            if (ws.readyState === WebSocket.OPEN) {
              const now = Date.now();
              if (now - this.lastPingSentTs < Math.max(1500, eff.pingIntervalMs * 0.6)) return;
              this.lastPingSentTs = now;
              ws.send(JSON.stringify({ type: 'ping', ts: now }));
            }
          };
          this.lastPingSentTs = 0;
          this.initialPingTimer = window.setTimeout(sendPing, 1500);
          this.earlyVerifyPingTimer = window.setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN && this.isStreaming && this.ws === ws) {
              this.lastPingSentTs = Date.now();
              ws.send(JSON.stringify({ type: 'ping', ts: this.lastPingSentTs }));
            }
          }, 4200);
          this.pingTimer = window.setInterval(sendPing, eff.pingIntervalMs);
          if (this.bytesWatchdogTimer !== null) {
            clearTimeout(this.bytesWatchdogTimer);
          }
          this.bytesWatchdogTimer = window.setTimeout(() => {
            this.bytesWatchdogTimer = null;
            if (!this.isStreaming || this.ws !== ws) return;
            if (this.bytesSent === 0) {
              void this.resumeIfSuspended();
              this.startBackgroundKeepalive();
              this.streamWorklet?.port.postMessage({
                type: 'config',
                bufferSize: eff.bufferSize,
                captureEnabled: true,
              });
              const warnMsg =
                this.ctx?.state === 'suspended'
                  ? 'Tidak ada data audio terkirim (0 B, audio tertahan sistem). Periksa izin mikrofon atau ketuk Audio Aktif.'
                  : 'Tidak ada data audio terkirim (0 B). Periksa izin mikrofon atau sumber audio.';
              if (!this.streamBytesWarned) {
                this.streamBytesWarned = true;
                this.callbacks.onLog('warn', warnMsg);
              }
              this.setTransportHealthWarning(warnMsg);
            }
          }, 4000);
          resolve();
          return;
        }

        if (msg.type === 'metadata_result') {
          const reqId = typeof msg.id === 'string' ? msg.id : '';
          if (!reqId || !this.pendingMetadataResolvers.has(reqId)) {
            return;
          }
          const pending = this.pendingMetadataResolvers.get(reqId);
          this.pendingMetadataResolvers.delete(reqId);
          if (pending) {
            clearTimeout(pending.timer);
            pending.resolve({
              ok: Boolean(msg.ok),
              status: typeof msg.status === 'number' ? msg.status : undefined,
              error: typeof msg.error === 'string' ? msg.error : undefined,
            });
          }
          return;
        }

        if (msg.type === 'stats_result') {
          const reqId = typeof msg.id === 'string' ? msg.id : '';
          if (!reqId || !this.pendingStatsResolvers.has(reqId)) {
            return;
          }
          const pending = this.pendingStatsResolvers.get(reqId);
          this.pendingStatsResolvers.delete(reqId);
          if (pending) {
            clearTimeout(pending.timer);
            pending.resolve({
              ok: Boolean(msg.ok),
              listeners: typeof msg.listeners === 'number' ? msg.listeners : null,
            });
          }
          return;
        }

        if (msg.type === 'pong') {
          if (!this.isStreaming) return;
          const rtt = typeof msg.ts === 'number' ? Math.max(0, Date.now() - msg.ts) : null;
          const hasServerBytes = typeof msg.bytesSent === 'number';
          const serverBytes = hasServerBytes ? (msg.bytesSent as number) : this.bytesSent;
          const workerDrops = typeof msg.droppedFrames === 'number' ? msg.droppedFrames : 0;
          const workerFramesIn = typeof msg.binaryFramesIn === 'number' ? msg.binaryFramesIn : null;
          const workerPendingBytes = typeof msg.pendingBytes === 'number' ? msg.pendingBytes : 0;
          const workerWriteErrors = typeof msg.writeErrors === 'number' ? msg.writeErrors : 0;
          if (hasServerBytes && serverBytes > 0) {
            if (!this.streamUpstreamConfirmed) {
              this.streamUpstreamConfirmed = true;
              this.callbacks.onLog(
                'info',
                `Relay terkonfirmasi meneruskan data audio ke server radio (${Math.round(serverBytes / 1024)} KB).`,
              );
            }
            if (this.streamUpstreamWarned) {
              this.streamUpstreamWarned = false;
              this.setTransportHealthWarning(null);
            }
          }
          if (workerDrops > this.lastReportedWorkerDrops) {
            this.lastReportedWorkerDrops = workerDrops;
            const dropWarn = `Server radio tujuan lambat menerima audio (${workerDrops} paket dilewati relay).`;
            this.callbacks.onLog('warn', dropWarn);
            this.setTransportHealthWarning(dropWarn);
          }
          const upstreamStalled = hasServerBytes && this.bytesSent > 16384 && serverBytes === 0;
          if (upstreamStalled && !this.streamUpstreamWarned) {
            this.streamUpstreamWarned = true;
            const relayHostLabel = this.activeRelayHost || pathLabel;
            let msgWarn: string;
            if (workerFramesIn === 0) {
              msgWarn = `Paket audio browser belum terbaca di Worker (${relayHostLabel}). Pastikan kode Worker terbaru sudah di-deploy dan cek koneksi WebSocket/proxy.`;
            } else if (workerWriteErrors > 0) {
              msgWarn = `Worker gagal menulis ke soket server radio (${workerWriteErrors} error). Cek port source SHOUTcast/Icecast atau firewall server.`;
            } else if (workerPendingBytes > 0 || workerDrops > 0) {
              msgWarn = `Data audio tertahan di antrean TCP Worker (tertunda ${Math.round(workerPendingBytes / 1024)} KB, dibuang ${workerDrops}). Server radio belum membaca aliran data pada port tujuan.`;
            } else {
              msgWarn = `Data audio belum diteruskan ke server radio oleh Worker (${relayHostLabel}, relay→server: 0 B). Cek port & protokol server tujuan.`;
            }
            this.callbacks.onLog('warn', msgWarn);
            this.setTransportHealthWarning(msgWarn);
          }
          const reportedBytes =
            upstreamStalled || (this.activeStreamEngine === 'server-ffmpeg' && hasServerBytes)
              ? serverBytes
              : Math.max(this.bytesSent, serverBytes);
          const active = Number(msg.active ?? 0);
          const max = Number(msg.max ?? 0);
          this.callbacks.onStreamState({
            status: 'live',
            activePath: pathChoice,
            activePathLabel: pathLabel,
            bytesSent: reportedBytes,
            latencyMs: rtt,
            slotInfo: max > 0 ? { active, max } : null,
          });
          return;
        }

        if (msg.type === 'error') {
          const message = String(msg.message ?? 'Koneksi relay bermasalah.');
          const code = String(msg.code ?? 'ERROR');
          if (!settled) {
            const e = new Error(message) as Error & { code?: string };
            e.code = code;
            failPending(e);
          } else {
            this.callbacks.onLog('error', message);
            this.teardownStreamTransport();
            this.callbacks.onStreamState({ status: 'error', error: message });
          }
        }
      };

      ws.onerror = () => {
        const e = new Error(`Tidak dapat menjangkau ${pathLabel}.`) as Error & { code?: string };
        e.code = 'RELAY_UNREACHABLE';
        failPending(e);
      };

      ws.onclose = (ev) => {
        clearTimeout(connectTimeout);
        if (!settled) {
          const e = new Error(ev.reason || `Koneksi ke ${pathLabel} ditutup.`) as Error & { code?: string };
          e.code = ev.code === 1013 ? 'CAPACITY_FULL' : 'CLOSED';
          failPending(e);
        } else if (this.isStreaming && this.ws === ws) {
          this.callbacks.onLog('warn', 'Koneksi relay terputus.');
          this.teardownStreamTransport();
          this.callbacks.onStreamState({ status: 'error', error: 'Koneksi relay terputus.' });
        }
      };
    });
  }

  private startStreamWorker(eff: EffectiveStreamParams): void {
    if (this.streamWorker) {
      this.streamWorker.terminate();
      this.streamWorker = null;
    }
    if (this.batchTimer !== null) {
      clearInterval(this.batchTimer);
      this.batchTimer = null;
    }
    this.pendingStreamChunks = [];
    this.pendingStreamBytes = 0;
    this.lastBytesEmitTs = Date.now();
    this.lastStreamFlushTs = Date.now();
    this.activeBufferSizeOverride = eff.locked ? eff.bufferSize : null;

    const worker = new Worker(new URL('./encoderWorker.ts', import.meta.url), { type: 'module' });
    this.streamWorker = worker;

    const maxFlushBytes = eff.locked ? 16_384 : 32_768;
    const flushBatch = () => {
      if (this.pendingStreamBytes === 0) return;
      let merged: Uint8Array<ArrayBuffer>;
      if (this.pendingStreamChunks.length === 1) {
        merged = this.pendingStreamChunks[0];
      } else {
        merged = new Uint8Array(this.pendingStreamBytes);
        let offset = 0;
        for (const chunk of this.pendingStreamChunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
      }
      this.pendingStreamChunks = [];
      this.pendingStreamBytes = 0;
      this.lastStreamFlushTs = Date.now();

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        // Backpressure guard: drop batch if socket send queue exceeds per-slot cap
        if (this.ws.bufferedAmount + merged.byteLength <= eff.maxPendingBytes) {
          this.ws.send(merged);
          this.bytesSent += merged.byteLength;
          if (this.streamBytesWarned && this.bytesSent > 0) {
            this.streamBytesWarned = false;
            if (!this.streamUpstreamWarned) {
              this.setTransportHealthWarning(null);
            }
          }
          if (this.activeStreamEngine !== 'server-ffmpeg' && !this.streamUpstreamWarned) {
            const now = Date.now();
            if (now - this.lastBytesEmitTs >= 1500) {
              this.lastBytesEmitTs = now;
              this.callbacks.onStreamState({ status: 'live', bytesSent: this.bytesSent });
            }
          }
        } else {
          this.droppedBatchCount += 1;
          const now = Date.now();
          if (this.droppedBatchCount === 1 || now - this.lastDropWarnTs >= 10_000) {
            this.lastDropWarnTs = now;
            const warnMsg = `Antrean kirim penuh: ${this.droppedBatchCount} paket audio dilewati karena koneksi melambat.`;
            this.callbacks.onLog('warn', warnMsg);
            this.setTransportHealthWarning(warnMsg);
          }
        }
      }
    };

    worker.onerror = (ev) => {
      if (this.streamWorker !== worker) return;
      const errMsg = `Encoder siaran bermasalah: ${ev.message || 'kesalahan Web Worker'}.`;
      this.callbacks.onLog('error', errMsg);
      this.teardownStreamTransport();
      this.callbacks.onStreamState({ status: 'error', error: errMsg });
    };

    worker.onmessage = (event) => {
      if (this.streamWorker !== worker) return;
      const msg = event.data;
      if (msg?.type === 'error') {
        const errMsg = String(msg.message || 'Encoder siaran mengalami kesalahan.');
        this.callbacks.onLog('error', errMsg);
        this.teardownStreamTransport();
        this.callbacks.onStreamState({ status: 'error', error: errMsg });
        return;
      }
      if (msg?.type === 'flushTick') {
        flushBatch();
        return;
      }
      if (msg?.type === 'pingTick') {
        if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isStreaming) {
          const now = Date.now();
          if (now - this.lastPingSentTs >= Math.max(1500, eff.pingIntervalMs * 0.6)) {
            this.lastPingSentTs = now;
            this.ws.send(JSON.stringify({ type: 'ping', ts: now }));
          }
        }
        return;
      }
      if (msg?.type === 'recycle') {
        this.forwardRecycle(this.streamWorklet, msg.left, msg.right);
        return;
      }
      if (msg?.type === 'chunk' && msg.data instanceof ArrayBuffer) {
        const u8 = new Uint8Array(msg.data);
        if (u8.byteLength === 0) return;
        if (this.pendingStreamBytes > 0 && this.pendingStreamBytes + u8.byteLength > maxFlushBytes) {
          flushBatch();
        }
        this.pendingStreamChunks.push(u8);
        this.pendingStreamBytes += u8.byteLength;
        if (
          this.pendingStreamBytes >= maxFlushBytes ||
          Date.now() - this.lastStreamFlushTs >= eff.batchMs
        ) {
          flushBatch();
        }
      }
    };

    this.batchTimer = window.setInterval(flushBatch, eff.batchMs);

    worker.postMessage({
      type: 'init',
      format: eff.engine === 'client-mp3' ? 'mp3' : 'pcm-s16le',
      inputSampleRate: this.ctx?.sampleRate ?? 44100,
      targetSampleRate: eff.sampleRate,
      channels: eff.channels,
      bitrate: eff.bitrate,
      batchMs: eff.batchMs,
      pingIntervalMs: eff.pingIntervalMs,
    });

    this.streamWorklet?.port.postMessage({
      type: 'config',
      bufferSize: eff.bufferSize,
      captureEnabled: true,
    });
  }

  canSendMetadataOverWs(): boolean {
    return Boolean(
      this.isStreaming &&
        this.activeIsCloudflareWorker &&
        this.ws &&
        this.ws.readyState === WebSocket.OPEN,
    );
  }

  sendMetadata(song: string): Promise<{ ok: boolean; unsupported?: boolean; status?: number; error?: string }> {
    const cleanSong = song.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 300);
    if (!cleanSong) {
      return Promise.resolve({ ok: false, error: 'Judul siaran kosong.' });
    }
    const ws = this.ws;
    if (!this.isStreaming || !this.activeIsCloudflareWorker || !ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, unsupported: true });
    }
    const id = `m${++this.metadataSeq}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pendingMetadataResolvers.delete(id);
        resolve({ ok: false, error: 'Waktu tunggu pembaruan judul lewat Worker habis.' });
      }, 8_000);
      this.pendingMetadataResolvers.set(id, { timer, resolve });
      try {
        ws.send(JSON.stringify({ type: 'metadata', id, song: cleanSong }));
      } catch {
        clearTimeout(timer);
        this.pendingMetadataResolvers.delete(id);
        resolve({ ok: false, unsupported: true, error: 'Gagal mengirim perintah judul lewat WebSocket.' });
      }
    });
  }

  canFetchStatsOverWs(): boolean {
    return Boolean(
      this.isStreaming &&
        this.activeIsCloudflareWorker &&
        !this.workerStatsUnsupported &&
        this.ws &&
        this.ws.readyState === WebSocket.OPEN,
    );
  }

  fetchListenerStats(opts?: {
    customStatsMount?: string;
  }): Promise<{ ok: boolean; unsupported?: boolean; listeners: number | null }> {
    const ws = this.ws;
    if (
      !this.isStreaming ||
      !this.activeIsCloudflareWorker ||
      this.workerStatsUnsupported ||
      !ws ||
      ws.readyState !== WebSocket.OPEN
    ) {
      return Promise.resolve({ ok: false, unsupported: true, listeners: null });
    }
    const id = `s${++this.metadataSeq}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pendingStatsResolvers.delete(id);
        this.workerStatsUnsupported = true;
        resolve({ ok: false, unsupported: true, listeners: null });
      }, 4_500);
      this.pendingStatsResolvers.set(id, { timer, resolve });
      try {
        ws.send(
          JSON.stringify({
            type: 'stats',
            id,
            customStatsMount: opts?.customStatsMount?.trim() || '',
          }),
        );
      } catch {
        clearTimeout(timer);
        this.pendingStatsResolvers.delete(id);
        resolve({ ok: false, unsupported: true, listeners: null });
      }
    });
  }

  private teardownStreamTransport(): void {
    this.isStreaming = false;
    this.activeIsCloudflareWorker = false;
    this.workerStatsUnsupported = false;
    this.activeRelayHost = '';
    this.silenceHealthWarning = null;
    this.transportHealthWarning = null;
    this.lastHealthWarning = null;
    this.streamBytesWarned = false;
    this.streamSilenceWarned = false;
    this.streamUpstreamWarned = false;
    this.streamUpstreamConfirmed = false;
    this.lastReportedWorkerDrops = 0;
    this.streamSilentSince = 0;
    this.droppedBatchCount = 0;
    this.lastDropWarnTs = 0;
    this.activeBufferSizeOverride = null;
    this.pendingStreamChunks = [];
    this.pendingStreamBytes = 0;
    if (this.pendingMetadataResolvers.size > 0) {
      for (const [, pending] of this.pendingMetadataResolvers) {
        clearTimeout(pending.timer);
        pending.resolve({ ok: false, unsupported: true, error: 'Koneksi relay ditutup.' } as {
          ok: boolean;
          status?: number;
          error?: string;
        });
      }
      this.pendingMetadataResolvers.clear();
    }
    if (this.pendingStatsResolvers.size > 0) {
      for (const [, pending] of this.pendingStatsResolvers) {
        clearTimeout(pending.timer);
        pending.resolve({ ok: false, unsupported: true, listeners: null });
      }
      this.pendingStatsResolvers.clear();
    }
    this.streamWorklet?.port.postMessage({
      type: 'config',
      captureEnabled: false,
      bufferSize: this.configuredBufferSize,
    });
    if (this.bytesWatchdogTimer !== null) {
      clearTimeout(this.bytesWatchdogTimer);
      this.bytesWatchdogTimer = null;
    }
    if (this.batchTimer !== null) {
      clearInterval(this.batchTimer);
      this.batchTimer = null;
    }
    if (this.initialPingTimer !== null) {
      clearTimeout(this.initialPingTimer);
      this.initialPingTimer = null;
    }
    if (this.earlyVerifyPingTimer !== null) {
      clearTimeout(this.earlyVerifyPingTimer);
      this.earlyVerifyPingTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.whipStatsTimer !== null) {
      clearInterval(this.whipStatsTimer);
      this.whipStatsTimer = null;
    }
    if (this.streamWorker) {
      this.streamWorker.terminate();
      this.streamWorker = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'disconnect' }));
        }
        this.ws.close(1000, 'Stopped');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.stopBackgroundKeepaliveIfIdle();
  }

  async stopBroadcast(silent = false): Promise<void> {
    this.broadcastAttemptId += 1;
    this.teardownStreamTransport();
    if (this.whip) {
      const whip = this.whip;
      this.whip = null;
      await whip.stop();
    }
    if (!silent) {
      this.callbacks.onLog('info', 'Siaran dihentikan.');
      this.callbacks.onStreamState({
        status: 'idle',
        activePath: null,
        activePathLabel: '',
        latencyMs: null,
        error: null,
        healthWarning: null,
      });
    }
  }

  private enqueueRecChunk(session: RecSession, blob: Blob, isMedia = false): void {
    if (blob.size <= 0) return;
    const hook = this.callbacks.onRecordDraftChunk;
    if (!hook) {
      if (isMedia) session.mediaChunks.push(blob);
      else session.chunks.push(blob);
      return;
    }
    const idx = session.chunkIndex;
    session.chunkIndex += 1;
    const snapshotBytes = session.bytes;
    // Selalu antrekan ke flushChain meski draftFailed agar urutan potongan tetap FIFO
    session.flushChain = session.flushChain.then(async () => {
      if (session.draftFailed) {
        if (isMedia) session.mediaChunks.push(blob);
        else session.chunks.push(blob);
        return;
      }
      try {
        await hook(session.id, idx, blob, snapshotBytes);
        session.persistedAny = true;
      } catch {
        session.draftFailed = true;
        if (isMedia) session.mediaChunks.push(blob);
        else session.chunks.push(blob);
        this.callbacks.onLog(
          'warn',
          'Penyimpanan bertahap rekaman terkendala; sisa audio ditahan sementara di memori.',
        );
      }
    });
  }

  private flushPendingRaw(session: RecSession): void {
    if (session.pendingRaw.length === 0) return;
    const blob = new Blob(session.pendingRaw);
    session.pendingRaw = [];
    session.pendingRawBytes = 0;
    session.lastFlushTs = Date.now();
    this.enqueueRecChunk(session, blob, false);
  }

  // Independent Local Recorder (WAV, MP3 via Worker, or WebM/Opus via MediaRecorder)
  private createRecSession(codec: RecCodec, bitrate: number, channels: 1 | 2): RecSession {
    const sampleRate = this.ctx?.sampleRate ?? 48000;
    const startedAt = Date.now();
    const id = `draft-${startedAt}-${Math.random().toString(36).slice(2, 8)}`;
    const session: RecSession = {
      id,
      codec,
      channels,
      sampleRate,
      startedAt,
      bytes: 0,
      chunks: [],
      pendingRaw: [],
      pendingRawBytes: 0,
      lastFlushTs: startedAt,
      chunkIndex: 0,
      persistedAny: false,
      draftFailed: false,
      flushChain: Promise.resolve(),
      worker: null,
      mediaRecorder: null,
      mediaChunks: [],
      warnedRam: false,
      finalized: false,
    };

    if (this.callbacks.onRecordDraftStart) {
      session.flushChain = Promise.resolve()
        .then(() =>
          this.callbacks.onRecordDraftStart?.({
            id,
            codec,
            channels,
            sampleRate,
            startedAt,
          }),
        )
        .catch(() => {
          session.draftFailed = true;
        });
    }

    const FLUSH_BYTES = 512 * 1024; // 512 KB per incremental Dexie slice
    const FLUSH_INTERVAL_MS = 2000;
    const WAV_SIZE_WARN = 500 * 1024 * 1024;

    if (codec === 'webm-opus') {
      if (!this.recMediaDest || !isWebmRecordingSupported()) {
        throw new Error('Format rekaman WebM/Opus tidak didukung oleh browser ini. Pilih MP3 atau WAV.');
      }
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      let mr: MediaRecorder;
      try {
        mr = new MediaRecorder(this.recMediaDest.stream, {
          mimeType: mime,
          audioBitsPerSecond: bitrate * 1000,
        });
      } catch {
        throw new Error('Gagal memulai perekam WebM/Opus pada browser ini. Pilih MP3 atau WAV.');
      }
      session.mediaRecorder = mr;
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) {
          session.bytes += e.data.size;
          this.enqueueRecChunk(session, e.data, true);
          if (this.activeRecSession === session) {
            this.callbacks.onRecordProgress(session.bytes);
          }
        }
      };
      mr.onerror = () => {
        const msg = 'Perekam WebM/Opus mengalami kesalahan dan dihentikan.';
        this.callbacks.onLog('error', msg);
        this.callbacks.onRecordError?.(msg);
        if (this.activeRecSession === session) {
          void this.stopRecording();
        }
      };
      try {
        mr.start(2000);
      } catch {
        session.mediaRecorder = null;
        throw new Error('Gagal memulai sesi rekaman WebM/Opus. Pilih MP3 atau WAV.');
      }
      return session;
    }

    const worker = new Worker(new URL('./encoderWorker.ts', import.meta.url), { type: 'module' });
    session.worker = worker;
    const handleRecWorkerFatal = (rawMsg: string) => {
      if (session.finalized || session.worker !== worker) return;
      const msg = rawMsg || 'Encoder rekaman mengalami kesalahan dan dihentikan.';
      this.callbacks.onLog('error', msg);
      this.callbacks.onRecordError?.(msg);
      if (this.activeRecSession === session) {
        void this.stopRecording();
      }
    };
    worker.onerror = (ev) => {
      handleRecWorkerFatal(`Encoder rekaman bermasalah: ${ev.message || 'kesalahan Web Worker'}.`);
    };
    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg?.type === 'error') {
        handleRecWorkerFatal(String(msg.message || 'Gagal memproses audio rekaman.'));
        return;
      }
      if (msg?.type === 'recycle') {
        this.forwardRecycle(this.recordWorklet, msg.left, msg.right);
        return;
      }
      if (msg?.type === 'chunk' && msg.data instanceof ArrayBuffer) {
        const u8 = new Uint8Array(msg.data);
        session.pendingRaw.push(u8);
        session.pendingRawBytes += u8.byteLength;
        session.bytes += u8.byteLength;

        if (
          session.pendingRawBytes >= FLUSH_BYTES ||
          (session.pendingRawBytes > 0 && Date.now() - session.lastFlushTs >= FLUSH_INTERVAL_MS)
        ) {
          this.flushPendingRaw(session);
        }

        if (codec === 'wav' && !session.warnedRam && session.bytes >= WAV_SIZE_WARN) {
          session.warnedRam = true;
          this.callbacks.onLog(
            'warn',
            'Rekaman WAV sudah melebihi 500 MB. Untuk sesi panjang, gunakan MP3/WebM-Opus atau aktifkan pemisahan file otomatis.',
          );
        }

        if (this.activeRecSession === session) {
          this.callbacks.onRecordProgress(session.bytes);
        }
      }
    };
    worker.postMessage({
      type: 'init',
      format: codec === 'mp3' ? 'mp3' : 'pcm-s16le',
      inputSampleRate: sampleRate,
      targetSampleRate: sampleRate,
      channels,
      bitrate,
    });
    return session;
  }

  private finalizeRecSession(session: RecSession): Promise<void> {
    if (session.finalized) return Promise.resolve();
    session.finalized = true;
    const durationSec = Math.max(1, (Date.now() - session.startedAt) / 1000);
    const meta = { sampleRate: session.sampleRate, channels: session.channels };

    const task = (async () => {
      if (session.mediaRecorder) {
        const mr = session.mediaRecorder;
        session.mediaRecorder = null;
        await new Promise<void>((resolve) => {
          const timeout = window.setTimeout(resolve, 1500);
          mr.onstop = () => {
            clearTimeout(timeout);
            resolve();
          };
          try {
            if (mr.state !== 'inactive') mr.stop();
            else {
              clearTimeout(timeout);
              resolve();
            }
          } catch {
            clearTimeout(timeout);
            resolve();
          }
        });
        await session.flushChain;
        if (session.persistedAny) {
          const tail = session.mediaChunks.length > 0 ? new Blob(session.mediaChunks) : null;
          session.mediaChunks = [];
          this.callbacks.onRecordFinalized(tail, session.codec, durationSec, session.id, meta);
          return;
        }
        const blob = new Blob(session.mediaChunks, { type: 'audio/webm;codecs=opus' });
        session.mediaChunks = [];
        this.callbacks.onRecordFinalized(blob, session.codec, durationSec, undefined, meta);
        return;
      }

      if (session.worker) {
        const worker = session.worker;
        session.worker = null;
        await new Promise<void>((resolve) => {
          const timeout = window.setTimeout(resolve, 3000);
          const prev = worker.onmessage;
          worker.onmessage = (ev) => {
            prev?.call(worker, ev);
            if (ev.data?.type === 'flushed') {
              clearTimeout(timeout);
              resolve();
            }
          };
          try {
            worker.postMessage({ type: 'flush' });
          } catch {
            clearTimeout(timeout);
            resolve();
          }
        });
        worker.terminate();
      }

      this.flushPendingRaw(session);
      await session.flushChain;

      if (session.persistedAny) {
        const tail = session.chunks.length > 0 ? new Blob(session.chunks) : null;
        session.chunks = [];
        this.callbacks.onRecordFinalized(tail, session.codec, durationSec, session.id, meta);
        return;
      }

      const blob =
        session.codec === 'wav'
          ? buildWavBlob(session.chunks, session.sampleRate, session.channels)
          : new Blob(session.chunks, { type: 'audio/mpeg' });
      session.chunks = [];
      this.callbacks.onRecordFinalized(blob, session.codec, durationSec, undefined, meta);
    })().finally(() => {
      this.pendingRecFinalizations.delete(task);
    });

    this.pendingRecFinalizations.add(task);
    return task;
  }

  startRecording(codec: RecCodec, bitrate: number, channels: 1 | 2): boolean {
    if (this.isRecording || !this.ctx) return false;
    let session: RecSession;
    try {
      session = this.createRecSession(codec, bitrate, channels);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memulai rekaman.';
      this.callbacks.onLog('error', msg);
      this.callbacks.onRecordError?.(msg);
      return false;
    }
    this.isRecording = true;
    this.activeRecSession = session;
    this.startBackgroundKeepalive();
    if (session.worker) {
      this.recordWorklet?.port.postMessage({ type: 'config', captureEnabled: true });
    }
    this.callbacks.onLog(
      'info',
      codec === 'webm-opus'
        ? `Rekaman dimulai (WebM/Opus ${bitrate} kbps).`
        : `Rekaman dimulai (${codec.toUpperCase()}${codec === 'mp3' ? ` ${bitrate} kbps` : ' 16-bit PCM'}).`,
    );
    return true;
  }

  async stopRecording(): Promise<void> {
    if (!this.isRecording) return;
    this.isRecording = false;
    const session = this.activeRecSession;
    this.activeRecSession = null;
    if (session?.worker && this.recordWorklet) {
      this.drainingRecWorker = session.worker;
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          const idx = this.recordFlushResolvers.indexOf(done);
          if (idx >= 0) this.recordFlushResolvers.splice(idx, 1);
          resolve();
        }, 120);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        this.recordFlushResolvers.push(done);
        this.recordWorklet?.port.postMessage({ type: 'config', captureEnabled: false, ackFlush: true });
      });
      this.drainingRecWorker = null;
    } else {
      this.recordWorklet?.port.postMessage({ type: 'config', captureEnabled: false });
    }
    this.stopBackgroundKeepaliveIfIdle();
    if (session) {
      await this.finalizeRecSession(session);
    }
  }

  async splitRecording(codec: RecCodec, bitrate: number, channels: 1 | 2): Promise<void> {
    if (!this.isRecording || !this.ctx) return;
    const prevSession = this.activeRecSession;
    let nextSession: RecSession;
    try {
      nextSession = this.createRecSession(codec, bitrate, channels);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memisah file rekaman.';
      this.callbacks.onLog('error', msg);
      this.callbacks.onRecordError?.(msg);
      return;
    }
    // Swap immediately so live PCM keeps flowing into the new file without dropping audio
    this.activeRecSession = nextSession;
    if (nextSession.worker) {
      this.recordWorklet?.port.postMessage({ type: 'config', captureEnabled: true });
      this.callbacks.onRecordProgress(0);
      this.callbacks.onLog('info', 'File rekaman dipisah tanpa jeda dan dilanjutkan ke berkas baru.');
      if (prevSession) {
        void this.finalizeRecSession(prevSession);
      }
      return;
    }

    // Switching from worker-backed WAV/MP3 to WebM/Opus: drain partial worklet samples into prevSession first
    if (prevSession?.worker && this.recordWorklet) {
      this.drainingRecWorker = prevSession.worker;
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          const idx = this.recordFlushResolvers.indexOf(done);
          if (idx >= 0) this.recordFlushResolvers.splice(idx, 1);
          resolve();
        }, 120);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        this.recordFlushResolvers.push(done);
        this.recordWorklet?.port.postMessage({ type: 'config', captureEnabled: false, ackFlush: true });
      });
      if (this.drainingRecWorker === prevSession.worker) {
        this.drainingRecWorker = null;
      }
    } else {
      this.recordWorklet?.port.postMessage({ type: 'config', captureEnabled: false });
    }
    this.callbacks.onRecordProgress(0);
    this.callbacks.onLog('info', 'File rekaman dipisah tanpa jeda dan dilanjutkan ke berkas baru.');
    if (prevSession) {
      void this.finalizeRecSession(prevSession);
    }
  }

  async dispose(): Promise<void> {
    await this.stopBroadcast(true);
    if (this.isRecording) await this.stopRecording();
    this.stopBackgroundKeepaliveIfIdle();
    if (this.keepaliveAudioEl) {
      this.keepaliveAudioEl.srcObject = null;
      this.keepaliveAudioEl = null;
    }
    if (this.pendingRecFinalizations.size > 0) {
      await Promise.allSettled([...this.pendingRecFinalizations]);
    }
    this.stopAllSoundboardPads();
    this.decodedPadCache.clear();
    this.primaryStream?.getTracks().forEach((t) => t.stop());
    this.secondaryStream?.getTracks().forEach((t) => t.stop());
    if (this.deckObjectUrl) URL.revokeObjectURL(this.deckObjectUrl);
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.onstatechange = null;
      await this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.initialized = false;
    this.ctxSampleRateRetried = false;
  }
}
