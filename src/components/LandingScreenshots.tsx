import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Disc3,
  Download,
  Lock,
  Mic,
  MoreHorizontal,
  Play,
  Radio,
  RotateCcw,
  Server,
  Sliders,
  Trash2,
} from 'lucide-react';
import {
  createDefaultConfig,
  DEFAULT_PATH1_POLICY,
  EQ_PRESETS,
} from '../types/broadcast';
import type {
  ConnectionState,
  DspSettings,
  MeterSnapshot,
  RelayServerConfig,
  ServerProfile,
  ShawtConfig,
} from '../types/broadcast';
import { BroadcastDeck } from './BroadcastDeck';
import { DspTab } from './DspTab';
import { ToggleSwitch } from './ui/Controls';

function createDemoConfig(): ShawtConfig {
  const base = createDefaultConfig();
  const sampleServer: ServerProfile = {
    id: 'demo-icecast',
    name: 'Radio Komunitas FM',
    type: 'icecast',
    host: 'stream.radiokita.id',
    port: 8000,
    password: '',
    username: 'source',
    mountpoint: '/live',
    shoutcastSid: 1,
    icecastMethod: 'PUT',
    tls: true,
    whipUrl: '',
    whipToken: '',
    customStatsUrl: '',
    customStatsMount: '',
  };
  return {
    ...base,
    servers: [sampleServer],
    activeServerId: sampleServer.id,
    audio: {
      ...base.audio,
      secondaryMode: 'file',
      crossfader: -0.15,
      pttEnabled: true,
    },
    dsp: {
      ...base.dsp,
      eqEnabled: true,
      eqPreset: 'Suara Penyiar',
      eqGains: [...EQ_PRESETS['Suara Penyiar']],
      compressorEnabled: true,
      highPassEnabled: true,
      limiterEnabled: true,
    },
    misc: {
      ...base.misc,
      showVuMeter: true,
      vuStyle: 'led',
      vuPeakHold: true,
      confirmBeforeStop: false,
    },
  };
}

const DEMO_RELAY_SERVER_CONFIG: RelayServerConfig = {
  devWorkerConfigured: true,
  devWorkerWsUrl: 'wss://relay.shawtlive.workers.dev/ws',
  devWorkerLabel: 'Jalur Utama',
  devWorkerRequiresAuth: true,
  builtinRelayDisabled: true,
  builtinRelayAvailable: false,
  path1Policy: DEFAULT_PATH1_POLICY,
  builtInRelay: { active: 4, max: 20, hasFfmpeg: false },
};

const DEMO_SOUNDBOARD_PADS = [
  { id: 'pad-1', label: 'Intro', mimeType: 'audio/mpeg', sizeBytes: 184320, updatedAt: 1 },
  { id: 'pad-2', label: 'Jingle', mimeType: 'audio/mpeg', sizeBytes: 98304, updatedAt: 2 },
  { id: 'pad-3', label: 'Applause', mimeType: 'audio/mpeg', sizeBytes: 142000, updatedAt: 3 },
];

