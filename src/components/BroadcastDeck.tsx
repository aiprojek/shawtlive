import { useEffect, useState } from 'react';
import type { FormEvent, RefObject } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Circle,
  Clock,
  Gauge,
  Loader2,
  Mic,
  MicOff,
  Play,
  RotateCcw,
  Scissors,
  Send,
  Square,
  Volume1,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { DEFAULT_PATH1_POLICY, resolveEffectiveStreamParams } from '../types/broadcast';
import type {
  ConnectionState,
  MeterSnapshot,
  RelayPathChoice,
  RelayServerConfig,
  ServerProfile,
  ShawtConfig,
} from '../types/broadcast';
import { formatCountdown } from '../utils/broadcastHistory';
import { formatBytes, formatDb, formatDuration, serverTypeLabel } from '../utils/config';
import type { SoundboardPadMeta } from '../utils/localDb';
import { BroadcastTimerPanel } from './BroadcastTimerPanel';
import { MicCheckPanel } from './MicCheckPanel';
import { SoundboardMiniStrip } from './SoundboardPanel';
import { ConfirmBanner } from './ui/Controls';
import { VuMeter } from './VuMeter';

export function BroadcastDeck({
  config,
  activeServer,
  relayServerConfig,
  connectionState,
  connectionError,
  activePath,
  activePathLabel,
  streamElapsedSec,
  bytesSent,
  latencyMs,
  listeners,
  isRecording,
  recElapsedSec,
  recBytes,
  armed,
  masterMuted,
  currentSong,
  currentRawSong,
  meterRef,
  reconnectCountdown,
  onArmAudio,
  onStartBroadcast,
  onStopBroadcast,
  onToggleRecord,
  onSplitRecord,
  onToggleMasterMute,
  onChangeStreamGain,
  onChangeCrossfader,
  onTogglePrimaryMute,
  onToggleSecondaryMute,
  onSendSong,
  onNavigate,
  talkoverActive = false,
  onToggleTalkover,
  pttPressed = false,
  onPttChange,
  soundboardPads = [],
  playingPadIds,
  onTriggerSoundboardPad,
  healthWarning = null,
  onDraftSongChange,
  autoStopMinutes = 0,
  autoStopRemainingSec = null,
  scheduledStartAt = null,
  scheduledStartRemainingSec = null,
  onSetAutoStopMinutes,
  onSetScheduledStartAt,
  networkLabel,
  networkOnline = true,
  onUseSourceUsername,
}: {
  config: ShawtConfig;
  activeServer: ServerProfile | null;
  relayServerConfig: RelayServerConfig;
  connectionState: ConnectionState;
  connectionError: string | null;
  activePath: RelayPathChoice | 'whip' | null;
  activePathLabel: string;
  streamElapsedSec: number;
  bytesSent: number;
  latencyMs: number | null;
  listeners: number | null;
  isRecording: boolean;
  recElapsedSec: number;
  recBytes: number;
  armed: boolean;
  masterMuted: boolean;
  currentSong: string;
  currentRawSong?: string;
  meterRef: RefObject<MeterSnapshot>;
  reconnectCountdown: number | null;
  onArmAudio: () => Promise<boolean> | void;
  onStartBroadcast: () => void;
  onStopBroadcast: () => void;
  onToggleRecord: () => void;
  onSplitRecord: () => void;
  onToggleMasterMute: () => void;
  onChangeStreamGain: (db: number) => void;
  onChangeCrossfader: (val: number) => void;
  onTogglePrimaryMute: () => void;
  onToggleSecondaryMute: () => void;
  onSendSong: (title: string) => void;
  onNavigate: (tab: 'connections' | 'audio' | 'dsp' | 'record' | 'more', sub?: string) => void;
  talkoverActive?: boolean;
  onToggleTalkover?: () => void;
  pttPressed?: boolean;
  onPttChange?: (active: boolean) => void;
  soundboardPads?: SoundboardPadMeta[];
  playingPadIds?: ReadonlySet<string>;
  onTriggerSoundboardPad?: (padId: string) => void;
  healthWarning?: string | null;
  onDraftSongChange?: (draft: string) => void;
  autoStopMinutes?: number;
  autoStopRemainingSec?: number | null;
  scheduledStartAt?: number | null;
  scheduledStartRemainingSec?: number | null;
  onSetAutoStopMinutes?: (minutes: number) => void;
  onSetScheduledStartAt?: (ts: number | null) => void;
  networkLabel?: string;
  networkOnline?: boolean;
  onUseSourceUsername?: () => void;
}) {
  const rawSongValue = currentRawSong ?? currentSong;
  const [songDraft, setSongDraft] = useState(rawSongValue);
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmRec, setConfirmRec] = useState(false);
  const [showMicCheck, setShowMicCheck] = useState(false);
  const [showTimerPanel, setShowTimerPanel] = useState(false);

  useEffect(() => {
    setSongDraft(rawSongValue);
  }, [rawSongValue]);

  const isLive = connectionState === 'live';
  const isBusy = connectionState === 'connecting' || connectionState === 'reconnecting';

  useEffect(() => {
    if (!isLive) setConfirmStop(false);
  }, [isLive]);

  useEffect(() => {
    if (isRecording) setConfirmRec(false);
  }, [isRecording]);

  const statusText =
    connectionState === 'live'
      ? 'On Air'
      : connectionState === 'connecting'
        ? 'Menghubungkan...'
        : connectionState === 'reconnecting'
          ? `Menyambung ulang${reconnectCountdown !== null ? ` (${reconnectCountdown}d)` : '...'}`
          : connectionState === 'error'
            ? 'Terputus'
            : 'Siap Siaran';

  const isWhip = activeServer?.type === 'whip' || (isLive && activePath === 'whip');
  const effectivePath: RelayPathChoice =
    isLive && (activePath === 'path1' || activePath === 'path2')
      ? activePath
      : config.relay.preferredPath;
  const path1Policy = relayServerConfig.path1Policy ?? DEFAULT_PATH1_POLICY;
  const effective = resolveEffectiveStreamParams({
    pathChoice: effectivePath,
    isWhip,
    audio: config.audio,
    encoding: config.encoding,
    policy: path1Policy,
    isCloudflareWorker: effectivePath === 'path2' || relayServerConfig.devWorkerConfigured,
    hasFfmpeg: relayServerConfig.builtInRelay.hasFfmpeg,
  });

  const minBr = path1Policy.allowedBitrates[0] ?? 32;
  const maxBr = path1Policy.allowedBitrates[path1Policy.allowedBitrates.length - 1] ?? 64;

  const isPath1Unavailable =
    !relayServerConfig.devWorkerConfigured && relayServerConfig.builtinRelayAvailable === false;

  const preferredPathSummary =
    activeServer?.type === 'whip'
      ? 'WebRTC WHIP (Langsung)'
      : config.relay.preferredPath === 'path1'
        ? isPath1Unavailable
          ? 'Jalur 1 · Belum tersedia (pilih Jalur 2)'
          : `${
              relayServerConfig.devWorkerConfigured
                ? `Jalur 1 · ${relayServerConfig.devWorkerLabel}`
                : 'Jalur 1 · Relay Bawaan'
            }${path1Policy.locked ? ` · ${minBr}–${maxBr} kbps` : ''}`
        : `Jalur 2 · ${config.relay.path2Label || 'Worker Backup'}`;

  const codecSummary = isWhip
    ? `Opus ${config.encoding.whipBitrateKbps} kbps · 48.0 kHz · ${config.encoding.whipStereo ? 'Stereo' : 'Mono'}`
    : `${effective.codec.toUpperCase()} ${effective.bitrate} kbps · ${(effective.sampleRate / 1000).toFixed(1)} kHz · ${
        effective.channels === 2 ? 'Stereo' : 'Mono'
      }`;

  const handlePrimaryBroadcastClick = () => {
    if (isLive || isBusy) {
      if (config.misc.confirmBeforeStop && isLive) {
        setConfirmStop(true);
        return;
      }
      onStopBroadcast();
    } else {
      onStartBroadcast();
    }
  };

  const handleRecordClick = () => {
    if (!isRecording && config.recording.askBeforeStart) {
      setConfirmRec(true);
      return;
    }
    onToggleRecord();
  };

  const handleSongSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = songDraft.trim();
    if (!trimmed) return;
    onSendSong(trimmed);
  };

  return (
    <section className="rounded-2xl bg-[#131518] border border-white/[0.08] p-4 sm:p-5 space-y-5">
      {/* Studio Console LCD Display */}
      <div className="rounded-xl bg-[#0D0F12] border border-white/[0.07] p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {isLive && (
              <span className="h-2 w-2 rounded-full bg-[#E5483F] shrink-0" aria-hidden="true" />
            )}
            <span
              className={`text-xs font-semibold tracking-wide whitespace-nowrap ${
                isLive
                  ? 'text-[#F87171]'
                  : connectionState === 'error'
                    ? 'text-[#FBBF24]'
                    : 'text-[#A1A7B3]'
              }`}
            >
              {statusText}
            </span>
            {!networkOnline && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[#FBBF24] whitespace-nowrap">
                <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Offline</span>
              </span>
            )}
            {networkOnline && networkLabel && networkLabel !== 'Online' && (
              <span className="hidden sm:inline text-[11px] text-[#6F7682] whitespace-nowrap">
                · {networkLabel}
              </span>
            )}
          </div>

          {isRecording ? (
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#FBBF24] font-mono-num whitespace-nowrap">
              <span className="h-2 w-2 rounded-full bg-[#F59E0B] shrink-0" aria-hidden="true" />
              <span>REC {formatDuration(recElapsedSec)}</span>
              {autoStopRemainingSec !== null ? (
                <span className="text-[#FCA5A5]">· Sisa {formatCountdown(autoStopRemainingSec)}</span>
              ) : (
                <span className="text-[#8B92A0]">· {formatBytes(recBytes)}</span>
              )}
            </div>
          ) : autoStopRemainingSec !== null ? (
            <span className="text-xs font-medium text-[#FCA5A5] font-mono-num whitespace-nowrap">
              Sisa {formatCountdown(autoStopRemainingSec)}
            </span>
          ) : scheduledStartRemainingSec !== null ? (
            <span className="text-xs font-medium text-[#FCD34D] font-mono-num whitespace-nowrap">
              Mulai {formatCountdown(scheduledStartRemainingSec)}
            </span>
          ) : (
            <span className="text-xs text-[#6F7682] font-mono-num whitespace-nowrap">
              {activeServer ? serverTypeLabel(activeServer.type) : 'Belum ada server'}
            </span>
          )}
        </div>

        <div className="flex items-end justify-between gap-4">
          <div className="font-mono-num text-3xl sm:text-4xl font-semibold tracking-tight text-[#F9FAFB] leading-none">
            {formatDuration(streamElapsedSec)}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 text-xs text-[#9CA3AF] font-mono-num">
            <span>{formatBytes(bytesSent)}</span>
            {isLive && latencyMs !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{latencyMs} ms</span>
              </>
            )}
            {(listeners !== null ||
              (config.stream.fetchListenerStats && activeServer && activeServer.type !== 'whip')) && (
              <>
                <span aria-hidden="true">·</span>
                {listeners !== null ? (
                  <span className="text-[#E5E7EB]">{listeners} pendengar</span>
                ) : (
                  <span
                    className="text-[#6F7682]"
                    title={
                      isLive
                        ? 'Menunggu atau server belum mengembalikan statistik pendengar'
                        : 'Jumlah pendengar aktif tampil saat On Air'
                    }
                  >
                    Pendengar: —
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-3 text-xs text-[#9CA3AF] min-w-0">
          <span className="truncate">
            {currentSong ? `Diputar: ${currentSong}` : codecSummary}
          </span>
          {effective.locked ? (
            <span className="text-[#9CA3AF] whitespace-nowrap shrink-0">
              {config.dsp.eqEnabled || config.dsp.compressorEnabled ? 'Terkunci · DSP' : 'Terkunci'}
            </span>
          ) : (
            (config.dsp.eqEnabled || config.dsp.compressorEnabled) && (
              <span className="text-[#D1D5DB] whitespace-nowrap shrink-0">DSP Aktif</span>
            )
          )}
        </div>
      </div>

      {/* Inline Confirmations & Errors */}
      {confirmStop && (
        <ConfirmBanner
          message="Hentikan siaran langsung sekarang?"
          confirmLabel="Hentikan"
          onConfirm={() => {
            setConfirmStop(false);
            onStopBroadcast();
          }}
          onCancel={() => setConfirmStop(false)}
        />
      )}

      {confirmRec && (
        <ConfirmBanner
          message={`Mulai merekam audio dalam format ${config.recording.codec.toUpperCase()}?`}
          confirmLabel="Mulai Rekam"
          tone="amber"
          onConfirm={() => {
            setConfirmRec(false);
            onToggleRecord();
          }}
          onCancel={() => setConfirmRec(false)}
        />
      )}

      {connectionError && !isLive && (() => {
        const showUseSourceHint =
          Boolean(onUseSourceUsername) &&
          /401|unauthorized|invalid password/i.test(connectionError) &&
          activeServer !== null &&
          (activeServer.type === 'icecast' || activeServer.type === 'radioco') &&
          activeServer.username.trim() !== '' &&
          activeServer.username.trim().toLowerCase() !== 'source';

        return (
          <div
            role="alert"
            className="rounded-xl bg-[#2A1717] border border-[#E5483F]/35 px-3.5 py-2.5 text-xs text-[#FCA5A5] leading-relaxed"
          >
            <p>{connectionError}</p>
            {showUseSourceHint && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5483F]/20 pt-2">
                <span className="text-[11px] text-[#FECACA]">
                  Sebagian server Icecast meminta username <span className="font-mono font-medium">source</span>, bukan username panel atau DJ.
                </span>
                <button
                  type="button"
                  onClick={onUseSourceUsername}
                  className="rounded-lg border border-[#F87171]/40 bg-[#3B1E1E] px-2.5 py-1 text-[11px] font-medium text-[#FEE2E2] transition-colors hover:bg-[#4A2525] cursor-pointer"
                >
                  Ganti ke username &quot;source&quot;
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {isLive && healthWarning && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl bg-[#1F1A10] border border-[#F59E0B]/35 px-3.5 py-2.5 text-xs text-[#FDE68A] leading-relaxed"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FBBF24]" aria-hidden="true" />
          <span>{healthWarning}</span>
        </div>
      )}

      {/* Stereo VU Meter */}
      {config.misc.showVuMeter && (
        <VuMeter
          meterRef={meterRef}
          style={config.misc.vuStyle}
          peakHold={config.misc.vuPeakHold}
          signalThresholdDb={config.audio.signalThresholdDb}
          silenceThresholdDb={config.audio.silenceThresholdDb}
          armed={armed}
          muted={masterMuted}
          onArm={onArmAudio}
        />
      )}

      {/* Pre-flight Mic/LUFS Check & Auto-Timer Quick Toggles */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-expanded={showMicCheck}
          onClick={() => {
            setShowMicCheck((v) => !v);
            setShowTimerPanel(false);
          }}
          className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
            showMicCheck
              ? 'bg-[#1D2129] border-[#E5483F]/45 text-[#F9FAFB]'
              : 'bg-[#16191F] border-white/[0.07] text-[#A1A7B3] hover:text-white'
          }`}
        >
          <Gauge className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Cek Mic &amp; LUFS</span>
        </button>

        <button
          type="button"
          aria-expanded={showTimerPanel}
          onClick={() => {
            setShowTimerPanel((v) => !v);
            setShowMicCheck(false);
          }}
          className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
            showTimerPanel || autoStopMinutes > 0 || scheduledStartAt !== null
              ? 'bg-[#1D2129] border-[#F59E0B]/40 text-[#FDE68A]'
              : 'bg-[#16191F] border-white/[0.07] text-[#A1A7B3] hover:text-white'
          }`}
        >
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="font-mono-num">
            {autoStopRemainingSec !== null
              ? formatCountdown(autoStopRemainingSec)
              : scheduledStartRemainingSec !== null
                ? `Jadwal ${formatCountdown(scheduledStartRemainingSec)}`
                : autoStopMinutes > 0
                  ? `Timer ${autoStopMinutes}m`
                  : 'Timer & Jadwal'}
          </span>
        </button>
      </div>

      {showMicCheck && (
        <MicCheckPanel
          meterRef={meterRef}
          armed={armed}
          muted={masterMuted}
          currentGainDb={config.dsp.streamGainDb}
          onArmAudio={onArmAudio}
          onApplyGainDb={onChangeStreamGain}
        />
      )}

      {showTimerPanel && onSetAutoStopMinutes && onSetScheduledStartAt && (
        <BroadcastTimerPanel
          autoStopMinutes={autoStopMinutes}
          autoStopRemainingSec={autoStopRemainingSec}
          scheduledStartAt={scheduledStartAt}
          scheduledStartRemainingSec={scheduledStartRemainingSec}
          isLive={isLive}
          onSetAutoStopMinutes={onSetAutoStopMinutes}
          onSetScheduledStartAt={onSetScheduledStartAt}
        />
      )}

      {/* Primary Transport Buttons */}
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={handlePrimaryBroadcastClick}
          className={`flex w-full min-h-[52px] items-center justify-center gap-2.5 rounded-xl px-5 text-sm font-semibold transition-all duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F] whitespace-nowrap ${
            isLive || isBusy
              ? 'bg-[#261B1B] text-[#FCA5A5] border border-[#E5483F]/50 hover:bg-[#312020]'
              : 'bg-[#E5483F] text-white hover:bg-[#d13b33]'
          }`}
        >
          {isBusy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>{connectionState === 'reconnecting' ? 'Batalkan' : 'Menghubungkan...'}</span>
            </>
          ) : isLive ? (
            <>
              <Square className="h-4 w-4 fill-current shrink-0" />
              <span>Hentikan Siaran</span>
            </>
          ) : (
            <>
              <Play className="h-4 w-4 fill-current shrink-0" />
              <span>Mulai Siaran</span>
            </>
          )}
        </button>

        <div className={`grid gap-2.5 ${isRecording ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <button
            type="button"
            onClick={handleRecordClick}
            className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold border transition-colors whitespace-nowrap ${
              isRecording
                ? 'bg-[#2A2212] border-[#F59E0B]/50 text-[#FCD34D] hover:bg-[#332915]'
                : 'bg-[#1A1D22] border-white/[0.08] text-[#E5E7EB] hover:bg-[#22262D]'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current shrink-0" />
                <span>Stop Rekam</span>
              </>
            ) : (
              <>
                <Circle className="h-3.5 w-3.5 fill-[#F59E0B] text-[#F59E0B] shrink-0" />
                <span>Rekam</span>
              </>
            )}
          </button>

          {isRecording && (
            <button
              type="button"
              onClick={onSplitRecord}
              className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold bg-[#1A1D22] border border-white/[0.08] text-[#E5E7EB] hover:bg-[#22262D] transition-colors whitespace-nowrap"
            >
              <Scissors className="h-3.5 w-3.5 shrink-0" />
              <span>Pisah</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMasterMute}
            aria-pressed={masterMuted}
            aria-label="Bisukan seluruh audio siaran"
            className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold border transition-colors whitespace-nowrap ${
              masterMuted
                ? 'bg-[#261B1B] border-[#E5483F]/45 text-[#FCA5A5]'
                : 'bg-[#1A1D22] border-white/[0.08] text-[#E5E7EB] hover:bg-[#22262D]'
            }`}
          >
            {masterMuted ? (
              <>
                <MicOff className="h-3.5 w-3.5 shrink-0" />
                <span>Dibisukan</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5 shrink-0" />
                <span>Bisu Siaran</span>
              </>
            )}
          </button>
        </div>

        {(onToggleTalkover || (config.audio.pttEnabled && onPttChange)) && (
          <div className="flex flex-wrap gap-2">
            {onToggleTalkover &&
              (config.audio.secondaryMode !== 'none' ||
                soundboardPads.length > 0 ||
                talkoverActive) && (
                <button
                  type="button"
                  aria-pressed={talkoverActive}
                  onClick={onToggleTalkover}
                  className={`flex flex-1 min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    talkoverActive
                      ? 'bg-[#2A2212] border-[#F59E0B]/55 text-[#FCD34D]'
                      : 'bg-[#1A1D22] border-white/[0.08] text-[#D1D5DB] hover:bg-[#22262D]'
                  }`}
                >
                  <Volume1 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{talkoverActive ? 'Talkover Aktif' : 'Talkover'}</span>
                </button>
              )}
            {config.audio.pttEnabled && onPttChange && (
              <button
                type="button"
                aria-pressed={pttPressed}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  onPttChange(true);
                }}
                onPointerUp={() => onPttChange(false)}
                onPointerCancel={() => onPttChange(false)}
                onLostPointerCapture={() => onPttChange(false)}
                className={`flex flex-1 min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors whitespace-nowrap touch-none select-none ${
                  pttPressed
                    ? 'bg-[#E5483F] border-[#E5483F] text-white'
                    : 'bg-[#1A1D22] border-white/[0.1] text-[#E5E7EB] hover:bg-[#22262D]'
                }`}
              >
                {pttPressed ? (
                  <Mic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <MicOff className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
                )}
                <span>{pttPressed ? 'Mic Terbuka (PTT)' : 'Tahan Bicara (PTT)'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Master Stream Gain Fader */}
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="master-gain-slider" className="text-xs font-medium text-[#A1A7B3]">
            Gain Siaran
          </label>
          <div className="flex items-center gap-2">
            <span className="font-mono-num text-xs font-medium text-[#F3F4F6]">
              {formatDb(config.dsp.streamGainDb)}
            </span>
            {Math.abs(config.dsp.streamGainDb) > 0.05 && (
              <button
                type="button"
                onClick={() => onChangeStreamGain(0)}
                aria-label="Reset gain ke 0 dB"
                className="text-[#8B92A0] hover:text-white p-1 rounded"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <input
          id="master-gain-slider"
          type="range"
          min={-24}
          max={24}
          step={0.5}
          value={config.dsp.streamGainDb}
          onChange={(e) => onChangeStreamGain(Number(e.target.value))}
          onDoubleClick={() => onChangeStreamGain(0)}
          className="studio-slider studio-slider-accent w-full"
        />
        <div className="flex justify-between font-mono-num text-[11px] text-[#6F7682]">
          <span>-24</span>
          <span>0 dB</span>
          <span>+24</span>
        </div>
      </div>

      {/* Dual-Input Crossfader (when secondary source active) */}
      {config.audio.secondaryMode !== 'none' && (
        <div className="space-y-2 pt-3 border-t border-white/[0.06]">
          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={onTogglePrimaryMute}
              className={`inline-flex items-center gap-1 font-medium ${
                config.audio.primaryMuted ? 'text-[#F87171]' : 'text-[#A1A7B3] hover:text-white'
              }`}
            >
              {config.audio.primaryMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>Utama</span>
            </button>
            <span className="font-mono-num text-[11px] text-[#8B92A0]">Crossfader</span>
            <button
              type="button"
              onClick={onToggleSecondaryMute}
              className={`inline-flex items-center gap-1 font-medium ${
                config.audio.secondaryMuted ? 'text-[#F87171]' : 'text-[#A1A7B3] hover:text-white'
              }`}
            >
              <span>Sekunder</span>
              {config.audio.secondaryMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
          </div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={config.audio.crossfader}
            onChange={(e) => onChangeCrossfader(Number(e.target.value))}
            onDoubleClick={() => onChangeCrossfader(0)}
            aria-label="Crossfader input utama dan sekunder"
            className="studio-slider w-full"
          />
        </div>
      )}

      {/* Collapsible Soundboard Mini Strip (only rendered when >=1 pad has audio) */}
      {onTriggerSoundboardPad && playingPadIds && (
        <SoundboardMiniStrip
          pads={soundboardPads}
          playingIds={playingPadIds}
          onTriggerPad={onTriggerSoundboardPad}
        />
      )}

      {/* Quick Song Update */}
      <form onSubmit={handleSongSubmit} className="pt-3 border-t border-white/[0.06] space-y-2">
        <label htmlFor="quick-song-input" className="block text-xs font-medium text-[#A1A7B3]">
          Kirim judul siaran cepat
        </label>
        <div className="flex items-center gap-2">
          <input
            id="quick-song-input"
            type="text"
            value={songDraft}
            onChange={(e) => {
              const v = e.target.value;
              setSongDraft(v);
              onDraftSongChange?.(v);
            }}
            placeholder="Judul / Pengisi Siaran"
            className="min-w-0 flex-1 min-h-[44px] rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3.5 text-base sm:text-sm text-[#F3F4F6] placeholder:text-[#6B7280] focus:border-[#E5483F]/70 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!songDraft.trim() || !activeServer || activeServer.type === 'whip'}
            aria-label="Kirim judul siaran"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#22262E] border border-white/[0.09] px-3.5 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2A2F39] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Kirim</span>
          </button>
        </div>
      </form>

      {/* Active Server & Relay Path Shortcuts */}
      <div className="pt-2 border-t border-white/[0.06] divide-y divide-white/[0.06]">
        <button
          type="button"
          onClick={() => onNavigate('connections', 'servers')}
          className="flex w-full min-h-[50px] items-center justify-between gap-3 py-2 text-left hover:opacity-90 transition-opacity"
        >
          <div className="min-w-0">
            <span className="block text-xs text-[#8B92A0]">Server tujuan</span>
            <span className="block text-sm font-medium text-[#F3F4F6] truncate">
              {activeServer
                ? activeServer.type === 'whip'
                  ? activeServer.name
                  : `${activeServer.name} · ${activeServer.host || 'Host kosong'}`
                : 'Tambah server Icecast / SHOUTcast / WHIP'}
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-[#6F7682] shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('connections', 'relay')}
          className="flex w-full min-h-[50px] items-center justify-between gap-3 py-2 text-left hover:opacity-90 transition-opacity"
        >
          <div className="min-w-0">
            <span className="block text-xs text-[#8B92A0]">Jalur pengiriman</span>
            <span className="block text-sm font-medium text-[#F3F4F6] truncate">
              {isLive && activePathLabel ? activePathLabel : preferredPathSummary}
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-[#6F7682] shrink-0" />
        </button>
      </div>
    </section>
  );
}
