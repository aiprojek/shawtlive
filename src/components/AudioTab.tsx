import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Lock,
  MonitorSpeaker,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  SkipBack,
  SkipForward,
  Upload,
  X,
} from 'lucide-react';
import {
  BITRATE_OPTIONS,
  BUFFER_SIZE_OPTIONS,
  DEFAULT_PATH1_POLICY,
  SAMPLE_RATE_OPTIONS,
  resolveEffectiveStreamParams,
} from '../types/broadcast';
import type {
  AudioCodec,
  AudioSettings,
  ChannelRouting,
  EncodingSettings,
  RelayPathChoice,
  RelayServerConfig,
  SecondarySourceMode,
  ServerType,
} from '../types/broadcast';
import { formatDb, formatDuration } from '../utils/config';
import type { SoundboardPadMeta } from '../utils/localDb';
import { SoundboardPanel } from './SoundboardPanel';
import {
  FieldLabel,
  SectionHeading,
  StudioInput,
  StudioSelect,
  ToggleSwitch,
} from './ui/Controls';

export interface DeckTrack {
  id: string;
  file: File;
  name: string;
}

export function AudioTab({
  audio,
  encoding,
  activeServerType,
  relayPath,
  relayServerConfig,
  path1MaxSlots,
  inputDevices,
  outputDevices,
  deckTrackName,
  deckQueue,
  deckActiveIndex,
  deckLoopQueue,
  songUpdateFromDeck,
  getDeckAudioEl,
  soundboardPads,
  playingPadIds,
  isLive,
  deHumEnabled,
  onToggleDeHum,
  onRefreshDevices,
  onChangeAudio,
  onChangeEncoding,
  onCaptureDisplay,
  onAddDeckFiles,
  onSelectDeckTrack,
  onRemoveDeckTrack,
  onMoveDeckTrack,
  onPrevDeckTrack,
  onNextDeckTrack,
  onToggleDeckLoopQueue,
  onClearDeckQueue,
  onToggleSongUpdateFromDeck,
  onLoadSoundboardPad,
  onRenameSoundboardPad,
  onDeleteSoundboardPad,
  onTriggerSoundboardPad,
  onOpenRelay,
}: {
  audio: AudioSettings;
  encoding: EncodingSettings;
  activeServerType: ServerType | null;
  relayPath: RelayPathChoice;
  relayServerConfig: RelayServerConfig;
  path1MaxSlots?: number;
  inputDevices: MediaDeviceInfo[];
  outputDevices: MediaDeviceInfo[];
  deckTrackName: string;
  deckQueue: DeckTrack[];
  deckActiveIndex: number;
  deckLoopQueue: boolean;
  songUpdateFromDeck: boolean;
  getDeckAudioEl: () => HTMLAudioElement | null;
  soundboardPads: SoundboardPadMeta[];
  playingPadIds: ReadonlySet<string>;
  isLive: boolean;
  deHumEnabled: boolean;
  onToggleDeHum: (next: boolean) => void;
  onRefreshDevices: () => void;
  onChangeAudio: (patch: Partial<AudioSettings>, reattachMic?: boolean) => void;
  onChangeEncoding: (patch: Partial<EncodingSettings>) => void;
  onCaptureDisplay: () => void;
  onAddDeckFiles: (files: FileList) => void;
  onSelectDeckTrack: (index: number) => void;
  onRemoveDeckTrack: (index: number) => void;
  onMoveDeckTrack: (from: number, to: number) => void;
  onPrevDeckTrack: () => void;
  onNextDeckTrack: () => void;
  onToggleDeckLoopQueue: () => void;
  onClearDeckQueue: () => void;
  onToggleSongUpdateFromDeck: (next: boolean) => void;
  onLoadSoundboardPad: (padId: string, file: File) => void;
  onRenameSoundboardPad: (padId: string, label: string) => void;
  onDeleteSoundboardPad: (padId: string) => void;
  onTriggerSoundboardPad: (padId: string) => void;
  onOpenRelay: () => void;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [deckPlaying, setDeckPlaying] = useState(false);
  const [deckPos, setDeckPos] = useState(0);
  const [deckDur, setDeckDur] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (audio.secondaryMode !== 'file') return;
    const id = window.setInterval(() => {
      const el = getDeckAudioEl();
      if (!el) return;
      const nextPlaying = !el.paused;
      const nextPos = el.currentTime || 0;
      const nextDur = Number.isFinite(el.duration) ? el.duration : 0;
      setDeckPlaying((prev) => (prev === nextPlaying ? prev : nextPlaying));
      setDeckPos((prev) => (prev === nextPos ? prev : nextPos));
      setDeckDur((prev) => (prev === nextDur ? prev : nextDur));
    }, 300);
    return () => clearInterval(id);
  }, [audio.secondaryMode, getDeckAudioEl]);

  const toggleDeckPlay = () => {
    const el = getDeckAudioEl();
    if (!el || !el.src) {
      if (deckQueue.length > 0) onSelectDeckTrack(deckActiveIndex >= 0 ? deckActiveIndex : 0);
      return;
    }
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const isWhip = activeServerType === 'whip';
  const effective = resolveEffectiveStreamParams({
    pathChoice: relayPath,
    isWhip,
    audio,
    encoding,
    policy: relayServerConfig.path1Policy ?? DEFAULT_PATH1_POLICY,
    isCloudflareWorker: relayPath === 'path2' || relayServerConfig.devWorkerConfigured,
    hasFfmpeg: relayServerConfig.builtInRelay.hasFfmpeg,
  });
  const bufferMs = ((effective.bufferSize / effective.sampleRate) * 1000).toFixed(1);
  const displayPath1Max = path1MaxSlots ?? relayServerConfig.builtInRelay.max;
  const isClientMp3 = effective.engine === 'client-mp3';
  const hasLibfdkAac = Boolean(relayServerConfig.builtInRelay.hasLibfdkAac);

  return (
    <div className="space-y-6">
      {/* Primary Input */}
      <div className="space-y-4">
        <SectionHeading
          title="Perangkat Input Utama"
          description="Pilih mikrofon, mixer USB, atau sound card virtual (Voicemeeter / BlackHole)."
          action={
            <button
              type="button"
              onClick={onRefreshDevices}
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Muat Ulang</span>
            </button>
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <FieldLabel htmlFor="primary-dev" label="Mikrofon / input" />
            <StudioSelect
              id="primary-dev"
              value={audio.primaryDeviceId}
              onChange={(e) => onChangeAudio({ primaryDeviceId: e.target.value }, true)}
            >
              <option value="default">Default sistem</option>
              {inputDevices
                .filter((d) => d.deviceId && d.deviceId !== 'default')
                .map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Input Audio ${i + 1}`}
                  </option>
                ))}
            </StudioSelect>
          </div>
          <div>
            <FieldLabel htmlFor="routing-sel" label="Rute kanal (channel routing)" />
            <StudioSelect
              id="routing-sel"
              value={audio.routing}
              onChange={(e) => onChangeAudio({ routing: e.target.value as ChannelRouting })}
            >
              <option value="stereo">Stereo (L / R)</option>
              <option value="mono">Mono (gabung L + R)</option>
              <option value="left">Kiri saja (L ke L & R)</option>
              <option value="right">Kanan saja (R ke L & R)</option>
              <option value="swap">Tukar (R / L)</option>
            </StudioSelect>
          </div>
        </div>

        <div>
          <FieldLabel htmlFor="pri-gain" label="Gain input utama" value={formatDb(audio.primaryGainDb)} />
          <input
            id="pri-gain"
            type="range"
            min={-24}
            max={24}
            step={0.5}
            value={audio.primaryGainDb}
            onChange={(e) => onChangeAudio({ primaryGainDb: Number(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1 pt-1">
          <ToggleSwitch
            checked={audio.echoCancellation}
            onChange={(v) => onChangeAudio({ echoCancellation: v }, true)}
            label="Peredam gema browser (Echo Cancellation)"
            description="Matikan saat menyiarkan audio program atau memakai audio interface agar suara tidak terkompresi."
          />
          <ToggleSwitch
            checked={audio.noiseSuppression}
            onChange={(v) => onChangeAudio({ noiseSuppression: v }, true)}
            label="Reduksi bising browser (Noise Suppression)"
          />
          <ToggleSwitch
            checked={audio.autoGainControl}
            onChange={(v) => onChangeAudio({ autoGainControl: v }, true)}
            label="Kontrol gain otomatis browser (AGC)"
            description="Matikan jika suara dengung ruangan membesar otomatis saat Anda berhenti berbicara."
          />
          <ToggleSwitch
            checked={deHumEnabled}
            onChange={onToggleDeHum}
            label="Peredam dengung & bising studio (De-Hum 50/60 Hz)"
            description="Filter khusus untuk memotong dengung listrik 50/60 Hz dan bising latar di luar pemrosesan browser."
          />
        </div>
      </div>

      {/* Secondary Input (BUTT Dual-Device + Web Deck) */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <SectionHeading
          title="Input Audio Sekunder"
          description="Gabungkan mikrofon kedua, audio tab/sistem, file audio lokal, atau nada kalibrasi dengan crossfader."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <FieldLabel htmlFor="sec-mode" label="Sumber sekunder" />
            <StudioSelect
              id="sec-mode"
              value={audio.secondaryMode}
              onChange={(e) => onChangeAudio({ secondaryMode: e.target.value as SecondarySourceMode })}
            >
              <option value="none">Nonaktif</option>
              <option value="device">Perangkat mikrofon / input lain</option>
              <option value="display">Audio tab / layar sistem</option>
              <option value="file">File audio lokal (Jingle / Latar / Rekaman)</option>
              <option value="tone">Nada uji kalibrasi (Sine)</option>
            </StudioSelect>
          </div>

          {audio.secondaryMode === 'device' && (
            <div>
              <FieldLabel htmlFor="sec-dev" label="Pilih perangkat kedua" />
              <StudioSelect
                id="sec-dev"
                value={audio.secondaryDeviceId}
                onChange={(e) => onChangeAudio({ secondaryDeviceId: e.target.value })}
              >
                <option value="default">Default sistem</option>
                {inputDevices
                  .filter((d) => d.deviceId && d.deviceId !== 'default')
                  .map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Input Audio ${i + 1}`}
                    </option>
                  ))}
              </StudioSelect>
            </div>
          )}

          {audio.secondaryMode === 'display' && (
            <div className="flex items-end">
              <button
                type="button"
                onClick={onCaptureDisplay}
                className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#22262E] border border-white/[0.09] px-4 text-xs font-semibold text-white hover:bg-[#2B303A]"
              >
                <MonitorSpeaker className="h-4 w-4" />
                <span>Pilih Tab / Audio Layar</span>
              </button>
            </div>
          )}

          {audio.secondaryMode === 'tone' && (
            <div>
              <FieldLabel htmlFor="tone-freq" label="Frekuensi nada uji" />
              <StudioSelect
                id="tone-freq"
                value={audio.toneFreqHz}
                onChange={(e) => onChangeAudio({ toneFreqHz: Number(e.target.value) === 440 ? 440 : 1000 })}
              >
                <option value={1000}>1000 Hz (Standar EBU)</option>
                <option value={440}>440 Hz (Nada A4)</option>
              </StudioSelect>
            </div>
          )}
        </div>

        {audio.secondaryMode === 'file' && (
          <div className="rounded-xl bg-[#101215] border border-white/[0.08] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="block text-xs text-[#8B92A0]">
                  Deck audio {deckQueue.length > 0 ? `· ${deckActiveIndex + 1}/${deckQueue.length}` : ''}
                </span>
                <span className="block text-sm font-medium text-[#F3F4F6] truncate">
                  {deckTrackName || 'Belum ada file dipilih'}
                </span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onAddDeckFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#22262E] border border-white/[0.08] px-3 text-xs font-medium text-[#F3F4F6] hover:bg-[#2B303A] whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Tambah Audio</span>
              </button>
            </div>

            {deckTrackName && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deckQueue.length <= 1}
                    onClick={onPrevDeckTrack}
                    aria-label="Trek sebelumnya"
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.08] text-[#E5E7EB] hover:bg-[#23272F] disabled:opacity-35 shrink-0"
                  >
                    <SkipBack className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleDeckPlay}
                    aria-label={deckPlaying ? 'Jeda' : 'Putar'}
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E5483F] text-white shrink-0"
                  >
                    {deckPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                  </button>
                  <button
                    type="button"
                    disabled={deckQueue.length <= 1}
                    onClick={onNextDeckTrack}
                    aria-label="Trek berikutnya"
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.08] text-[#E5E7EB] hover:bg-[#23272F] disabled:opacity-35 shrink-0"
                  >
                    <SkipForward className="h-4 w-4" />
                  </button>
                  <div className="flex-1 min-w-0 space-y-1 px-1">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, deckDur)}
                      step={0.5}
                      value={Math.min(deckPos, Math.max(1, deckDur))}
                      onChange={(e) => {
                        const el = getDeckAudioEl();
                        if (el) el.currentTime = Number(e.target.value);
                        setDeckPos(Number(e.target.value));
                      }}
                      className="studio-slider w-full"
                      aria-label="Posisi pemutaran"
                    />
                    <div className="flex justify-between font-mono-num text-[11px] text-[#8B92A0]">
                      <span>{formatDuration(deckPos)}</span>
                      <span>{formatDuration(deckDur)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleDeckLoopQueue}
                    aria-pressed={deckLoopQueue}
                    aria-label="Ulangi antrean"
                    title="Ulangi antrean audio"
                    className={`flex h-10 w-10 items-center justify-center rounded-xl border shrink-0 ${
                      deckLoopQueue
                        ? 'bg-[#252A33] border-[#E5483F]/60 text-[#F87171]'
                        : 'bg-[#1A1D22] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    <Repeat className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {deckQueue.length > 0 && (
              <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
                <div className="flex items-center justify-between text-[11px] text-[#8B92A0]">
                  <span>Antrean Putar ({deckQueue.length})</span>
                  <button
                    type="button"
                    onClick={onClearDeckQueue}
                    className="text-[#9CA3AF] hover:text-[#F87171]"
                  >
                    Kosongkan
                  </button>
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-white/[0.05] rounded-xl border border-white/[0.07] bg-[#0C0E11]">
                  {deckQueue.map((track, idx) => {
                    const active = idx === deckActiveIndex;
                    return (
                      <div
                        key={track.id}
                        className={`flex items-center gap-2 px-2.5 py-2 text-xs ${
                          active ? 'bg-[#1F1718] text-[#F9FAFB]' : 'text-[#C7CCD6]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectDeckTrack(idx)}
                          className="flex flex-1 items-center gap-2 text-left min-w-0"
                        >
                          <span className="font-mono-num text-[10px] text-[#6F7682] w-4 shrink-0">
                            {idx + 1}
                          </span>
                          <span className="truncate font-medium">{track.name}</span>
                        </button>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => onMoveDeckTrack(idx, idx - 1)}
                            aria-label={`Pindahkan ${track.name} ke atas`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B92A0] hover:text-white disabled:opacity-25"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === deckQueue.length - 1}
                            onClick={() => onMoveDeckTrack(idx, idx + 1)}
                            aria-label={`Pindahkan ${track.name} ke bawah`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B92A0] hover:text-white disabled:opacity-25"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveDeckTrack(idx)}
                            aria-label={`Hapus ${track.name} dari antrean`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B92A0] hover:text-[#F87171]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="border-t border-white/[0.06] pt-1">
              <ToggleSwitch
                checked={songUpdateFromDeck}
                onChange={onToggleSongUpdateFromDeck}
                label="Kirim judul siaran otomatis saat audio berganti"
                description="Memakai nama file (tanpa ekstensi) sebagai judul siaran saat sedang live."
              />
            </div>
          </div>
        )}

        {audio.secondaryMode !== 'none' && (
          <div>
            <FieldLabel
              htmlFor="sec-gain"
              label={audio.secondaryMode === 'tone' ? 'Level nada uji' : 'Gain input sekunder'}
              value={formatDb(audio.secondaryMode === 'tone' ? audio.toneLevelDb : audio.secondaryGainDb)}
            />
            <input
              id="sec-gain"
              type="range"
              min={-36}
              max={12}
              step={0.5}
              value={audio.secondaryMode === 'tone' ? audio.toneLevelDb : audio.secondaryGainDb}
              onChange={(e) =>
                audio.secondaryMode === 'tone'
                  ? onChangeAudio({ toneLevelDb: Number(e.target.value) })
                  : onChangeAudio({ secondaryGainDb: Number(e.target.value) })
              }
              className="studio-slider w-full"
            />
          </div>
        )}
      </div>

      {/* Talkover / Auto-Ducking & Push-to-Talk */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <SectionHeading
          title="Talkover, Auto-Ducking & Push-to-Talk"
          description="Mengecilkan audio latar & soundboard secara halus saat penyiar berbicara, atau menahan mikrofon tertutup hingga tombol bicara ditekan."
        />
        <div className="space-y-1">
          <ToggleSwitch
            checked={audio.duckingEnabled}
            onChange={(v) => onChangeAudio({ duckingEnabled: v })}
            label="Auto-Ducking otomatis dari mikrofon utama"
            description="Menurunkan volume input sekunder dan soundboard saat suara mikrofon melewati ambang."
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <FieldLabel
              htmlFor="duck-depth"
              label="Redaman audio latar (Talkover/Duck)"
              value={`${audio.duckingDepthDb} dB`}
            />
            <input
              id="duck-depth"
              type="range"
              min={-30}
              max={-3}
              step={1}
              value={audio.duckingDepthDb}
              onChange={(e) => onChangeAudio({ duckingDepthDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          {audio.duckingEnabled && (
            <>
              <div>
                <FieldLabel
                  htmlFor="duck-thr"
                  label="Ambang pemicu mic"
                  value={`${audio.duckingThresholdDb} dB`}
                />
                <input
                  id="duck-thr"
                  type="range"
                  min={-55}
                  max={-10}
                  step={1}
                  value={audio.duckingThresholdDb}
                  onChange={(e) => onChangeAudio({ duckingThresholdDb: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
              <div>
                <FieldLabel
                  htmlFor="duck-rel"
                  label="Waktu pulih (release)"
                  value={`${audio.duckingReleaseMs} ms`}
                />
                <input
                  id="duck-rel"
                  type="range"
                  min={150}
                  max={2000}
                  step={50}
                  value={audio.duckingReleaseMs}
                  onChange={(e) => onChangeAudio({ duckingReleaseMs: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            </>
          )}
        </div>
        <ToggleSwitch
          checked={audio.pttEnabled}
          onChange={(v) => onChangeAudio({ pttEnabled: v })}
          label="Mode Push-to-Talk (PTT)"
          description="Mikrofon utama dibisukan hingga Anda menahan tombol Tahan Bicara di konsol atau tombol Spasi."
        />
      </div>

      {/* Soundboard / Jingle Pad */}
      <div className="border-t border-white/[0.07] pt-5">
        <SoundboardPanel
          pads={soundboardPads}
          playingIds={playingPadIds}
          gainDb={audio.soundboardGainDb}
          onChangeGain={(db) => onChangeAudio({ soundboardGainDb: db })}
          onLoadPad={onLoadSoundboardPad}
          onRenamePad={onRenameSoundboardPad}
          onDeletePad={onDeleteSoundboardPad}
          onTriggerPad={onTriggerSoundboardPad}
        />
      </div>

      {/* Headphone Monitor */}
      <div className="border-t border-white/[0.07] pt-5 space-y-3">
        <ToggleSwitch
          checked={audio.monitorEnabled}
          onChange={(v) => onChangeAudio({ monitorEnabled: v })}
          label="Monitor headphone (dengar balik)"
          description="Gunakan headphone agar tidak terjadi umpan balik (feedback) ke mikrofon."
        />
        {audio.monitorEnabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <FieldLabel htmlFor="mon-gain" label="Volume monitor" value={formatDb(audio.monitorGainDb)} />
              <input
                id="mon-gain"
                type="range"
                min={-36}
                max={6}
                step={0.5}
                value={audio.monitorGainDb}
                onChange={(e) => onChangeAudio({ monitorGainDb: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
            {outputDevices.length > 0 && (
              <div>
                <FieldLabel htmlFor="mon-dev" label="Perangkat output" />
                <StudioSelect
                  id="mon-dev"
                  value={audio.monitorDeviceId}
                  onChange={(e) => onChangeAudio({ monitorDeviceId: e.target.value })}
                >
                  <option value="default">Default sistem</option>
                  {outputDevices
                    .filter((d) => d.deviceId && d.deviceId !== 'default')
                    .map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Output Audio ${i + 1}`}
                      </option>
                    ))}
                </StudioSelect>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Streaming Encoder */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <SectionHeading
          title="Encoder Siaran"
          description={
            isLive
              ? 'Hentikan siaran sementara untuk mengubah codec, sample rate, atau bitrate.'
              : 'Atur format dan kualitas streaming sesuai batas server dan bandwidth Anda.'
          }
        />

        {isWhip ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <FieldLabel htmlFor="whip-br" label="Bitrate Opus WebRTC (kbps)" value={`${encoding.whipBitrateKbps} kbps`} />
                <input
                  id="whip-br"
                  type="range"
                  min={24}
                  max={320}
                  step={8}
                  disabled={isLive}
                  value={encoding.whipBitrateKbps}
                  onChange={(e) => onChangeEncoding({ whipBitrateKbps: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
              <div className="space-y-1">
                <ToggleSwitch
                  checked={encoding.whipStereo}
                  onChange={(v) => onChangeEncoding({ whipStereo: v })}
                  disabled={isLive}
                  label="Opus Stereo"
                />
                <ToggleSwitch
                  checked={encoding.whipFec}
                  onChange={(v) => onChangeEncoding({ whipFec: v })}
                  disabled={isLive}
                  label="Koreksi paket hilang (In-band FEC)"
                />
                <ToggleSwitch
                  checked={encoding.whipDtx}
                  onChange={(v) => onChangeEncoding({ whipDtx: v })}
                  disabled={isLive}
                  label="Hemat data saat hening (DTX)"
                />
              </div>
            </div>
          </div>
        ) : (
          <>
            {effective.locked && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#101215] border border-white/[0.08] px-3.5 py-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Lock className="h-4 w-4 text-[#9CA3AF] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 text-xs leading-relaxed">
                    <p className="font-medium text-[#F3F4F6]">
                      Profil aman Jalur 1 aktif (maks. {displayPath1Max} slot)
                    </p>
                    <p className="text-[#9CA3AF] mt-0.5">
                      Format dikunci ke MP3 Mono · 44.1 kHz · CBR · {effective.allowedBitrates[0] ?? 32}–{effective.allowedBitrates[effective.allowedBitrates.length - 1] ?? 64} kbps agar stabil untuk siaran bersama. Pengaturan pribadi Anda tetap tersimpan untuk Jalur 2 atau WebRTC WHIP.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenRelay}
                  className="flex min-h-[44px] items-center justify-center rounded-xl bg-[#22262E] border border-white/[0.09] px-3.5 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2A2F39] whitespace-nowrap shrink-0"
                >
                  Buka Jalur 2
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <FieldLabel htmlFor="enc-engine" label="Mesin encoding" value={effective.locked ? 'Terkunci' : undefined} />
                <StudioSelect
                  id="enc-engine"
                  disabled={isLive || effective.locked}
                  value={effective.engine}
                  onChange={(e) => {
                    const engine = e.target.value === 'server-ffmpeg' ? 'server-ffmpeg' : 'client-mp3';
                    onChangeEncoding({
                      engine,
                      codec: engine === 'client-mp3' ? 'mp3' : encoding.codec,
                    });
                  }}
                >
                  <option value="client-mp3">Web Worker Browser (MP3 · cocok Cloudflare Worker)</option>
                  <option
                    value="server-ffmpeg"
                    disabled={
                      effective.locked ||
                      relayPath === 'path2' ||
                      relayServerConfig.devWorkerConfigured ||
                      !relayServerConfig.builtInRelay.hasFfmpeg
                    }
                  >
                    Relay Server FFmpeg (MP3, OGG, Opus, AAC+, FLAC)
                    {effective.locked
                      ? ' — dikunci pada Jalur 1'
                      : relayPath === 'path2' || relayServerConfig.devWorkerConfigured
                        ? ' — tidak didukung di Cloudflare Worker'
                        : !relayServerConfig.builtInRelay.hasFfmpeg
                          ? ' — tidak tersedia'
                          : ''}
                  </option>
                </StudioSelect>
              </div>

              <div>
                <FieldLabel htmlFor="enc-codec" label="Codec" value={effective.locked ? 'Terkunci' : undefined} />
                <StudioSelect
                  id="enc-codec"
                  disabled={isLive || effective.locked || effective.engine === 'client-mp3'}
                  value={effective.codec}
                  onChange={(e) => onChangeEncoding({ codec: e.target.value as AudioCodec })}
                >
                  <option value="mp3">MP3 (LAME)</option>
                  <option value="ogg">OGG / Vorbis</option>
                  <option value="opus">Opus (Ogg)</option>
                  <option value="aac">AAC / AAC+</option>
                  <option value="flac">FLAC (Lossless)</option>
                </StudioSelect>
              </div>

              <div>
                <FieldLabel
                  htmlFor="enc-br"
                  label="Bitrate"
                  value={
                    effective.locked
                      ? `${effective.allowedBitrates[0] ?? 32}–${effective.allowedBitrates[effective.allowedBitrates.length - 1] ?? 64} kbps`
                      : undefined
                  }
                />
                <StudioSelect
                  id="enc-br"
                  disabled={isLive || effective.codec === 'flac'}
                  value={effective.bitrate}
                  onChange={(e) => onChangeEncoding({ bitrate: Number(e.target.value) })}
                >
                  {effective.allowedBitrates.map((br) => (
                    <option key={br} value={br}>
                      {br} kbps
                    </option>
                  ))}
                </StudioSelect>
              </div>

              <div>
                <FieldLabel htmlFor="enc-sr" label="Sample rate" value={effective.locked ? 'Terkunci' : undefined} />
                <StudioSelect
                  id="enc-sr"
                  disabled={isLive || effective.locked}
                  value={effective.sampleRate}
                  onChange={(e) =>
                    onChangeAudio({ sampleRate: Number(e.target.value) as AudioSettings['sampleRate'] })
                  }
                >
                  {SAMPLE_RATE_OPTIONS.map((sr) => (
                    <option key={sr} value={sr}>
                      {sr} Hz
                    </option>
                  ))}
                </StudioSelect>
              </div>

              <div>
                <FieldLabel htmlFor="enc-ch" label="Kanal" value={effective.locked ? 'Terkunci' : undefined} />
                <StudioSelect
                  id="enc-ch"
                  disabled={isLive || effective.locked}
                  value={effective.channels}
                  onChange={(e) => onChangeAudio({ channels: Number(e.target.value) === 1 ? 1 : 2 })}
                >
                  <option value={2}>Stereo</option>
                  <option value={1}>Mono</option>
                </StudioSelect>
              </div>

              <div className="sm:col-span-2">
                <FieldLabel
                  htmlFor="enc-buf"
                  label="Ukuran buffer AudioWorklet"
                  value={`${effective.bufferSize} sampel (~${bufferMs} ms) · batch ${effective.batchMs} ms`}
                />
                <StudioSelect
                  id="enc-buf"
                  disabled={isLive || effective.locked}
                  value={effective.bufferSize}
                  onChange={(e) =>
                    onChangeAudio({ bufferSize: Number(e.target.value) as AudioSettings['bufferSize'] })
                  }
                >
                  {BUFFER_SIZE_OPTIONS.map((bs) => (
                    <option key={bs} value={bs}>
                      {bs} sampel ({((bs / effective.sampleRate) * 1000).toFixed(1)} ms)
                    </option>
                  ))}
                </StudioSelect>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full min-h-[42px] items-center justify-between rounded-xl bg-[#131518] border border-white/[0.08] px-3.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1A1D22]"
            >
              <span>Pengaturan lanjutan codec ({effective.codec.toUpperCase()})</span>
              {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {showAdvanced && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 rounded-xl bg-[#101215] border border-white/[0.07] p-3.5">
                {effective.codec !== 'flac' && (
                  <div>
                    <FieldLabel
                      htmlFor="adv-brmode"
                      label="Mode bitrate"
                      value={effective.locked ? 'Terkunci' : isClientMp3 ? 'CBR' : undefined}
                    />
                    <StudioSelect
                      id="adv-brmode"
                      disabled={isLive || effective.locked || isClientMp3}
                      value={isClientMp3 ? 'cbr' : effective.bitrateMode}
                      onChange={(e) =>
                        onChangeEncoding({ bitrateMode: e.target.value as EncodingSettings['bitrateMode'] })
                      }
                    >
                      <option value="cbr">CBR (Konstan)</option>
                      <option value="vbr">VBR (Variabel)</option>
                      {effective.codec === 'mp3' && <option value="abr">ABR (Rata-rata)</option>}
                    </StudioSelect>
                  </div>
                )}

                {effective.codec === 'mp3' && (
                  <>
                    <div>
                      <FieldLabel
                        htmlFor="adv-mp3-st"
                        label="Mode stereo"
                        value={effective.locked ? 'Mono' : isClientMp3 ? 'Standar' : undefined}
                      />
                      <StudioSelect
                        id="adv-mp3-st"
                        disabled={isLive || effective.locked || isClientMp3}
                        value={encoding.mp3StereoMode}
                        onChange={(e) =>
                          onChangeEncoding({ mp3StereoMode: e.target.value as EncodingSettings['mp3StereoMode'] })
                        }
                      >
                        <option value="auto">Otomatis</option>
                        <option value="joint">Joint Stereo</option>
                        <option value="stereo">Stereo</option>
                      </StudioSelect>
                    </div>
                    <div>
                      <FieldLabel htmlFor="adv-mp3-q" label="Kualitas VBR/LAME (0 terbaik)" value={String(encoding.mp3Quality)} />
                      <StudioInput
                        id="adv-mp3-q"
                        type="number"
                        min={0}
                        max={9}
                        disabled={isLive || effective.locked || isClientMp3}
                        value={encoding.mp3Quality}
                        onChange={(e) => {
                          if (e.target.value === '') return;
                          onChangeEncoding({ mp3Quality: Math.max(0, Math.min(9, Number(e.target.value) || 0)) });
                        }}
                      />
                    </div>
                    {isClientMp3 && !effective.locked && (
                      <p className="sm:col-span-2 text-xs text-[#8B92A0] leading-relaxed">
                        Mode bitrate, mode stereo, dan kualitas VBR/LAME hanya berlaku saat memakai Relay Server FFmpeg. Encoder MP3 browser selalu memakai CBR standar.
                      </p>
                    )}
                  </>
                )}

                {effective.codec === 'ogg' && (
                  <>
                    <div>
                      <FieldLabel htmlFor="adv-vorb-q" label="Kualitas Vorbis (-1..10)" />
                      <StudioInput
                        id="adv-vorb-q"
                        type="number"
                        min={-1}
                        max={10}
                        step={0.5}
                        disabled={isLive}
                        value={encoding.vorbisQuality}
                        onChange={(e) => {
                          if (e.target.value.trim() === '') return;
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          onChangeEncoding({ vorbisQuality: Math.max(-1, Math.min(10, v)) });
                        }}
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="adv-vorb-min" label="VBR Min bitrate (0 = nonaktif)" />
                      <StudioSelect
                        id="adv-vorb-min"
                        disabled={isLive}
                        value={encoding.vorbisMinBitrate}
                        onChange={(e) => {
                          const min = Number(e.target.value);
                          onChangeEncoding({
                            vorbisMinBitrate: min,
                            vorbisMaxBitrate:
                              encoding.vorbisMaxBitrate > 0 && encoding.vorbisMaxBitrate < min
                                ? min
                                : encoding.vorbisMaxBitrate,
                          });
                        }}
                      >
                        <option value={0}>Nonaktif</option>
                        {BITRATE_OPTIONS.map((b) => (
                          <option key={b} value={b}>{b} kbps</option>
                        ))}
                      </StudioSelect>
                    </div>
                    <div>
                      <FieldLabel htmlFor="adv-vorb-max" label="VBR Max bitrate (0 = nonaktif)" />
                      <StudioSelect
                        id="adv-vorb-max"
                        disabled={isLive}
                        value={encoding.vorbisMaxBitrate}
                        onChange={(e) => onChangeEncoding({ vorbisMaxBitrate: Number(e.target.value) })}
                      >
                        <option value={0}>Nonaktif</option>
                        {BITRATE_OPTIONS.filter((b) => b >= encoding.vorbisMinBitrate).map((b) => (
                          <option key={b} value={b}>{b} kbps</option>
                        ))}
                      </StudioSelect>
                    </div>
                  </>
                )}

                {effective.codec === 'opus' && (
                  <>
                    <div>
                      <FieldLabel htmlFor="adv-opus-app" label="Profil audio" />
                      <StudioSelect
                        id="adv-opus-app"
                        disabled={isLive}
                        value={encoding.opusApp}
                        onChange={(e) =>
                          onChangeEncoding({ opusApp: e.target.value as EncodingSettings['opusApp'] })
                        }
                      >
                        <option value="audio">Audio Umum</option>
                        <option value="voip">Suara / Bicara</option>
                        <option value="lowdelay">Latensi Ekstra Rendah</option>
                      </StudioSelect>
                    </div>
                    <div>
                      <FieldLabel htmlFor="adv-opus-bw" label="Bandwidth" />
                      <StudioSelect
                        id="adv-opus-bw"
                        disabled={isLive}
                        value={encoding.opusBandwidth}
                        onChange={(e) =>
                          onChangeEncoding({ opusBandwidth: e.target.value as EncodingSettings['opusBandwidth'] })
                        }
                      >
                        <option value="fullband">Fullband (20 kHz)</option>
                        <option value="superwideband">Superwideband (12 kHz)</option>
                        <option value="wideband">Wideband (8 kHz)</option>
                        <option value="mediumband">Mediumband (6 kHz)</option>
                        <option value="narrowband">Narrowband (4 kHz)</option>
                      </StudioSelect>
                    </div>
                  </>
                )}

                {effective.codec === 'aac' && (
                  <div className="sm:col-span-2 space-y-1.5">
                    <FieldLabel htmlFor="adv-aac-p" label="Profil AAC" />
                    <StudioSelect
                      id="adv-aac-p"
                      disabled={isLive}
                      value={encoding.aacProfile}
                      onChange={(e) =>
                        onChangeEncoding({ aacProfile: e.target.value as EncodingSettings['aacProfile'] })
                      }
                    >
                      <option value="auto">Otomatis</option>
                      <option value="aac_low">AAC-LC</option>
                      <option value="aac_he" disabled={!hasLibfdkAac}>
                        HE-AAC v1{!hasLibfdkAac ? ' (otomatis AAC-LC — tidak tersedia)' : ''}
                      </option>
                      <option value="aac_he_v2" disabled={!hasLibfdkAac}>
                        HE-AAC v2{!hasLibfdkAac ? ' (otomatis AAC-LC — tidak tersedia)' : ''}
                      </option>
                    </StudioSelect>
                    {!hasLibfdkAac && (
                      <p className="text-xs text-[#8B92A0] leading-relaxed">
                        Server FFmpeg saat ini tidak menyertakan encoder HE-AAC; jika dipilih sebelumnya, siaran otomatis memakai AAC-LC.
                      </p>
                    )}
                  </div>
                )}

                {effective.codec === 'flac' && (
                  <div>
                    <FieldLabel htmlFor="adv-flac-l" label="Level kompresi FLAC (0..8)" value={String(encoding.flacLevel)} />
                    <StudioInput
                      id="adv-flac-l"
                      type="number"
                      min={0}
                      max={8}
                      disabled={isLive}
                      value={encoding.flacLevel}
                      onChange={(e) => {
                        if (e.target.value.trim() === '') return;
                        const v = Number(e.target.value);
                        if (!Number.isFinite(v)) return;
                        onChangeEncoding({ flacLevel: Math.max(0, Math.min(8, Math.round(v))) });
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Signal & Silence Thresholds */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <SectionHeading
          title="Ambang Deteksi Sinyal & Hening"
          description="Digunakan untuk pemicu otomatis siaran dan rekaman. Ditandai juga pada skala VU Meter."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <FieldLabel htmlFor="sig-thr" label="Ambang sinyal aktif" value={`${audio.signalThresholdDb} dB`} />
            <input
              id="sig-thr"
              type="range"
              min={-60}
              max={-6}
              step={1}
              value={audio.signalThresholdDb}
              onChange={(e) => onChangeAudio({ signalThresholdDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
          <div>
            <FieldLabel htmlFor="sil-thr" label="Ambang hening (silence)" value={`${audio.silenceThresholdDb} dB`} />
            <input
              id="sil-thr"
              type="range"
              min={-70}
              max={-18}
              step={1}
              value={audio.silenceThresholdDb}
              onChange={(e) => onChangeAudio({ silenceThresholdDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