function useSimulatedMeter(active: boolean, muted: boolean) {
  const meterRef = useRef<MeterSnapshot>({
    peakL: -96,
    peakR: -96,
    rmsL: -96,
    rmsR: -96,
    holdL: -96,
    holdR: -96,
    clipL: false,
    clipR: false,
    gainReductionDb: 0,
    signalSec: 0,
    silenceSec: 0,
    hasSignal: false,
  });

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let raf = 0;
    let holdL = -16;
    let holdR = -14;
    let t = 0;

    const writeQuiet = () => {
      meterRef.current = {
        ...meterRef.current,
        peakL: -96,
        peakR: -96,
        rmsL: -96,
        rmsR: -96,
        holdL: -96,
        holdR: -96,
        gainReductionDb: 0,
        hasSignal: false,
      };
    };

    const writeSteady = () => {
      meterRef.current = {
        ...meterRef.current,
        peakL: -13.4,
        peakR: -11.8,
        rmsL: -18.5,
        rmsR: -17.2,
        holdL: -7.5,
        holdR: -6.8,
        gainReductionDb: 3.2,
        hasSignal: true,
      };
    };

    if (!active || muted) {
      writeQuiet();
      return;
    }

    if (prefersReduced) {
      writeSteady();
      return;
    }

    let running = !document.hidden;
    const step = () => {
      if (!running) return;
      t += 0.085;
      const waveL = Math.sin(t * 1.9) * 5.2 + Math.sin(t * 4.7) * 3.1 + Math.cos(t * 8.3) * 1.4;
      const waveR = Math.sin(t * 1.85 + 0.4) * 5.0 + Math.cos(t * 4.1) * 3.0 + Math.sin(t * 7.6) * 1.6;
      const peakL = Math.max(-44, Math.min(-2.2, -13.5 + waveL));
      const peakR = Math.max(-44, Math.min(-2.0, -13.0 + waveR));
      holdL = Math.max(peakL, holdL - 0.14);
      holdR = Math.max(peakR, holdR - 0.14);
      const gr = Math.max(0.4, Math.min(9.5, 3.2 + Math.sin(t * 2.4) * 2.4 + Math.cos(t * 5.1) * 1.0));
      meterRef.current = {
        peakL,
        peakR,
        rmsL: peakL - 5.5,
        rmsR: peakR - 5.5,
        holdL,
        holdR,
        clipL: false,
        clipR: false,
        gainReductionDb: gr,
        signalSec: 120,
        silenceSec: 0,
        hasSignal: true,
      };
      raf = requestAnimationFrame(step);
    };

    const onVisibility = () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        raf = requestAnimationFrame(step);
      }
    };

    if (running) raf = requestAnimationFrame(step);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, muted]);

  return meterRef;
}

