import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Disc3,
  Mic,
  MoreHorizontal,
  Radio,
  RotateCcw,
  Server,
  Sliders,
} from 'lucide-react';
import { ShawtAudioEngine } from './audio/audioEngine';
import type { DeckTrack } from './components/AudioTab';
import { BroadcastDeck } from './components/BroadcastDeck';
import type { ConnectionsSubTab } from './components/ConnectionsTab';
import type { MoreSubTab } from './components/MoreTab';
import { OnboardingCard } from './components/OnboardingCard';
import { OfflineIndicator, PWAInstallButton, PWAUpdateBanner } from './components/PWAControls';
import { SegmentedControl } from './components/ui/Controls';
import { useBroadcastGuards } from './hooks/useBroadcastGuards';
import { APP_LINKS, APP_NAME, APP_VERSION } from './data/appInfo';
import { createDefaultConfig, DEFAULT_PATH1_POLICY } from './types/broadcast';
import type {
  ConnectionState,
  LogEntry,
  MeterSnapshot,
  MidiAction,
  RecCodec,
  RelayPathChoice,
  RelayServerConfig,
  SavedRecording,
  ShawtConfig,
} from './types/broadcast';
import {
  exportButtRc,
  exportJsonConfig,
  formatRecordingFilename,
  importButtRcOrJson,
  recCodecExtension,
  recCodecMime,
  summarizeConfig,
  triggerDownload,
} from './utils/config';
import {
  decryptConfigText,
  encryptConfigText,
  isEncryptedConfigText,
} from './utils/configCrypto';
import {
  appendRecordingDraftChunk,
  assembleRecordingDraftBlob,
  clearAllRecordings,
  commitRecordingDraft,
  deleteRecording,
  deleteSoundboardPad,
  discardRecordingDraft,
  flushPendingConfigSave,
  getRecordingBlob,
  getSoundboardPadBlob,
  isQuotaExceededError,
  listRecordings,
  listRecoverableDrafts,
  listSoundboardPads,
  loadConfigFromDb,
  renameRecording,
  renameSoundboardPad,
  saveRecordingBlob,
  saveSoundboardPad,
  scheduleSaveConfig,
  startRecordingDraft,
  type RecordingDraft,
  type SoundboardPadMeta,
} from './utils/localDb';
import {
  getActiveRadioName,
  needsSessionPing,
  sendAppOpenPing,
  subscribeNativeResume,
} from './utils/telemetry';

const AudioTab = lazy(() => import('./components/AudioTab').then((m) => ({ default: m.AudioTab })));
const ConnectionsTab = lazy(() => import('./components/ConnectionsTab').then((m) => ({ default: m.ConnectionsTab })));
const DspTab = lazy(() => import('./components/DspTab').then((m) => ({ default: m.DspTab })));
const MoreTab = lazy(() => import('./components/MoreTab').then((m) => ({ default: m.MoreTab })));
const RecordingTab = lazy(() => import('./components/RecordingTab').then((m) => ({ default: m.RecordingTab })));

type MainTab = 'console' | 'connections' | 'audio' | 'dsp' | 'record' | 'more';

const INITIAL_METER: MeterSnapshot = {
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
};

const INITIAL_RELAY_CFG: RelayServerConfig = {
  devWorkerConfigured: false,
  devWorkerWsUrl: null,
  devWorkerLabel: 'Jalur Utama',
  devWorkerRequiresAuth: false,
  path1Policy: DEFAULT_PATH1_POLICY,
  builtInRelay: { active: 0, max: 20, hasFfmpeg: false },
};

interface FileHandleLike {
  name: string;
  getFile: () => Promise<File>;
}

interface DirHandleLike {
  name: string;
  getFileHandle: (name: string, opts: { create: boolean }) => Promise<{
    createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
  }>;
}

interface MidiInputLike {
  id: string;
  name?: string | null;
  onmidimessage: ((e: { data: Uint8Array | null }) => void) | null;
}

interface MidiAccessLike {
  inputs: ReadonlyMap<string, MidiInputLike>;
  onstatechange: (() => void) | null;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isDesktop;
}