export function LiveDeckScreenshot({
  compact = false,
  showMobileNav = false,
}: {
  compact?: boolean;
  showMobileNav?: boolean;
}) {
  const [config, setConfig] = useState<ShawtConfig>(() => createDemoConfig());
  const [connectionState, setConnectionState] = useState<ConnectionState>('live');
  const [streamElapsedSec, setStreamElapsedSec] = useState(2538); // 00:42:18
  const [isRecording, setIsRecording] = useState(false);
  const [recElapsedSec, setRecElapsedSec] = useState(0);
  const [masterMuted, setMasterMuted] = useState(false);
  const [talkoverActive, setTalkoverActive] = useState(false);
  const [pttPressed, setPttPressed] = useState(false);
  const [currentSong, setCurrentSong] = useState('Efek Rumah Kaca - Desember');
  const [playingPads, setPlayingPads] = useState<Set<string>>(() => new Set());
  const meterRef = useSimulatedMeter(connectionState === 'live', masterMuted);

  useEffect(() => {
    if (connectionState !== 'live' && !isRecording) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      if (connectionState === 'live') setStreamElapsedSec((s) => s + 1);
      if (isRecording) setRecElapsedSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [connectionState, isRecording]);

  const activeServer = config.servers[0] ?? null;

  const deck = (
    <BroadcastDeck
      config={config}
      activeServer={activeServer}
      relayServerConfig={DEMO_RELAY_SERVER_CONFIG}
      connectionState={connectionState}
      connectionError={null}
      activePath="path1"
      activePathLabel="Jalur 1 · Jalur Utama"
      streamElapsedSec={connectionState === 'live' ? streamElapsedSec : 0}
      bytesSent={connectionState === 'live' ? streamElapsedSec * 8000 : 0}
      latencyMs={connectionState === 'live' ? 142 : null}
      listeners={connectionState === 'live' ? 38 : null}
      isRecording={isRecording}
      recElapsedSec={recElapsedSec}
      recBytes={recElapsedSec * 16000}
      armed={true}
      masterMuted={masterMuted}
      currentSong={currentSong}
      currentRawSong={currentSong}
      meterRef={meterRef}
      reconnectCountdown={null}
      onArmAudio={() => {}}
      onStartBroadcast={() => setConnectionState('live')}
      onStopBroadcast={() => setConnectionState('idle')}
      onToggleRecord={() => {
        setIsRecording((prev) => {
          if (prev) setRecElapsedSec(0);
          return !prev;
        });
      }}
      onSplitRecord={() => setRecElapsedSec(0)}
      onToggleMasterMute={() => setMasterMuted((m) => !m)}
      onChangeStreamGain={(db) =>
        setConfig((prev) => ({ ...prev, dsp: { ...prev.dsp, streamGainDb: db } }))
      }
      onChangeCrossfader={(val) =>
        setConfig((prev) => ({ ...prev, audio: { ...prev.audio, crossfader: val } }))
      }
      onTogglePrimaryMute={() =>
        setConfig((prev) => ({
          ...prev,
          audio: { ...prev.audio, primaryMuted: !prev.audio.primaryMuted },
        }))
      }
      onToggleSecondaryMute={() =>
        setConfig((prev) => ({
          ...prev,
          audio: { ...prev.audio, secondaryMuted: !prev.audio.secondaryMuted },
        }))
      }
      onSendSong={(title) => setCurrentSong(title)}
      onNavigate={() => {}}
      talkoverActive={talkoverActive}
      onToggleTalkover={() => setTalkoverActive((v) => !v)}
      pttPressed={pttPressed}
      onPttChange={setPttPressed}
      soundboardPads={compact ? [] : DEMO_SOUNDBOARD_PADS}
      playingPadIds={playingPads}
      onTriggerSoundboardPad={(padId) => {
        setPlayingPads((prev) => {
          const next = new Set(prev);
          if (next.has(padId)) next.delete(padId);
          else next.add(padId);
          return next;
        });
      }}
    />
  );

  if (showMobileNav) {
    const mobileNavItems = [
      { id: 'console', label: 'Siaran', icon: Radio, active: true },
      { id: 'connections', label: 'Koneksi', icon: Server, active: false },
      { id: 'audio', label: 'Audio', icon: isRecording ? Disc3 : Mic, active: false },
      { id: 'dsp', label: 'DSP', icon: Sliders, active: false },
      { id: 'more', label: 'Lainnya', icon: MoreHorizontal, active: false },
    ];
    return (
      <div className="mx-auto w-full max-w-[390px] overflow-hidden rounded-[2rem] border border-white/[0.12] bg-[#0B0C0E] shadow-2xl">
        <div className="flex h-12 items-center justify-between border-b border-white/[0.07] bg-[#0B0C0E] px-4">
          <span className="font-display text-base font-bold tracking-tight text-[#F9FAFB]">
            ShawtLive
          </span>
          <span className="rounded-lg border border-white/[0.1] bg-[#1A1D22] px-3 py-1 text-[11px] font-semibold text-[#D1D5DB]">
            Audio Aktif
          </span>
        </div>
        <div className="p-3">{deck}</div>
        <div className="grid grid-cols-5 h-14 items-center border-t border-white/[0.08] bg-[#0B0C0E]/95">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.id}
                className={`flex flex-col items-center justify-center gap-0.5 ${
                  item.active ? 'text-[#E5483F]' : 'text-[#8B92A0]'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span className="text-[10px] font-medium leading-none">{item.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0C0E] shadow-2xl">
      <div className="flex h-10 items-center justify-between border-b border-white/[0.07] bg-[#101216] px-4">
        <span className="font-display text-xs font-semibold text-[#E5E7EB]">ShawtLive</span>
        <span className="font-mono-num text-[11px] text-[#8B92A0]">
          {connectionState === 'live' ? 'On Air · Pratinjau Interaktif' : 'Siap Siaran · Pratinjau Interaktif'}
        </span>
      </div>
      <div className="p-3 sm:p-4">{deck}</div>
    </div>
  );
}

export function LiveDspScreenshot() {
  const [dsp, setDsp] = useState<DspSettings>(() => createDemoConfig().dsp);
  const meterRef = useSimulatedMeter(true, false);

  return (
    <div className="w-full overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0C0E] shadow-2xl">
      <div className="flex h-11 items-center justify-between border-b border-white/[0.07] bg-[#101216] px-4">
        <span className="font-display text-xs font-semibold text-[#E5E7EB]">ShawtLive · DSP</span>
        <span className="text-[11px] text-[#8B92A0]">EQ 10 Pita · Kompresor · Limiter</span>
      </div>
      <div className="max-h-[600px] overflow-y-auto p-4 sm:p-6 bg-[#131518]">
        <DspTab
          dsp={dsp}
          meterRef={meterRef}
          onChange={(patch) => setDsp((prev) => ({ ...prev, ...patch }))}
        />
      </div>
    </div>
  );
}

export function RelayScreenshot() {
  const [preferred, setPreferred] = useState<'path1' | 'path2'>('path1');
  const [failover, setFailover] = useState(true);

  const servers = [
    {
      name: 'Radio Komunitas FM',
      detail: 'Icecast 2 · stream.radiokita.id:8000/live',
      active: true,
    },
    {
      name: 'Relay Utama SHOUTcast',
      detail: 'SHOUTcast v2 · sc.radiokita.id:8020 · SID 1',
      active: false,
    },
    {
      name: 'Studio Low-Latency',
      detail: 'WebRTC WHIP · Opus 48 kHz Stereo',
      active: false,
    },
  ];

  return (
    <div className="w-full overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0C0E] shadow-2xl">
      <div className="flex h-11 items-center justify-between border-b border-white/[0.07] bg-[#101216] px-4">
        <span className="font-display text-xs font-semibold text-[#E5E7EB]">
          ShawtLive · Koneksi &amp; Jalur Relay
        </span>
        <span className="text-[11px] text-[#8B92A0]">Multi-Profil &amp; Jalur Ganda</span>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 p-4 sm:p-6 bg-[#131518]">
        {/* Daftar profil server */}
        <div className="lg:col-span-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F3F4F6]">Profil Server Radio</h3>
            <p className="mt-0.5 text-xs text-[#8B92A0]">
              Berpindah cepat antara Icecast, SHOUTcast, Radio.co, dan WebRTC WHIP.
            </p>
          </div>
          <div className="divide-y divide-white/[0.07] rounded-xl border border-white/[0.08] bg-[#0D0F12] overflow-hidden">
            {servers.map((srv) => (
              <div
                key={srv.name}
                className="flex items-center justify-between gap-3 px-3.5 py-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#F3F4F6] truncate">{srv.name}</div>
                  <div className="mt-0.5 font-mono-num text-[11px] text-[#8B92A0] truncate">
                    {srv.detail}
                  </div>
                </div>
                {srv.active ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4ADE80] whitespace-nowrap shrink-0">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Aktif</span>
                  </span>
                ) : (
                  <span className="text-[11px] text-[#6F7682] whitespace-nowrap shrink-0">
                    Siaga
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Jalur pengiriman ganda */}
        <div className="lg:col-span-7 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F3F4F6]">Jalur Pengiriman Ganda</h3>
            <p className="mt-0.5 text-xs text-[#8B92A0]">
              Pilih jalur utama atau cadangan pribadi dengan perpindahan otomatis saat gangguan.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setPreferred('path1')}
              className={`rounded-xl border p-4 text-left transition-colors ${
                preferred === 'path1'
                  ? 'border-[#E5483F]/60 bg-[#1B1415]'
                  : 'border-white/[0.08] bg-[#0D0F12] hover:bg-[#14171D]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F9FAFB]">Jalur 1 · Jalur Utama</span>
                <Lock className="h-3.5 w-3.5 text-[#9CA3AF]" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xs text-[#9CA3AF] leading-relaxed">
                MP3 CBR 32–64 kbps · 44.1 kHz Mono. Mendukung hingga dua Worker bawaan atau relay server.
              </p>
              <p className="mt-2 font-mono-num text-[11px] text-[#D1D5DB]">
                Slot aktif: 4 / 20
              </p>
            </button>

            <button
              type="button"
              onClick={() => setPreferred('path2')}
              className={`rounded-xl border p-4 text-left transition-colors ${
                preferred === 'path2'
                  ? 'border-[#E5483F]/60 bg-[#1B1415]'
                  : 'border-white/[0.08] bg-[#0D0F12] hover:bg-[#14171D]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F9FAFB]">Jalur 2 · Worker Pribadi</span>
                <Radio className="h-3.5 w-3.5 text-[#9CA3AF]" aria-hidden="true" />
              </div>
              <p className="mt-1.5 text-xs text-[#9CA3AF] leading-relaxed">
                Bitrate bebas sesuai kebutuhan (hingga 320 kbps). Pasang gratis dengan panduan dari browser.
              </p>
              <p className="mt-2 font-mono-num text-[11px] text-[#4ADE80]">
                Terhubung · siap dipakai
              </p>
            </button>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#0D0F12] px-4 py-1">
            <ToggleSwitch
              checked={failover}
              onChange={setFailover}
              label="Berpindah otomatis ke jalur cadangan saat koneksi gagal"
              description="Menjaga siaran tetap tersambung bila jalur utama penuh atau tidak terjangkau."
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export function RecordingScreenshot() {
  const sampleFiles = [
    {
      name: 'ShawtLive_2026-12-18_20-00_001.mp3',
      meta: 'MP3 192 kbps · 48.0 kHz Stereo · 00:45:12',
      size: '62,1 MB',
    },
    {
      name: 'ShawtLive_2026-12-17_21-30_002.wav',
      meta: 'WAV PCM · 48.0 kHz Stereo · 00:18:04',
      size: '198,6 MB',
    },
    {
      name: 'ShawtLive_2026-12-16_19-15_001.webm',
      meta: 'WebM Opus · 128 kbps · 00:32:48',
      size: '30,4 MB',
    },
  ];

  return (
    <div className="w-full overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0C0E] shadow-2xl">
      <div className="flex h-11 items-center justify-between border-b border-white/[0.07] bg-[#101216] px-4">
        <span className="font-display text-xs font-semibold text-[#E5E7EB]">
          ShawtLive · Rekaman Lokal
        </span>
        <span className="text-[11px] text-[#8B92A0]">WAV · MP3 · WebM Opus</span>
      </div>
      <div className="space-y-4 p-4 sm:p-6 bg-[#131518]">
        {/* Pemulihan draf otomatis */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F59E0B]/35 bg-[#1F1A10] px-4 py-3 text-xs text-[#FDE68A]">
          <div className="flex items-center gap-2.5">
            <RotateCcw className="h-4 w-4 shrink-0 text-[#FBBF24]" aria-hidden="true" />
            <span>Draf rekaman tersimpan bertahap dan dapat dipulihkan jika tab tertutup mendadak.</span>
          </div>
          <span className="font-semibold text-[#FCD34D]">Pulihkan</span>
        </div>

        {/* Bar penyimpanan lokal */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0D0F12] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[#E5E7EB]">Penyimpanan Lokal Perangkat (IndexedDB)</span>
            <span className="font-mono-num text-[#9CA3AF]">291,1 MB terpakai · 14,8 GB tersedia</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#23272F]">
            <div className="h-full w-[14%] rounded-full bg-[#E5483F]" />
          </div>
          <p className="text-[11px] text-[#8B92A0]">
            Mendukung pemisahan file otomatis per durasi atau tepat pergantian jam penuh tanpa jeda.
          </p>
        </div>

        {/* Daftar rekaman */}
        <div className="divide-y divide-white/[0.07] rounded-xl border border-white/[0.08] bg-[#0D0F12] overflow-hidden">
          {sampleFiles.map((file) => (
            <div
              key={file.name}
              className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#F3F4F6] truncate">{file.name}</div>
                <div className="mt-0.5 font-mono-num text-[11px] text-[#8B92A0]">
                  {file.meta} · {file.size}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[#9CA3AF]">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1A1D22]">
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1A1D22]">
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1A1D22]">
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