export default function App() {
  const isDesktop = useIsDesktop();
  const [config, setConfig] = useState<ShawtConfig>(() => createDefaultConfig());
  const initialConfigRef = useRef(config);
  const lastHydratedConfigRef = useRef<ShawtConfig | null>(null);
  const quotaWarnedRef = useRef(false);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [storageRefreshToken, setStorageRefreshToken] = useState(0);
  const configRef = useRef(config);
  configRef.current = config;

  // On desktop left deck is always visible, so default right panel to 'connections'; on mobile show 'console'
  const [mobileTab, setMobileTab] = useState<MainTab>('console');
  const [desktopTab, setDesktopTab] = useState<Exclude<MainTab, 'console'>>('connections');
  const [connectionsSub, setConnectionsSub] = useState<ConnectionsSubTab>('servers');
  const [audioSub, setAudioSub] = useState<'setup' | 'record'>('setup');
  const [moreSub, setMoreSub] = useState<MoreSubTab>('misc');

  const [relayServerConfig, setRelayServerConfig] = useState<RelayServerConfig>(INITIAL_RELAY_CFG);
  const [relayConfigLoaded, setRelayConfigLoaded] = useState(false);
  const [activeSlotInfo, setActiveSlotInfo] = useState<{ active: number; max: number } | null>(null);

  const [armed, setArmed] = useState(false);
  const [masterMuted, setMasterMuted] = useState(false);
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [deckTrackName, setDeckTrackName] = useState('');
  const [deckQueue, setDeckQueue] = useState<DeckTrack[]>([]);
  const [deckActiveIndex, setDeckActiveIndex] = useState(-1);
  const [deckLoopQueue, setDeckLoopQueue] = useState(false);
  const deckQueueRef = useRef(deckQueue);
  deckQueueRef.current = deckQueue;
  const deckActiveIndexRef = useRef(deckActiveIndex);
  deckActiveIndexRef.current = deckActiveIndex;
  const deckLoopQueueRef = useRef(deckLoopQueue);
  deckLoopQueueRef.current = deckLoopQueue;

  const [talkoverActive, setTalkoverActive] = useState(false);
  const talkoverActiveRef = useRef(talkoverActive);
  talkoverActiveRef.current = talkoverActive;
  const [pttPressed, setPttPressed] = useState(false);
  const pttPressedRef = useRef(pttPressed);
  pttPressedRef.current = pttPressed;

  const [soundboardPads, setSoundboardPads] = useState<SoundboardPadMeta[]>([]);
  const soundboardPadsRef = useRef(soundboardPads);
  soundboardPadsRef.current = soundboardPads;
  const [playingPadIds, setPlayingPadIds] = useState<Set<string>>(() => new Set());
  const playingPadIdsRef = useRef(playingPadIds);
  playingPadIdsRef.current = playingPadIds;

  const [pendingEncryptedImport, setPendingEncryptedImport] = useState<{
    filename: string;
    content: string;
  } | null>(null);
  const [encryptedImportError, setEncryptedImportError] = useState<string | null>(null);
  const [encryptedImportBusy, setEncryptedImportBusy] = useState(false);

  const [connectionState, setConnectionState] = useState<ConnectionState>('idle');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [activePath, setActivePath] = useState<RelayPathChoice | 'whip' | null>(null);
  const [activePathLabel, setActivePathLabel] = useState('');
  const [streamElapsedSec, setStreamElapsedSec] = useState(0);
  const [bytesSent, setBytesSent] = useState(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [listeners, setListeners] = useState<number | null>(null);
  const [reconnectCountdown, setReconnectCountdown] = useState<number | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recElapsedSec, setRecElapsedSec] = useState(0);
  const [recBytes, setRecBytes] = useState(0);
  const [recordings, setRecordings] = useState<SavedRecording[]>([]);
  const [recoverableDrafts, setRecoverableDrafts] = useState<RecordingDraft[]>([]);
  const recoveringDraftIdsRef = useRef<Set<string>>(new Set());
  const [saveDirName, setSaveDirName] = useState('');
  const saveDirRef = useRef<DirHandleLike | null>(null);
  const recIndexRef = useRef(1);

  const [currentSong, setCurrentSong] = useState('');
  const [songFileName, setSongFileName] = useState('');
  const songFileHandleRef = useRef<FileHandleLike | null>(null);
  const lastAutoSongRef = useRef('');
  const songDelayTimerRef = useRef<number | null>(null);

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // MIDI
  const midiSupported = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
  const [midiInputs, setMidiInputs] = useState<Array<{ id: string; name: string }>>([]);
  const [learningAction, setLearningAction] = useState<MidiAction | null>(null);
  const learningActionRef = useRef<MidiAction | null>(null);
  learningActionRef.current = learningAction;
  const midiAccessRef = useRef<MidiAccessLike | null>(null);

  const meterRef = useRef<MeterSnapshot>({ ...INITIAL_METER });
  const engineRef = useRef<ShawtAudioEngine | null>(null);
  const userStoppedRef = useRef(false);
  const wasLiveRef = useRef(false);
  const didStartupConnectRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const streamStartTsRef = useRef<number>(0);
  const recStartTsRef = useRef<number>(0);
  const recSegmentStartTsRef = useRef<number>(0);
  const lastHourBoundaryRef = useRef<number>(Math.floor(Date.now() / 3_600_000));
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const isRecordingRef = useRef(isRecording);
  isRecordingRef.current = isRecording;
  const connectionStateRef = useRef(connectionState);
  connectionStateRef.current = connectionState;

  const activeServer = config.servers.find((s) => s.id === config.activeServerId) ?? null;
  const activeStreamInfo =
    config.streamInfos.find((i) => i.id === config.activeStreamInfoId) ?? config.streamInfos[0];
  const activeRadioName = getActiveRadioName(activeStreamInfo?.name, activeServer?.name);
  const telemetryRadioName = config.misc.shareRadioNameInTelemetry ? activeRadioName : '';
  const activeRadioNameRef = useRef(telemetryRadioName);
  activeRadioNameRef.current = telemetryRadioName;

  const isLive = connectionState === 'live';
  const isBusy = connectionState === 'connecting' || connectionState === 'reconnecting';
  const updateBlocked = isLive || isBusy || isRecording;
  const { otherTabOpen, otherTabLive } = useBroadcastGuards({
    isLive,
    isBusy,
    isRecording,
    title: currentSong,
    stationName: activeStreamInfo?.name || activeServer?.name || APP_NAME,
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const addLog = useCallback((level: LogEntry['level'], message: string) => {
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: Date.now(),
      level,
      message,
    };
    setLogs((prev) => [entry, ...prev].slice(0, 250));
  }, []);

  // Hydrate config from Dexie (migrating legacy localStorage automatically on first boot)
  useEffect(() => {
    let cancelled = false;
    void loadConfigFromDb()
      .then((result) => {
        if (cancelled) return;
        if (configRef.current === initialConfigRef.current) {
          lastHydratedConfigRef.current = result.config;
          configRef.current = result.config;
          setConfig(result.config);
          engineRef.current?.applyAudioSettings(result.config.audio);
          engineRef.current?.applyDspSettings(result.config.dsp);
        }
        if (result.migratedFromLegacy) {
          setStorageRefreshToken((n) => n + 1);
          addLog('info', 'Konfigurasi lama berhasil dipindahkan ke penyimpanan lokal baru.');
        }
        if (result.storageBlocked) {
          addLog('warn', 'Penyimpanan IndexedDB dibatasi browser; menggunakan mode cadangan terbatas.');
        }
      })
      .finally(() => {
        if (!cancelled) setConfigLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [addLog]);

  // Apply screen scale & persist config to Dexie (only after hydration completes)
  useEffect(() => {
    document.documentElement.style.setProperty('--shawt-scale', String(config.misc.screenScale));
    if (!configLoaded) return;
    if (config === lastHydratedConfigRef.current) {
      lastHydratedConfigRef.current = null;
      return;
    }
    scheduleSaveConfig(config, (err) => {
      if (isQuotaExceededError(err) && !quotaWarnedRef.current) {
        quotaWarnedRef.current = true;
        addLog('error', 'Penyimpanan lokal penuh; sebagian perubahan konfigurasi gagal disimpan.');
        showToast('Penyimpanan lokal penuh');
      }
    });
  }, [addLog, config, configLoaded, showToast]);

  // Flush any debounced config write when leaving or hiding the page
  useEffect(() => {
    const flush = () => {
      void flushPendingConfigSave();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Anonymous 1x session-open telemetry ping (waits for Dexie config so radio_name is accurate)
  useEffect(() => {
    if (!configLoaded) return;
    const triggerIfNeeded = () => {
      if (needsSessionPing()) {
        void sendAppOpenPing(activeRadioNameRef.current);
      }
    };
    const timer = window.setTimeout(triggerIfNeeded, 2500);
    const onOnline = () => triggerIfNeeded();
    const onVisible = () => {
      if (document.visibilityState === 'visible') triggerIfNeeded();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const unsubscribeNative = subscribeNativeResume(triggerIfNeeded);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribeNative();
    };
  }, [configLoaded]);

  const refreshRelayConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/relay/config');
      if (res.ok) {
        const data = (await res.json()) as Partial<RelayServerConfig>;
        setRelayServerConfig((prev) => ({
          ...prev,
          ...data,
          path1Policy: {
            ...DEFAULT_PATH1_POLICY,
            ...(data.path1Policy ?? {}),
          },
          builtInRelay: {
            ...prev.builtInRelay,
            ...(data.builtInRelay ?? {}),
          },
        }));
      }
    } catch {
      // ignore offline probe
    } finally {
      setRelayConfigLoaded(true);
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setInputDevices(list.filter((d) => d.kind === 'audioinput'));
      setOutputDevices(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // ignore
    }
  }, []);

  const refreshRecordings = useCallback(async () => {
    const rows = await listRecordings();
    setRecordings(rows);
  }, []);

  const refreshDrafts = useCallback(async () => {
    const activeId = engineRef.current?.getActiveRecordDraftId();
    const exclude = activeId ? new Set([activeId]) : undefined;
    const rows = await listRecoverableDrafts(exclude);
    setRecoverableDrafts(rows);
  }, []);

  const refreshSoundboard = useCallback(async () => {
    const rows = await listSoundboardPads();
    setSoundboardPads(rows);
  }, []);

  useEffect(() => {
    refreshRelayConfig();
    refreshDevices();
    refreshRecordings();
    refreshDrafts();
    refreshSoundboard();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    };
  }, [refreshDevices, refreshDrafts, refreshRecordings, refreshRelayConfig, refreshSoundboard]);

  useEffect(() => {
    const onOfflineReady = () => {
      addLog('info', 'Cache offline aktif — aplikasi siap dibuka penuh tanpa internet.');
      showToast('ShawtLive siap dibuka secara offline');
    };
    const onOnline = () => {
      addLog('info', 'Koneksi internet kembali tersambung.');
      void refreshRelayConfig();
    };
    window.addEventListener('shawtlive:offline-ready', onOfflineReady);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('shawtlive:offline-ready', onOfflineReady);
      window.removeEventListener('online', onOnline);
    };
  }, [addLog, refreshRelayConfig, showToast]);

  const sendSongImmediate = useCallback(
    async (rawTitle: string) => {
      const cfg = configRef.current;
      const srv = cfg.servers.find((s) => s.id === cfg.activeServerId);
      const formatted = `${cfg.stream.songPrefix}${rawTitle}${cfg.stream.songSuffix}`.trim();
      if (!formatted) return;
      setCurrentSong(formatted);
      setConfig((prev) => {
        const dedup = [rawTitle, ...prev.stream.songHistory.filter((t) => t !== rawTitle)].slice(0, 12);
        return { ...prev, stream: { ...prev.stream, songHistory: dedup } };
      });
      if (!srv || srv.type === 'whip' || !srv.host.trim() || !navigator.onLine) {
        addLog('info', `Judul lokal diperbarui: ${formatted}`);
        return;
      }
      try {
        const res = await fetch('/api/metadata', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            protocol: srv.type,
            host: srv.host,
            port: srv.port,
            tls: srv.tls,
            mountpoint: srv.mountpoint,
            username: srv.username,
            password: srv.password,
            shoutcastSid: srv.shoutcastSid,
            rejectUnauthorized: !cfg.tls.ignoreCertErrors,
            customCa: cfg.tls.customCaPem || undefined,
            song: formatted,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (data.ok) {
          addLog('success', `Judul lagu terkirim: ${formatted}`);
          showToast('Judul lagu diperbarui');
        } else {
          addLog('warn', data.error || 'Gagal memperbarui judul lagu di server.');
        }
      } catch {
        addLog('warn', 'Gagal menghubungi server untuk memperbarui judul lagu.');
      }
    },
    [addLog, showToast],
  );

  const handleSendSong = useCallback(
    (title: string) => {
      const delaySec = configRef.current.stream.songDelaySec;
      if (songDelayTimerRef.current !== null) {
        clearTimeout(songDelayTimerRef.current);
        songDelayTimerRef.current = null;
      }
      if (delaySec > 0) {
        addLog('info', `Judul "${title}" dijadwalkan terkirim dalam ${delaySec} detik.`);
        songDelayTimerRef.current = window.setTimeout(() => {
          sendSongImmediate(title);
        }, delaySec * 1000);
      } else {
        sendSongImmediate(title);
      }
    },
    [addLog, sendSongImmediate],
  );

  const handleRecordFinalized = useCallback(
    async (
      blob: Blob | null,
      codec: RecCodec,
      durationSec: number,
      draftId?: string,
      recMeta?: { sampleRate: number; channels: 1 | 2 },
    ) => {
      const cfg = configRef.current;
      const finalBlob = draftId
        ? await assembleRecordingDraftBlob(
            draftId,
            {
              codec,
              sampleRate: recMeta?.sampleRate ?? cfg.audio.sampleRate ?? 48000,
              channels: recMeta?.channels ?? cfg.recording.channels ?? 2,
            },
            blob,
          ).catch(() => blob)
        : blob;

      if (!finalBlob || finalBlob.size === 0) {
        if (draftId) {
          void discardRecordingDraft(draftId).then(refreshDrafts).catch(() => {});
        }
        return;
      }

      const filename = formatRecordingFilename(cfg.recording.filenameTemplate, recIndexRef.current, codec);
      recIndexRef.current += 1;

      if (saveDirRef.current) {
        try {
          const fh = await saveDirRef.current.getFileHandle(filename, { create: true });
          const writable = await fh.createWritable();
          await writable.write(finalBlob);
          await writable.close();
          addLog('success', `Rekaman disimpan ke folder: ${filename}`);
        } catch {
          addLog('warn', 'Gagal menulis ke folder langsung; menyimpan di penyimpanan browser.');
        }
      }

      const meta: SavedRecording = {
        id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        filename,
        mimeType: recCodecMime(codec),
        sizeBytes: finalBlob.size,
        durationSec,
        createdAt: Date.now(),
        codec,
      };
      try {
        if (draftId) {
          await commitRecordingDraft(draftId, meta, finalBlob);
        } else {
          await saveRecordingBlob(meta, finalBlob);
        }
        await Promise.all([refreshRecordings(), refreshDrafts()]);
        setStorageRefreshToken((n) => n + 1);
        addLog('success', `Rekaman selesai: ${filename}`);
        showToast(`Rekaman tersimpan: ${filename}`);
      } catch (err) {
        setStorageRefreshToken((n) => n + 1);
        addLog(
          'error',
          isQuotaExceededError(err)
            ? 'Penyimpanan lokal penuh. Mengunduh rekaman langsung...'
            : 'Gagal menyimpan ke penyimpanan lokal. Mengunduh rekaman langsung...',
        );
        triggerDownload(finalBlob, filename);
        if (draftId) {
          void discardRecordingDraft(draftId)
            .then(refreshDrafts)
            .catch(() => {});
        }
      }
    },
    [addLog, refreshDrafts, refreshRecordings, showToast],
  );

  const handleRecoverDraft = useCallback(
    async (draft: RecordingDraft) => {
      if (recoveringDraftIdsRef.current.has(draft.id)) return;
      recoveringDraftIdsRef.current.add(draft.id);
      try {
        const blob = await assembleRecordingDraftBlob(draft.id, {
          codec: draft.codec,
          sampleRate: draft.sampleRate,
          channels: draft.channels,
        });
        if (!blob || blob.size === 0) {
          await discardRecordingDraft(draft.id).catch(() => {});
          await refreshDrafts();
          showToast('Draf rekaman kosong dan telah dibersihkan.');
          return;
        }
        const d = new Date(draft.startedAt);
        const pad = (n: number) => String(n).padStart(2, '0');
        const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
        const filename = `rec_pulih_${stamp}.${recCodecExtension(draft.codec)}`;
        const durationSec =
          draft.codec === 'wav' && draft.sampleRate > 0 && draft.channels > 0
            ? Math.max(0, (blob.size - 44) / (draft.sampleRate * draft.channels * 2))
            : Math.max(1, Math.round((draft.updatedAt - draft.startedAt) / 1000));

        const meta: SavedRecording = {
          id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          filename,
          mimeType: recCodecMime(draft.codec),
          sizeBytes: blob.size,
          durationSec,
          createdAt: draft.startedAt,
          codec: draft.codec,
        };
        try {
          await commitRecordingDraft(draft.id, meta, blob);
          await Promise.all([refreshRecordings(), refreshDrafts()]);
          setStorageRefreshToken((n) => n + 1);
          addLog('success', `Draf rekaman dipulihkan: ${filename}`);
          showToast(`Rekaman dipulihkan: ${filename}`);
        } catch (err) {
          triggerDownload(blob, filename);
          await discardRecordingDraft(draft.id).catch(() => {});
          await refreshDrafts();
          setStorageRefreshToken((n) => n + 1);
          addLog(
            'warn',
            isQuotaExceededError(err)
              ? `Penyimpanan penuh saat memulihkan; ${filename} diunduh langsung.`
              : `Draf dipulihkan dan diunduh langsung sebagai ${filename}.`,
          );
          showToast(`Diunduh langsung: ${filename}`);
        }
      } finally {
        recoveringDraftIdsRef.current.delete(draft.id);
      }
    },
    [addLog, refreshDrafts, refreshRecordings, showToast],
  );

  const handleDiscardDraft = useCallback(
    async (draftId: string) => {
      await discardRecordingDraft(draftId).catch(() => {});
      await refreshDrafts();
      setStorageRefreshToken((n) => n + 1);
      showToast('Draf rekaman dibuang');
    },
    [refreshDrafts, showToast],
  );

  const handleRenameRecording = useCallback(
    async (id: string, nextName: string) => {
      const updated = await renameRecording(id, nextName);
      if (updated) {
        await refreshRecordings();
        showToast(`Nama diubah ke ${updated.filename}`);
      } else {
        showToast('Nama file tidak valid');
      }
    },
    [refreshRecordings, showToast],
  );

  const handleClearAllRecordings = useCallback(async () => {
    await clearAllRecordings();
    await refreshRecordings();
    setStorageRefreshToken((n) => n + 1);
    quotaWarnedRef.current = false;
    addLog('info', 'Seluruh rekaman tersimpan telah dihapus.');
    showToast('Semua rekaman dihapus');
  }, [addLog, refreshRecordings, showToast]);

  const handleDeckTrackEndedRef = useRef<() => void>(() => {});

  // Initialize engine singleton
  const getEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = new ShawtAudioEngine({
        onMeter: (snap) => {
          meterRef.current = snap;
        },
        onLog: addLog,
        onStreamState: (st) => {
          setConnectionState(st.status);
          if (st.activePath !== undefined) setActivePath(st.activePath);
          if (st.activePathLabel !== undefined) setActivePathLabel(st.activePathLabel);
          if (st.bytesSent !== undefined) setBytesSent(st.bytesSent);
          if (st.latencyMs !== undefined) setLatencyMs(st.latencyMs);
          if (st.error !== undefined) setConnectionError(st.error);
          if (st.slotInfo !== undefined) setActiveSlotInfo(st.slotInfo);
        },
        onRecordProgress: (b) => setRecBytes(b),
        onRecordDraftStart: (draft) => startRecordingDraft(draft),
        onRecordDraftChunk: (draftId, index, chunkBlob, totalBytes) =>
          appendRecordingDraftChunk(draftId, index, chunkBlob, totalBytes),
        onRecordFinalized: handleRecordFinalized,
        onDeckTrackLoaded: (name) => {
          setDeckTrackName(name);
        },
        onDeckTrackName: (name) => {
          setDeckTrackName(name);
          if (configRef.current.stream.songUpdateFromDeck && connectionStateRef.current === 'live') {
            handleSendSong(name);
          }
        },
        onDeckTrackEnded: () => handleDeckTrackEndedRef.current(),
      });
    }
    return engineRef.current;
  }, [addLog, handleRecordFinalized, handleSendSong]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
      if (songDelayTimerRef.current !== null) clearTimeout(songDelayTimerRef.current);
      if (reconnectTimerRef.current !== null) clearInterval(reconnectTimerRef.current);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      engineRef.current?.dispose();
    };
  }, []);

  const ensureArmed = useCallback(async (): Promise<boolean> => {
    const engine = getEngine();
    try {
      await engine.ensureInitialized(configRef.current, true);
      engine.setTalkover(talkoverActiveRef.current);
      engine.setPttActive(pttPressedRef.current);
      setArmed(true);
      await refreshDevices();
      return true;
    } catch (err) {
      // Allow arming without mic if user uses local file / test tone / display audio
      if (configRef.current.audio.secondaryMode !== 'none') {
        try {
          await engine.ensureInitialized(configRef.current, false);
          engine.setTalkover(talkoverActiveRef.current);
          engine.setPttActive(pttPressedRef.current);
          setArmed(true);
          return true;
        } catch {
          // fall through
        }
      }
      const msg = err instanceof Error ? err.message : 'Gagal mengaktifkan audio.';
      setConnectionError(msg);
      showToast(msg);
      return false;
    }
  }, [getEngine, refreshDevices, showToast]);

  const clearReconnect = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearInterval(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setReconnectCountdown(null);
  }, []);

  const startRecordNow = useCallback(async () => {
    const ok = await ensureArmed();
    if (!ok) return;
    const cfg = configRef.current;
    getEngine().startRecording(cfg.recording.codec, cfg.recording.bitrate, cfg.recording.channels);
    const now = Date.now();
    recStartTsRef.current = now;
    recSegmentStartTsRef.current = now;
    lastHourBoundaryRef.current = Math.floor(now / 3_600_000);
    setRecElapsedSec(0);
    setRecBytes(0);
    setIsRecording(true);
  }, [ensureArmed, getEngine]);

  const stopRecordNow = useCallback(async () => {
    if (!isRecordingRef.current) return;
    setIsRecording(false);
    setRecElapsedSec(0);
    await getEngine().stopRecording();
  }, [getEngine]);

  const handleToggleRecord = useCallback(() => {
    if (isRecordingRef.current) {
      stopRecordNow();
    } else {
      startRecordNow();
    }
  }, [startRecordNow, stopRecordNow]);

  const handleSplitRecord = useCallback(async () => {
    if (!isRecordingRef.current) return;
    const cfg = configRef.current;
    recSegmentStartTsRef.current = Date.now();
    await getEngine().splitRecording(cfg.recording.codec, cfg.recording.bitrate, cfg.recording.channels);
  }, [getEngine]);

  const startBroadcastRef = useRef<(isReconnect?: boolean) => Promise<void>>(async () => {});

  const scheduleReconnect = useCallback(() => {
    const cfg = configRef.current;
    if (userStoppedRef.current || !cfg.stream.autoReconnect || !wasLiveRef.current) return;
    if (cfg.stream.maxReconnectAttempts > 0 && reconnectAttemptsRef.current >= cfg.stream.maxReconnectAttempts) {
      wasLiveRef.current = false;
      addLog('error', 'Batas percobaan sambung ulang otomatis tercapai.');
      return;
    }
    clearReconnect();
    reconnectAttemptsRef.current += 1;
    let remaining = Math.max(2, cfg.stream.reconnectDelaySec);
    setConnectionState('reconnecting');
    setReconnectCountdown(remaining);
    addLog('warn', `Mencoba sambung ulang #${reconnectAttemptsRef.current} dalam ${remaining} detik...`);
    reconnectTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearReconnect();
        void startBroadcastRef.current(true);
      } else {
        setReconnectCountdown(remaining);
      }
    }, 1000);
  }, [addLog, clearReconnect]);

  const handleStartBroadcast = useCallback(async (isReconnect = false) => {
    clearReconnect();
    userStoppedRef.current = false;
    if (!isReconnect) {
      wasLiveRef.current = false;
      reconnectAttemptsRef.current = 0;
    }
    setConnectionError(null);

    if (!navigator.onLine) {
      const msg = 'Perangkat sedang offline. Sambungkan internet untuk mulai siaran (rekaman lokal tetap bisa digunakan).';
      setConnectionState('error');
      setConnectionError(msg);
      addLog('warn', msg);
      return;
    }

    const cfg = configRef.current;
    const srv = cfg.servers.find((s) => s.id === cfg.activeServerId);
    if (!srv) {
      setConnectionError('Tambahkan dan pilih server radio terlebih dahulu di menu Koneksi → Server.');
      setMobileTab('connections');
      setDesktopTab('connections');
      setConnectionsSub('servers');
      return;
    }

    const ok = await ensureArmed();
    if (!ok) {
      if (isReconnect) setConnectionState('error');
      return;
    }

    const info = cfg.streamInfos.find((i) => i.id === cfg.activeStreamInfoId) ?? cfg.streamInfos[0];
    try {
      await getEngine().startBroadcast({
        server: srv,
        streamInfo: info,
        audio: cfg.audio,
        encoding: cfg.encoding,
        relay: cfg.relay,
        relayServerConfig,
        tls: cfg.tls,
      });
      wasLiveRef.current = true;
      reconnectAttemptsRef.current = 0;
      streamStartTsRef.current = Date.now();
      setStreamElapsedSec(0);
      setBytesSent(0);
      if (cfg.recording.autoStartOnConnect && !isRecordingRef.current) {
        startRecordNow();
      }
      refreshRelayConfig();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memulai siaran.';
      setConnectionState('error');
      setConnectionError(msg);
      addLog('error', msg);
    }
  }, [addLog, clearReconnect, ensureArmed, getEngine, refreshRelayConfig, relayServerConfig, startRecordNow]);

  startBroadcastRef.current = handleStartBroadcast;

  // Optional auto-connect at startup (once after both Dexie config & relay config load)
  useEffect(() => {
    if (!configLoaded || !relayConfigLoaded || didStartupConnectRef.current) return;
    didStartupConnectRef.current = true;
    const cfg = configRef.current;
    if (cfg.stream.connectAtStartup && cfg.servers.some((s) => s.id === cfg.activeServerId)) {
      addLog('info', 'Mencoba menghubungkan siaran otomatis saat aplikasi dibuka...');
      void handleStartBroadcast(false);
    }
  }, [addLog, configLoaded, handleStartBroadcast, relayConfigLoaded]);

  const handleStopBroadcast = useCallback(async () => {
    userStoppedRef.current = true;
    wasLiveRef.current = false;
    reconnectAttemptsRef.current = 0;
    clearReconnect();
    await getEngine().stopBroadcast();
    setStreamElapsedSec(0);
    setListeners(null);
    setLatencyMs(null);
    if (configRef.current.recording.autoStopOnDisconnect && isRecordingRef.current) {
      await stopRecordNow();
    }
    refreshRelayConfig();
  }, [clearReconnect, getEngine, refreshRelayConfig, stopRecordNow]);

  // Trigger auto-reconnect when connection drops unexpectedly after being live (including retry failures)
  const prevConnRef = useRef<ConnectionState>('idle');
  useEffect(() => {
    const prev = prevConnRef.current;
    if (
      connectionState === 'error' &&
      !userStoppedRef.current &&
      wasLiveRef.current &&
      (prev === 'live' || prev === 'connecting' || prev === 'reconnecting')
    ) {
      scheduleReconnect();
    }
    prevConnRef.current = connectionState;
  }, [connectionState, scheduleReconnect]);

  // Elapsed timers + automatic recording split & sync-to-full-hour
  useEffect(() => {
    const id = window.setInterval(() => {
      if (connectionStateRef.current === 'live' && streamStartTsRef.current > 0) {
        setStreamElapsedSec((Date.now() - streamStartTsRef.current) / 1000);
      }
      if (isRecordingRef.current && recStartTsRef.current > 0) {
        const now = Date.now();
        setRecElapsedSec((now - recStartTsRef.current) / 1000);
        const recCfg = configRef.current.recording;
        const currentHour = Math.floor(now / 3_600_000);
        const hitHour =
          recCfg.syncToFullHour &&
          currentHour > lastHourBoundaryRef.current &&
          now - recSegmentStartTsRef.current > 5000;
        const hitInterval =
          recCfg.splitMinutes > 0 &&
          (now - recSegmentStartTsRef.current) / 60_000 >= recCfg.splitMinutes;
        if (hitHour || hitInterval) {
          recSegmentStartTsRef.current = now;
          lastHourBoundaryRef.current = currentHour;
          void handleSplitRecord();
        }
      }
    }, 500);
    return () => clearInterval(id);
  }, [handleSplitRecord]);

  // Signal / silence automation (BUTT feature)
  useEffect(() => {
    if (!armed) return;
    const id = window.setInterval(() => {
      const m = meterRef.current;
      const cfg = configRef.current;
      if (cfg.stream.connectOnSignalSec > 0 && connectionStateRef.current === 'idle' && m.signalSec >= cfg.stream.connectOnSignalSec) {
        addLog('info', `Sinyal terdeteksi ${cfg.stream.connectOnSignalSec}d — memulai siaran otomatis.`);
        void handleStartBroadcast(false);
      }
      if (cfg.stream.disconnectOnSilenceSec > 0 && connectionStateRef.current === 'live' && m.silenceSec >= cfg.stream.disconnectOnSilenceSec) {
        addLog('warn', `Hening selama ${cfg.stream.disconnectOnSilenceSec}d — menghentikan siaran otomatis.`);
        handleStopBroadcast();
      }
      if (cfg.recording.startOnSignalSec > 0 && !isRecordingRef.current && m.signalSec >= cfg.recording.startOnSignalSec) {
        addLog('info', `Sinyal terdeteksi ${cfg.recording.startOnSignalSec}d — memulai rekaman otomatis.`);
        startRecordNow();
      }
      if (cfg.recording.stopOnSilenceSec > 0 && isRecordingRef.current && m.silenceSec >= cfg.recording.stopOnSilenceSec) {
        addLog('warn', `Hening selama ${cfg.recording.stopOnSilenceSec}d — menghentikan rekaman otomatis.`);
        stopRecordNow();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [addLog, armed, handleStartBroadcast, handleStopBroadcast, startRecordNow, stopRecordNow]);

  // Screen Wake Lock & AudioContext resume while live, recording, or returning to foreground
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    const needLock = config.misc.wakeLockEnabled && (connectionState === 'live' || isRecording);
    let cancelled = false;

    const acquireLock = () => {
      if (!needLock || !nav.wakeLock || wakeLockRef.current || document.hidden) return;
      nav.wakeLock
        .request('screen')
        .then((sentinel) => {
          if (cancelled) {
            sentinel.release().catch(() => {});
            return;
          }
          wakeLockRef.current = sentinel;
          sentinel.addEventListener?.('release', () => {
            if (wakeLockRef.current === sentinel) {
              wakeLockRef.current = null;
            }
          });
        })
        .catch(() => {});
    };

    if (needLock) {
      acquireLock();
    } else if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (needLock && !wakeLockRef.current) acquireLock();
        if (armed) void engineRef.current?.resumeIfSuspended();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [armed, config.misc.wakeLockEnabled, connectionState, isRecording]);

  // Listener statistics polling
  useEffect(() => {
    if (connectionState !== 'live' || !config.stream.fetchListenerStats || !activeServer || activeServer.type === 'whip') {
      setListeners(null);
      return;
    }
    const poll = async () => {
      try {
        const res = await fetch('/api/stats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            protocol: activeServer.type,
            host: activeServer.host,
            port: activeServer.port,
            tls: activeServer.tls,
            mountpoint: activeServer.mountpoint,
            shoutcastSid: activeServer.shoutcastSid,
            customStatsUrl: activeServer.customStatsUrl,
            customStatsMount: activeServer.customStatsMount,
            rejectUnauthorized: !configRef.current.tls.ignoreCertErrors,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { listeners: number | null };
          setListeners(typeof data.listeners === 'number' ? data.listeners : null);
        }
      } catch {
        // leave unchanged
      }
    };
    const initial = window.setTimeout(poll, 2500);
    const interval = window.setInterval(poll, Math.max(5, config.stream.statsIntervalSec) * 1000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [activeServer, config.stream.fetchListenerStats, config.stream.statsIntervalSec, connectionState]);

  // Song update from URL polling
  const fetchSongFromUrl = useCallback(async () => {
    const cfg = configRef.current;
    if (!cfg.stream.songUrl.trim()) return;
    try {
      const res = await fetch('/api/song-from-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cfg.stream.songUrl.trim(),
          jsonPath: cfg.stream.songUrlJsonPath.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; song?: string; error?: string };
      if (data.ok && data.song && data.song !== lastAutoSongRef.current) {
        lastAutoSongRef.current = data.song;
        handleSendSong(data.song);
      }
    } catch {
      // ignore transient network error
    }
  }, [handleSendSong]);

  useEffect(() => {
    if (connectionState !== 'live' || !config.stream.songUpdateFromUrl || !config.stream.songUrl.trim()) return;
    const id = window.setInterval(fetchSongFromUrl, Math.max(5, config.stream.songUrlIntervalSec) * 1000);
    return () => clearInterval(id);
  }, [connectionState, config.stream.songUpdateFromUrl, config.stream.songUrl, config.stream.songUrlIntervalSec, fetchSongFromUrl]);

  // Song update from .txt file polling (active only while live)
  useEffect(() => {
    if (connectionState !== 'live' || !config.stream.songUpdateFromFile || !songFileHandleRef.current) return;
    const id = window.setInterval(async () => {
      try {
        const file = await songFileHandleRef.current?.getFile();
        if (!file) return;
        const text = await file.text();
        const song = (configRef.current.stream.songFileFirstLineOnly ? text.split(/\r?\n/)[0] : text).trim();
        if (song && song !== lastAutoSongRef.current) {
          lastAutoSongRef.current = song;
          handleSendSong(song);
        }
      } catch {
        // ignore read error
      }
    }, Math.max(2, config.stream.songFileIntervalSec) * 1000);
    return () => clearInterval(id);
  }, [connectionState, config.stream.songUpdateFromFile, config.stream.songFileIntervalSec, songFileName, handleSendSong]);

  // Web MIDI API integration (with hot-plug, cleanup, and hold mode support)
  const detachMidiListeners = useCallback(() => {
    const access = midiAccessRef.current;
    if (!access) return;
    access.onstatechange = null;
    access.inputs.forEach((input) => {
      input.onmidimessage = null;
    });
  }, []);

  const attachMidiInputs = useCallback(
    (access: MidiAccessLike) => {
      const list: Array<{ id: string; name: string }> = [];
      access.inputs.forEach((input) => {
        list.push({ id: input.id, name: input.name || 'MIDI Input' });
        input.onmidimessage = (e) => {
          const cfg = configRef.current;
          if (!cfg.midi.enabled) return;
          if (cfg.midi.deviceId && cfg.midi.deviceId !== input.id) return;
          if (!e.data || e.data.length < 3) return;
          const [status, num, val] = e.data;
          const cmd = status & 0xf0;
          const ch = (status & 0x0f) + 1;
          const kind = cmd === 0xb0 ? 'cc' : cmd === 0x90 || cmd === 0x80 ? 'note' : null;
          if (!kind) return;
          const isPress = kind === 'note' ? cmd === 0x90 && val > 0 : val >= 64;

          if (learningActionRef.current) {
            if (kind === 'note' && !isPress) return;
            const act = learningActionRef.current;
            setLearningAction(null);
            setConfig((prev) => ({
              ...prev,
              midi: {
                ...prev.midi,
                bindings: {
                  ...prev.midi.bindings,
                  [act]: { kind, number: num, channel: prev.midi.channel || ch, mode: prev.midi.bindings[act]?.mode ?? 'toggle' },
                },
              },
            }));
            addLog('info', `MIDI Learn: ${act} → ${kind.toUpperCase()} ${num}`);
            return;
          }

          if (cfg.midi.channel !== 0 && cfg.midi.channel !== ch) return;
          for (const [actKey, bind] of Object.entries(cfg.midi.bindings)) {
            if (!bind || bind.kind !== kind || bind.number !== num) continue;
            if (bind.channel !== 0 && bind.channel !== ch) continue;
            const act = actKey as MidiAction;
            const norm = val / 127;
            if (act === 'masterGain' && kind === 'cc') {
              const db = Math.round((norm * 48 - 24) * 2) / 2;
              setConfig((p) => {
                const next = { ...p.dsp, streamGainDb: db };
                engineRef.current?.applyDspSettings(next);
                return { ...p, dsp: next };
              });
            } else if (act === 'crossfader' && kind === 'cc') {
              const cf = Math.round((norm * 2 - 1) * 20) / 20;
              setConfig((p) => {
                const next = { ...p.audio, crossfader: cf };
                engineRef.current?.applyAudioSettings(next);
                return { ...p, audio: next };
              });
            } else if (act === 'primaryGain' && kind === 'cc') {
              const db = Math.round((norm * 48 - 24) * 2) / 2;
              setConfig((p) => {
                const next = { ...p.audio, primaryGainDb: db };
                engineRef.current?.applyAudioSettings(next);
                return { ...p, audio: next };
              });
            } else if (act === 'secondaryGain' && kind === 'cc') {
              const db = Math.round((norm * 48 - 36) * 2) / 2;
              setConfig((p) => {
                const next = { ...p.audio, secondaryGainDb: db };
                engineRef.current?.applyAudioSettings(next);
                return { ...p, audio: next };
              });
            } else if (act === 'toggleMute' && bind.mode === 'hold') {
              setMasterMuted(isPress);
              engineRef.current?.setMasterMuted(isPress);
            } else if (isPress) {
              if (act === 'toggleBroadcast') {
                if (connectionStateRef.current === 'live') handleStopBroadcast();
                else void handleStartBroadcast(false);
              } else if (act === 'startBroadcast') void handleStartBroadcast(false);
              else if (act === 'stopBroadcast') handleStopBroadcast();
              else if (act === 'toggleRecord') handleToggleRecord();
              else if (act === 'startRecord') startRecordNow();
              else if (act === 'stopRecord') stopRecordNow();
              else if (act === 'splitRecord') handleSplitRecord();
              else if (act === 'toggleMute') {
                setMasterMuted((m) => {
                  engineRef.current?.setMasterMuted(!m);
                  return !m;
                });
              }
            }
          }
        };
      });
      setMidiInputs(list);
    },
    [
      addLog,
      handleSplitRecord,
      handleStartBroadcast,
      handleStopBroadcast,
      handleToggleRecord,
      startRecordNow,
      stopRecordNow,
    ],
  );

  const refreshMidi = useCallback(async () => {
    if (!midiSupported) return;
    try {
      const requestMidi = (
        navigator as unknown as { requestMIDIAccess?: () => Promise<MidiAccessLike> }
      ).requestMIDIAccess;
      if (!requestMidi) return;
      const access = midiAccessRef.current ?? (await requestMidi.call(navigator));
      midiAccessRef.current = access;
      attachMidiInputs(access);
      access.onstatechange = () => {
        if (configRef.current.midi.enabled) {
          attachMidiInputs(access);
        }
      };
    } catch {
      addLog('warn', 'Akses perangkat MIDI ditolak oleh browser.');
    }
  }, [addLog, attachMidiInputs, midiSupported]);

  useEffect(() => {
    if (config.midi.enabled) {
      void refreshMidi();
    } else {
      detachMidiListeners();
    }
    return () => {
      detachMidiListeners();
    };
  }, [config.midi.enabled, detachMidiListeners, refreshMidi]);

  // Keyboard shortcuts (Alt+Shift to avoid hijacking browser Ctrl/Cmd+R reload & Ctrl+M mute-tab)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.altKey && e.shiftKey) || e.ctrlKey || e.metaKey) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const code = e.code;
      const k = e.key.toLowerCase();
      if (code === 'KeyB' || k === 'b') {
        e.preventDefault();
        if (connectionStateRef.current === 'live') handleStopBroadcast();
        else void handleStartBroadcast(false);
      } else if (code === 'KeyR' || k === 'r') {
        e.preventDefault();
        handleToggleRecord();
      } else if (code === 'KeyM' || k === 'm') {
        e.preventDefault();
        setMasterMuted((m) => {
          engineRef.current?.setMasterMuted(!m);
          return !m;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleStartBroadcast, handleStopBroadcast, handleToggleRecord]);

  const handleChangeAudio = useCallback(
    async (patch: Partial<ShawtConfig['audio']>, reattachMic = false) => {
      const nextAudio = { ...configRef.current.audio, ...patch };
      setConfig((prev) => ({ ...prev, audio: nextAudio }));
      const engine = engineRef.current;
      if (engine?.isArmed()) {
        if (reattachMic) {
          await engine.attachPrimaryMic(nextAudio).catch((e) => showToast(e.message));
        }
        engine.applyAudioSettings(nextAudio);
        if (patch.secondaryMode !== undefined || patch.secondaryDeviceId !== undefined) {
          await engine.syncSecondarySource(nextAudio);
        }
      }
    },
    [showToast],
  );

  const handleChangeDsp = useCallback((patch: Partial<ShawtConfig['dsp']>) => {
    const nextDsp = { ...configRef.current.dsp, ...patch };
    setConfig((prev) => ({ ...prev, dsp: nextDsp }));
    engineRef.current?.applyDspSettings(nextDsp);
  }, []);

  const handleCaptureDisplay = useCallback(async () => {
    const ok = await ensureArmed();
    if (!ok) return;
    const captured = await getEngine().captureDisplayAudio();
    if (captured) {
      setConfig((prev) => ({ ...prev, audio: { ...prev.audio, secondaryMode: 'display' } }));
    }
  }, [ensureArmed, getEngine]);

  const handleToggleTalkover = useCallback(() => {
    setTalkoverActive((prev) => {
      const next = !prev;
      engineRef.current?.setTalkover(next);
      return next;
    });
  }, []);

  const handlePttChange = useCallback((active: boolean) => {
    setPttPressed(active);
    engineRef.current?.setPttActive(active);
  }, []);

  useEffect(() => {
    if (!config.audio.pttEnabled && pttPressedRef.current) {
      handlePttChange(false);
    }
  }, [config.audio.pttEnabled, handlePttChange]);

  // Push-to-Talk via holding Spacebar outside interactive form controls
  useEffect(() => {
    if (!config.audio.pttEnabled) return;
    const isEditable = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.tagName === 'A' ||
        target.isContentEditable);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (isEditable(e.target)) return;
      e.preventDefault();
      handlePttChange(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && pttPressedRef.current) {
        handlePttChange(false);
      }
    };
    const onBlur = () => {
      if (pttPressedRef.current) handlePttChange(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [config.audio.pttEnabled, handlePttChange]);

  const loadDeckIndex = useCallback(
    async (queue: DeckTrack[], index: number, autoPlay: boolean) => {
      const track = queue[index];
      if (!track) return;
      const engine = getEngine();
      if (!engine.isArmed()) {
        try {
          await engine.ensureInitialized(configRef.current, false);
          engine.setTalkover(talkoverActiveRef.current);
          engine.setPttActive(pttPressedRef.current);
          setArmed(true);
        } catch {
          return;
        }
      }
      setDeckActiveIndex(index);
      setDeckTrackName(track.name);
      engine.loadDeckFile(track.file, autoPlay);
    },
    [getEngine],
  );

  const handleAddDeckFiles = useCallback(
    (files: FileList) => {
      const added: DeckTrack[] = Array.from(files).map((file, idx) => ({
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        name:
          file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim() ||
          file.name,
      }));
      if (added.length === 0) return;
      const prev = deckQueueRef.current;
      const next = [...prev, ...added];
      setDeckQueue(next);
      if (prev.length === 0 || deckActiveIndexRef.current < 0) {
        void loadDeckIndex(next, 0, false);
      }
    },
    [loadDeckIndex],
  );

  const handleSelectDeckTrack = useCallback(
    (index: number) => {
      void loadDeckIndex(deckQueueRef.current, index, true);
    },
    [loadDeckIndex],
  );

  const clearDeckPlayback = useCallback(() => {
    const el = engineRef.current?.getDeckAudioElement();
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    setDeckActiveIndex(-1);
    setDeckTrackName('');
  }, []);

  const handleRemoveDeckTrack = useCallback(
    (index: number) => {
      const prev = deckQueueRef.current;
      if (index < 0 || index >= prev.length) return;
      const cur = deckActiveIndexRef.current;
      const el = engineRef.current?.getDeckAudioElement();
      const wasPlaying = Boolean(el && !el.paused);
      const next = prev.filter((_, i) => i !== index);
      setDeckQueue(next);
      if (next.length === 0) {
        clearDeckPlayback();
      } else if (index === cur) {
        const nextIdx = Math.min(index, next.length - 1);
        void loadDeckIndex(next, nextIdx, wasPlaying);
      } else if (index < cur) {
        setDeckActiveIndex(cur - 1);
      }
    },
    [clearDeckPlayback, loadDeckIndex],
  );

  const handleMoveDeckTrack = useCallback((from: number, to: number) => {
    const prev = deckQueueRef.current;
    if (from < 0 || to < 0 || from >= prev.length || to >= prev.length || from === to) return;
    const next = [...prev];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDeckQueue(next);
    const cur = deckActiveIndexRef.current;
    if (cur === from) setDeckActiveIndex(to);
    else if (from < cur && to >= cur) setDeckActiveIndex(cur - 1);
    else if (from > cur && to <= cur) setDeckActiveIndex(cur + 1);
  }, []);

  const handlePrevDeckTrack = useCallback(() => {
    const queue = deckQueueRef.current;
    if (queue.length === 0) return;
    const cur = deckActiveIndexRef.current;
    const prevIdx = cur <= 0 ? queue.length - 1 : cur - 1;
    void loadDeckIndex(queue, prevIdx, true);
  }, [loadDeckIndex]);

  const handleNextDeckTrack = useCallback(() => {
    const queue = deckQueueRef.current;
    if (queue.length === 0) return;
    const cur = deckActiveIndexRef.current;
    const nextIdx = (cur + 1) % queue.length;
    void loadDeckIndex(queue, nextIdx, true);
  }, [loadDeckIndex]);

  const handleClearDeckQueue = useCallback(() => {
    setDeckQueue([]);
    clearDeckPlayback();
  }, [clearDeckPlayback]);

  handleDeckTrackEndedRef.current = () => {
    const queue = deckQueueRef.current;
    const cur = deckActiveIndexRef.current;
    if (cur + 1 < queue.length) {
      void loadDeckIndex(queue, cur + 1, true);
    } else if (deckLoopQueueRef.current && queue.length > 0) {
      void loadDeckIndex(queue, 0, true);
    }
  };

  const handleLoadSoundboardPad = useCallback(
    async (padId: string, file: File) => {
      if (file.size > 10 * 1024 * 1024) {
        showToast('Ukuran file soundboard maksimal 10 MB.');
        return;
      }
      const existing = soundboardPadsRef.current.find((p) => p.id === padId);
      const defaultLabel =
        file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 32) ||
        'Jingle';
      const meta: SoundboardPadMeta = {
        id: padId,
        label: existing?.label || defaultLabel,
        mimeType: file.type || 'audio/mpeg',
        sizeBytes: file.size,
        updatedAt: Date.now(),
      };
      try {
        await saveSoundboardPad(meta, file);
        engineRef.current?.stopSoundboardPad(padId);
        engineRef.current?.evictSoundboardCache(padId);
        setPlayingPadIds((prev) => {
          if (!prev.has(padId)) return prev;
          const next = new Set(prev);
          next.delete(padId);
          return next;
        });
        await refreshSoundboard();
        setStorageRefreshToken((n) => n + 1);
        showToast(`Soundboard dimuat: ${meta.label}`);
      } catch (err) {
        showToast(
          isQuotaExceededError(err)
            ? 'Penyimpanan lokal penuh; gagal menyimpan audio soundboard.'
            : 'Gagal menyimpan audio soundboard.',
        );
      }
    },
    [refreshSoundboard, showToast],
  );

  const handleRenameSoundboardPad = useCallback(
    async (padId: string, label: string) => {
      await renameSoundboardPad(padId, label);
      await refreshSoundboard();
    },
    [refreshSoundboard],
  );

  const handleDeleteSoundboardPad = useCallback(
    async (padId: string) => {
      engineRef.current?.stopSoundboardPad(padId);
      engineRef.current?.evictSoundboardCache(padId);
      setPlayingPadIds((prev) => {
        if (!prev.has(padId)) return prev;
        const next = new Set(prev);
        next.delete(padId);
        return next;
      });
      await deleteSoundboardPad(padId);
      await refreshSoundboard();
      setStorageRefreshToken((n) => n + 1);
    },
    [refreshSoundboard],
  );

  const handleTriggerSoundboardPad = useCallback(
    async (padId: string) => {
      if (playingPadIdsRef.current.has(padId)) {
        engineRef.current?.stopSoundboardPad(padId);
        setPlayingPadIds((prev) => {
          if (!prev.has(padId)) return prev;
          const next = new Set(prev);
          next.delete(padId);
          return next;
        });
        return;
      }
      const pad = soundboardPadsRef.current.find((p) => p.id === padId);
      if (!pad) return;
      const engine = getEngine();
      if (!engine.isArmed()) {
        try {
          await engine.ensureInitialized(configRef.current, false);
          engine.setTalkover(talkoverActiveRef.current);
          engine.setPttActive(pttPressedRef.current);
          setArmed(true);
        } catch {
          showToast('Gagal mengaktifkan mesin audio.');
          return;
        }
      }
      const blob = await getSoundboardPadBlob(padId);
      if (!blob) {
        showToast('File audio pad tidak ditemukan.');
        return;
      }
      setPlayingPadIds((prev) => new Set(prev).add(padId));
      const ok = await engine.playSoundboardPad(padId, blob, pad.updatedAt, () => {
        setPlayingPadIds((prev) => {
          if (!prev.has(padId)) return prev;
          const next = new Set(prev);
          next.delete(padId);
          return next;
        });
      });
      if (!ok) {
        setPlayingPadIds((prev) => {
          if (!prev.has(padId)) return prev;
          const next = new Set(prev);
          next.delete(padId);
          return next;
        });
        showToast('Gagal memutar file audio soundboard.');
      }
    },
    [getEngine, showToast],
  );

  const applyImportedConfigText = useCallback(
    (text: string, filename: string) => {
      const parsed = importButtRcOrJson(text);
      setConfig(parsed);
      void flushPendingConfigSave(parsed).then(() => setStorageRefreshToken((n) => n + 1));
      engineRef.current?.applyAudioSettings(parsed.audio);
      engineRef.current?.applyDspSettings(parsed.dsp);
      const summary = summarizeConfig(parsed);
      addLog('success', `Konfigurasi diimpor dari ${filename} (${summary}).`);
      showToast(`Konfigurasi diimpor (${summary})`);
    },
    [addLog, showToast],
  );

  const handleExportConfig = useCallback(
    async (format: 'json' | 'buttrc', includeSecrets: boolean, passphrase?: string) => {
      const plain =
        format === 'json'
          ? exportJsonConfig(configRef.current, includeSecrets)
          : exportButtRc(configRef.current, { includeSecrets });
      if (includeSecrets && passphrase) {
        try {
          const encrypted = await encryptConfigText(plain, passphrase, format);
          triggerDownload(
            new Blob([encrypted], { type: 'application/json' }),
            'shawtlive-config.shawtlive.enc',
          );
          showToast('Cadangan terenkripsi (.shawtlive.enc) diunduh');
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Gagal mengenkripsi cadangan konfigurasi');
        }
        return;
      }
      if (format === 'json') {
        triggerDownload(new Blob([plain], { type: 'application/json' }), 'shawtlive-config.json');
        showToast(includeSecrets ? 'File JSON diunduh (dengan kredensial)' : 'File JSON diunduh (tanpa kata sandi)');
      } else {
        triggerDownload(new Blob([plain], { type: 'text/plain;charset=utf-8' }), 'shawtlive.buttrc');
        showToast(includeSecrets ? 'File .buttrc diunduh (dengan kredensial)' : 'File .buttrc diunduh (tanpa kata sandi)');
      }
    },
    [showToast],
  );

  const handleImportConfigFile = useCallback(
    async (file: File) => {
      if (file.size > 2 * 1024 * 1024) {
        showToast('Ukuran file konfigurasi terlalu besar (maks. 2 MB)');
        return;
      }
      try {
        const text = await file.text();
        if (isEncryptedConfigText(text)) {
          setPendingEncryptedImport({ filename: file.name, content: text });
          setEncryptedImportError(null);
          return;
        }
        setPendingEncryptedImport(null);
        setEncryptedImportError(null);
        applyImportedConfigText(text, file.name);
      } catch {
        showToast('Format file konfigurasi tidak dikenali');
      }
    },
    [applyImportedConfigText, showToast],
  );

  const handleUnlockEncryptedImport = useCallback(
    async (passphrase: string) => {
      if (!pendingEncryptedImport) return;
      setEncryptedImportBusy(true);
      setEncryptedImportError(null);
      try {
        const { plaintext } = await decryptConfigText(pendingEncryptedImport.content, passphrase);
        applyImportedConfigText(plaintext, pendingEncryptedImport.filename);
        setPendingEncryptedImport(null);
      } catch (err) {
        setEncryptedImportError(
          err instanceof Error ? err.message : 'Frasa sandi salah atau file cadangan rusak.',
        );
      } finally {
        setEncryptedImportBusy(false);
      }
    },
    [applyImportedConfigText, pendingEncryptedImport],
  );

  const handleNavigate = (tab: 'connections' | 'audio' | 'dsp' | 'record' | 'more', sub?: string) => {
    setDesktopTab(tab);
    if (tab === 'record') {
      setMobileTab('audio');
      setAudioSub('record');
    } else {
      setMobileTab(tab);
      if (tab === 'connections' && sub) setConnectionsSub(sub as ConnectionsSubTab);
      if (tab === 'more' && sub) setMoreSub(sub as MoreSubTab);
      if (tab === 'audio') setAudioSub('setup');
    }
  };

  const handlePickSongFile = async () => {
    const win = window as unknown as {
      showOpenFilePicker?: (opts: unknown) => Promise<FileHandleLike[]>;
    };
    if (win.showOpenFilePicker) {
      try {
        const [handle] = await win.showOpenFilePicker({
          types: [{ description: 'Text files', accept: { 'text/plain': ['.txt'] } }],
          multiple: false,
        });
        if (handle) {
          songFileHandleRef.current = handle;
          setSongFileName(handle.name);
          addLog('info', `Memantau file judul lagu: ${handle.name}`);
        }
      } catch {
        // cancelled
      }
    } else {
      showToast('Browser ini belum mendukung pemantauan file otomatis (File System Access API). Gunakan fitur URL.');
    }
  };

  const supportsDirPicker = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
  const handlePickSaveDir = async () => {
    const win = window as unknown as { showDirectoryPicker?: () => Promise<DirHandleLike> };
    if (!win.showDirectoryPicker) return;
    try {
      const dir = await win.showDirectoryPicker();
      saveDirRef.current = dir;
      setSaveDirName(dir.name);
      addLog('info', `Folder rekaman langsung: ${dir.name}`);
    } catch {
      // cancelled
    }
  };

  const renderPanel = (tab: Exclude<MainTab, 'console'>, isMobileView: boolean) => {
    if (tab === 'connections') {
      return (
        <ConnectionsTab
          subTab={connectionsSub}
          onSubTabChange={setConnectionsSub}
          servers={config.servers}
          activeServerId={config.activeServerId}
          streamInfos={config.streamInfos}
          activeStreamInfoId={config.activeStreamInfoId}
          stream={config.stream}
          relay={config.relay}
          relayServerConfig={relayServerConfig}
          tls={config.tls}
          activeSlotInfo={activePath === 'path1' || activePath === null ? activeSlotInfo : null}
          songFileName={songFileName}
          onSaveServers={(servers, nextActiveId) =>
            setConfig((p) => ({
              ...p,
              servers,
              activeServerId: nextActiveId !== undefined ? nextActiveId : p.activeServerId,
            }))
          }
          onSelectServer={(id) => setConfig((p) => ({ ...p, activeServerId: id }))}
          onSaveStreamInfos={(streamInfos, nextActiveId) =>
            setConfig((p) => ({
              ...p,
              streamInfos,
              activeStreamInfoId: nextActiveId !== undefined ? nextActiveId : p.activeStreamInfoId,
            }))
          }
          onSelectStreamInfo={(id) => setConfig((p) => ({ ...p, activeStreamInfoId: id }))}
          onChangeStream={(patch) => setConfig((p) => ({ ...p, stream: { ...p.stream, ...patch } }))}
          onChangeRelay={(patch) => setConfig((p) => ({ ...p, relay: { ...p.relay, ...patch } }))}
          onRefreshRelayConfig={refreshRelayConfig}
          onSendSong={handleSendSong}
          onPickSongFile={handlePickSongFile}
          onClearSongFile={() => {
            songFileHandleRef.current = null;
            setSongFileName('');
          }}
          onFetchSongUrlNow={fetchSongFromUrl}
          onNotify={showToast}
          onPath1SlotDetected={(slot) => setActiveSlotInfo(slot)}
        />
      );
    }

    const renderRecordingTab = () => (
      <RecordingTab
        recording={config.recording}
        recordings={recordings}
        drafts={recoverableDrafts}
        storageRefreshToken={storageRefreshToken}
        isRecording={isRecording}
        saveDirName={saveDirName}
        supportsDirPicker={supportsDirPicker}
        onChange={(patch) =>
          setConfig((p) => ({ ...p, recording: { ...p.recording, ...patch } }))
        }
        onPickSaveDir={handlePickSaveDir}
        onClearSaveDir={() => {
          saveDirRef.current = null;
          setSaveDirName('');
        }}
        onDownloadRecording={async (rec) => {
          const blob = await getRecordingBlob(rec.id);
          if (blob) triggerDownload(blob, rec.filename);
        }}
        onRenameRecording={handleRenameRecording}
        onDeleteRecording={async (id) => {
          await deleteRecording(id);
          await refreshRecordings();
          setStorageRefreshToken((n) => n + 1);
          quotaWarnedRef.current = false;
        }}
        onClearAllRecordings={handleClearAllRecordings}
        onRecoverDraft={(draft) => void handleRecoverDraft(draft)}
        onDiscardDraft={(draftId) => void handleDiscardDraft(draftId)}
      />
    );

    if (tab === 'audio') {
      return (
        <div className="space-y-6">
          {isMobileView && (
            <SegmentedControl
              fullWidth
              value={audioSub}
              onChange={setAudioSub}
              options={[
                { value: 'setup', label: 'Input & Encoder' },
                { value: 'record', label: 'Rekaman' },
              ]}
            />
          )}
          {!isMobileView || audioSub === 'setup' ? (
            <AudioTab
              audio={config.audio}
              encoding={config.encoding}
              activeServerType={activeServer?.type ?? null}
              relayPath={
                connectionState === 'live' && (activePath === 'path1' || activePath === 'path2')
                  ? activePath
                  : config.relay.preferredPath
              }
              relayServerConfig={relayServerConfig}
              path1MaxSlots={activePath === 'path1' || activePath === null ? activeSlotInfo?.max : undefined}
              inputDevices={inputDevices}
              outputDevices={outputDevices}
              deckTrackName={deckTrackName}
              deckQueue={deckQueue}
              deckActiveIndex={deckActiveIndex}
              deckLoopQueue={deckLoopQueue}
              songUpdateFromDeck={config.stream.songUpdateFromDeck}
              getDeckAudioEl={() => engineRef.current?.getDeckAudioElement() ?? null}
              soundboardPads={soundboardPads}
              playingPadIds={playingPadIds}
              isLive={connectionState === 'live' || connectionState === 'connecting'}
              onRefreshDevices={refreshDevices}
              onChangeAudio={handleChangeAudio}
              onChangeEncoding={(patch) =>
                setConfig((p) => ({ ...p, encoding: { ...p.encoding, ...patch } }))
              }
              onCaptureDisplay={handleCaptureDisplay}
              onAddDeckFiles={handleAddDeckFiles}
              onSelectDeckTrack={handleSelectDeckTrack}
              onRemoveDeckTrack={handleRemoveDeckTrack}
              onMoveDeckTrack={handleMoveDeckTrack}
              onPrevDeckTrack={handlePrevDeckTrack}
              onNextDeckTrack={handleNextDeckTrack}
              onToggleDeckLoopQueue={() => setDeckLoopQueue((v) => !v)}
              onClearDeckQueue={handleClearDeckQueue}
              onToggleSongUpdateFromDeck={(next) =>
                setConfig((p) => ({ ...p, stream: { ...p.stream, songUpdateFromDeck: next } }))
              }
              onLoadSoundboardPad={(padId, file) => void handleLoadSoundboardPad(padId, file)}
              onRenameSoundboardPad={(padId, label) => void handleRenameSoundboardPad(padId, label)}
              onDeleteSoundboardPad={(padId) => void handleDeleteSoundboardPad(padId)}
              onTriggerSoundboardPad={(padId) => void handleTriggerSoundboardPad(padId)}
              onOpenRelay={() => handleNavigate('connections', 'relay')}
            />
          ) : (
            renderRecordingTab()
          )}
        </div>
      );
    }

    if (tab === 'dsp') {
      return <DspTab dsp={config.dsp} meterRef={meterRef} onChange={handleChangeDsp} />;
    }

    if (tab === 'record') {
      return renderRecordingTab();
    }

    return (
      <MoreTab
        subTab={moreSub}
        onSubTabChange={setMoreSub}
        midi={config.midi}
        midiSupported={midiSupported}
        midiInputs={midiInputs}
        learningAction={learningAction}
        tls={config.tls}
        misc={config.misc}
        logs={logs}
        onChangeMidi={(patch) => setConfig((p) => ({ ...p, midi: { ...p.midi, ...patch } }))}
        onStartMidiLearn={setLearningAction}
        onClearMidiBinding={(act) =>
          setConfig((p) => {
            const next = { ...p.midi.bindings };
            delete next[act];
            return { ...p, midi: { ...p.midi, bindings: next } };
          })
        }
        onRefreshMidi={refreshMidi}
        onChangeTls={(patch) => setConfig((p) => ({ ...p, tls: { ...p.tls, ...patch } }))}
        onChangeMisc={(patch) => setConfig((p) => ({ ...p, misc: { ...p.misc, ...patch } }))}
        onExportButtRc={(includeSecrets, passphrase) =>
          void handleExportConfig('buttrc', includeSecrets, passphrase)
        }
        onExportJson={(includeSecrets, passphrase) =>
          void handleExportConfig('json', includeSecrets, passphrase)
        }
        onImportConfig={(file) => void handleImportConfigFile(file)}
        onResetConfig={() => {
          const fresh = createDefaultConfig();
          setConfig(fresh);
          void flushPendingConfigSave(fresh).then(() => setStorageRefreshToken((n) => n + 1));
          engineRef.current?.applyAudioSettings(fresh.audio);
          engineRef.current?.applyDspSettings(fresh.dsp);
          addLog('info', 'Seluruh pengaturan dikembalikan ke bawaan.');
          showToast('Pengaturan direset');
        }}
        onClearLogs={() => setLogs([])}
        onNotify={showToast}
        configSummary={summarizeConfig(config)}
        radioName={activeRadioName}
        updateBlocked={updateBlocked}
        pendingEncryptedImport={
          pendingEncryptedImport ? { filename: pendingEncryptedImport.filename } : null
        }
        encryptedImportError={encryptedImportError}
        encryptedImportBusy={encryptedImportBusy}
        onUnlockEncryptedImport={(passphrase) => void handleUnlockEncryptedImport(passphrase)}
        onCancelEncryptedImport={() => {
          setPendingEncryptedImport(null);
          setEncryptedImportError(null);
        }}
      />
    );
  };

  const deck = (
    <BroadcastDeck
      config={config}
      activeServer={activeServer}
      relayServerConfig={relayServerConfig}
      connectionState={connectionState}
      connectionError={connectionError}
      activePath={activePath}
      activePathLabel={activePathLabel}
      streamElapsedSec={streamElapsedSec}
      bytesSent={bytesSent}
      latencyMs={latencyMs}
      listeners={listeners}
      isRecording={isRecording}
      recElapsedSec={recElapsedSec}
      recBytes={recBytes}
      armed={armed}
      masterMuted={masterMuted}
      currentSong={currentSong}
      meterRef={meterRef}
      reconnectCountdown={reconnectCountdown}
      onArmAudio={ensureArmed}
      onStartBroadcast={() => void handleStartBroadcast(false)}
      onStopBroadcast={handleStopBroadcast}
      onToggleRecord={handleToggleRecord}
      onSplitRecord={handleSplitRecord}
      onToggleMasterMute={() => {
        setMasterMuted((m) => {
          engineRef.current?.setMasterMuted(!m);
          return !m;
        });
      }}
      onChangeStreamGain={(db) => handleChangeDsp({ streamGainDb: db })}
      onChangeCrossfader={(val) => handleChangeAudio({ crossfader: val })}
      onTogglePrimaryMute={() => handleChangeAudio({ primaryMuted: !config.audio.primaryMuted })}
      onToggleSecondaryMute={() => handleChangeAudio({ secondaryMuted: !config.audio.secondaryMuted })}
      onSendSong={handleSendSong}
      onNavigate={handleNavigate}
      talkoverActive={talkoverActive}
      onToggleTalkover={handleToggleTalkover}
      pttPressed={pttPressed}
      onPttChange={handlePttChange}
      soundboardPads={soundboardPads}
      playingPadIds={playingPadIds}
      onTriggerSoundboardPad={(padId) => void handleTriggerSoundboardPad(padId)}
    />
  );

  const desktopNavItems: Array<{ id: Exclude<MainTab, 'console'>; label: string }> = [
    { id: 'connections', label: 'Koneksi' },
    { id: 'audio', label: 'Audio' },
    { id: 'dsp', label: 'DSP' },
    { id: 'record', label: 'Rekam' },
    { id: 'more', label: 'Lainnya' },
  ];

  const mobileNavItems: Array<{ id: Exclude<MainTab, 'record'>; label: string; icon: typeof Radio }> = [
    { id: 'console', label: 'Siaran', icon: Radio },
    { id: 'connections', label: 'Koneksi', icon: Server },
    { id: 'audio', label: 'Audio', icon: Mic },
    { id: 'dsp', label: 'DSP', icon: Sliders },
    { id: 'more', label: 'Lainnya', icon: MoreHorizontal },
  ];

  return (
    <div className="min-h-dvh bg-[#0B0C0E] text-[#F3F4F6] flex flex-col">
      {/* 3-Zone Top Bar (scrolls on mobile to keep aggregate sticky height <= 15%, sticky on desktop) */}
      <header className="relative lg:sticky lg:top-0 z-30 border-b border-white/[0.07] bg-[#0B0C0E]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setMobileTab('console')}
            className="font-display text-lg font-bold tracking-tight text-[#F9FAFB] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E5483F] rounded"
          >
            ShawtLive
          </button>

          {/* Zone 2: 5 clean single-line text nav links (desktop) */}
          <nav aria-label="Navigasi utama" className="hidden lg:flex items-center gap-7 text-sm font-medium">
            {desktopNavItems.map((item) => {
              const active = desktopTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDesktopTab(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E5483F] rounded ${
                    active ? 'text-[#F9FAFB]' : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[17px] h-[2px] bg-[#E5483F]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Contextual actions */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={ensureArmed}
              className={`min-h-[38px] rounded-xl px-4 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                armed
                  ? 'bg-[#1A1D22] border border-white/[0.1] text-[#D1D5DB] hover:bg-[#23272F]'
                  : 'bg-[#F3F4F6] text-[#0B0C0E] hover:bg-white'
              }`}
            >
              {armed ? 'Audio Aktif' : 'Aktifkan Audio'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 sm:px-6 pt-4 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] lg:py-6">
        <PWAUpdateBanner blocked={updateBlocked} />

        {otherTabOpen && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs leading-relaxed ${
              otherTabLive
                ? 'border-[#E5483F]/40 bg-[#261617] text-[#FCA5A5]'
                : 'border-[#F59E0B]/35 bg-[#1F1A10] text-[#FDE68A]'
            }`}
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {otherTabLive
                ? 'Tab ShawtLive lain sedang siaran aktif. Hindari menyiarkan ke server yang sama secara bersamaan.'
                : 'ShawtLive juga terbuka di tab lain pada browser ini.'}
            </span>
          </div>
        )}

        {recoverableDrafts.length > 0 && !isRecording && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/35 bg-[#1F1A10] px-4 py-3 text-xs text-[#FDE68A]"
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-[#FBBF24]" aria-hidden="true" />
              <span className="leading-relaxed">
                Ditemukan {recoverableDrafts.length} draf rekaman yang belum selesai dari sesi sebelumnya.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleRecoverDraft(recoverableDrafts[0])}
                className="min-h-[36px] rounded-xl bg-[#F59E0B] px-3.5 text-xs font-semibold text-[#0B0C0E] hover:bg-[#d97706] whitespace-nowrap"
              >
                Pulihkan
              </button>
              <button
                type="button"
                onClick={() => handleNavigate('record')}
                className="min-h-[36px] rounded-xl border border-white/[0.12] bg-[#14110B] px-3 text-xs font-medium text-[#F3F4F6] hover:bg-white/[0.06] whitespace-nowrap"
              >
                Lihat
              </button>
            </div>
          </div>
        )}

        {configLoaded && !config.misc.onboardingDismissed && !isLive && !(config.servers.length > 0 && armed) && (
          <OnboardingCard
            hasServer={config.servers.length > 0}
            armed={armed}
            isLive={isLive}
            onAddServer={() => handleNavigate('connections', 'servers')}
            onArmAudio={() => void ensureArmed()}
            onDismiss={() =>
              setConfig((p) => ({ ...p, misc: { ...p.misc, onboardingDismissed: true } }))
            }
          />
        )}

        {isDesktop ? (
          <div className="grid grid-cols-12 gap-6 items-start">
            <aside className="col-span-5 xl:col-span-4 sticky top-[80px]">
              {deck}
            </aside>
            <section className="col-span-7 xl:col-span-8 rounded-2xl bg-[#131518] border border-white/[0.08] p-6">
              <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B92A0]">Memuat panel...</div>}>
                {renderPanel(desktopTab, false)}
              </Suspense>
            </section>
          </div>
        ) : (
          <div>
            {mobileTab === 'console' ? (
              deck
            ) : (
              <section className="rounded-2xl bg-[#131518] border border-white/[0.08] p-4 sm:p-5">
                <Suspense fallback={<div className="py-12 text-center text-xs text-[#8B92A0]">Memuat panel...</div>}>
                  {renderPanel(mobileTab === 'record' ? 'audio' : mobileTab, true)}
                </Suspense>
              </section>
            )}
          </div>
        )}

        <footer className="mt-6 flex flex-wrap items-center justify-center lg:justify-end gap-x-2 gap-y-1 text-[11px] text-[#6F7682]">
          <span className="font-mono-num">
            {APP_NAME} v{APP_VERSION}
          </span>
          <span aria-hidden="true">·</span>
          <span>{APP_LINKS.developer.name}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => {
              handleNavigate('more', 'about');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="text-[#9CA3AF] hover:text-[#F3F4F6] underline-offset-4 hover:underline transition-colors"
          >
            Tentang
          </button>
        </footer>
      </main>

      {/* Quiet Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#22262E] border border-white/[0.12] px-4 py-2.5 text-xs font-medium text-[#F9FAFB] shadow-xl whitespace-nowrap max-w-[90vw] truncate"
        >
          {toast}
        </div>
      )}

      <OfflineIndicator />

      {/* Mobile Fixed Bottom Navigation (56px = < 9% of viewport height) */}
      <nav
        aria-label="Navigasi bawah"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/[0.08] bg-[#0B0C0E]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-14 items-center">
          {mobileNavItems.map((item) => {
            const Icon = item.id === 'audio' && isRecording ? Disc3 : item.icon;
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMobileTab(item.id)}
                className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors ${
                  active ? 'text-[#E5483F]' : 'text-[#8B92A0] hover:text-[#D1D5DB]'
                }`}
              >
                <Icon className={`h-5 w-5 ${item.id === 'console' && connectionState === 'live' ? 'text-[#E5483F]' : ''}`} />
                <span className="text-[10px] font-medium leading-none whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
