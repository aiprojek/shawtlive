import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, FolderOpen, Pause, Pencil, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { isWebmRecordingSupported } from '../audio/audioEngine';
import { BITRATE_OPTIONS } from '../types/broadcast';
import type { RecCodec, RecordingSettings, SavedRecording } from '../types/broadcast';
import { formatBytes, formatDuration, formatRecordingFilename } from '../utils/config';
import { getRecordingBlob, type RecordingDraft } from '../utils/localDb';
import { LocalStorageBar } from './LocalStorageBar';
import {
  ConfirmBanner,
  FieldLabel,
  SectionHeading,
  StudioInput,
  StudioSelect,
  ToggleSwitch,
} from './ui/Controls';

function DraftNumberInput({
  id,
  value,
  min,
  max,
  onCommit,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      setDraft(String(min));
      onCommit(min);
      return;
    }
    const parsed = Math.round(Number(trimmed));
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <StudioInput
      id={id}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (next.trim() !== '') {
          const parsed = Math.round(Number(next));
          if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
            onCommit(parsed);
          }
        }
      }}
      onBlur={(e) => commit(e.target.value)}
    />
  );
}

const FILENAME_TOKENS = [
  { token: '%Y', label: 'Tahun' },
  { token: '%m', label: 'Bulan' },
  { token: '%d', label: 'Hari' },
  { token: '%H', label: 'Jam' },
  { token: '%M', label: 'Menit' },
  { token: '%S', label: 'Detik' },
  { token: '%i', label: 'Urut' },
];

export function RecordingTab({
  recording,
  recordings,
  drafts = [],
  storageRefreshToken = 0,
  isRecording,
  saveDirName,
  supportsDirPicker,
  onChange,
  onPickSaveDir,
  onClearSaveDir,
  onDownloadRecording,
  onRenameRecording,
  onDeleteRecording,
  onClearAllRecordings,
  onRecoverDraft,
  onDiscardDraft,
  onNotify,
}: {
  recording: RecordingSettings;
  recordings: SavedRecording[];
  drafts?: RecordingDraft[];
  storageRefreshToken?: number;
  isRecording: boolean;
  saveDirName: string;
  supportsDirPicker: boolean;
  onChange: (patch: Partial<RecordingSettings>) => void;
  onPickSaveDir: () => void;
  onClearSaveDir: () => void;
  onDownloadRecording: (rec: SavedRecording) => void;
  onRenameRecording?: (id: string, nextName: string) => Promise<void> | void;
  onDeleteRecording: (id: string) => void;
  onClearAllRecordings?: () => Promise<void> | void;
  onRecoverDraft?: (draft: RecordingDraft) => void;
  onDiscardDraft?: (draftId: string) => void;
  onNotify?: (msg: string) => void;
}) {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playerUrl, setPlayerUrl] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const playReqIdRef = useRef(0);
  const playerUrlRef = useRef<string | null>(null);
  playerUrlRef.current = playerUrl;

  const webmSupported = useMemo(() => isWebmRecordingSupported(), []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      playReqIdRef.current += 1;
      if (playerUrlRef.current) {
        URL.revokeObjectURL(playerUrlRef.current);
        playerUrlRef.current = null;
      }
    };
  }, []);

  const stopPlayback = () => {
    playReqIdRef.current += 1;
    setPlayingId(null);
    if (playerUrlRef.current) {
      URL.revokeObjectURL(playerUrlRef.current);
      playerUrlRef.current = null;
    }
    setPlayerUrl(null);
  };

  const handlePlay = async (rec: SavedRecording) => {
    if (playingId === rec.id) {
      stopPlayback();
      return;
    }
    const reqId = ++playReqIdRef.current;
    let blob: Blob | null = null;
    try {
      blob = await getRecordingBlob(rec.id);
    } catch {
      if (mountedRef.current && reqId === playReqIdRef.current) {
        onNotify?.('Gagal membaca file rekaman dari penyimpanan lokal.');
      }
      return;
    }
    if (!mountedRef.current || reqId !== playReqIdRef.current) return;
    if (!blob) {
      onNotify?.('File rekaman tidak ditemukan.');
      return;
    }
    const playable = blob.type ? blob : new Blob([blob], { type: rec.mimeType || 'audio/mpeg' });
    const url = URL.createObjectURL(playable);
    if (!mountedRef.current || reqId !== playReqIdRef.current) {
      URL.revokeObjectURL(url);
      return;
    }
    if (playerUrlRef.current) {
      URL.revokeObjectURL(playerUrlRef.current);
    }
    playerUrlRef.current = url;
    setPlayerUrl(url);
    setPlayingId(rec.id);
  };

  const previewName = formatRecordingFilename(recording.filenameTemplate, 1, recording.codec);
  const totalRecordingsBytes = recordings.reduce(
    (sum, rec) => sum + (Number.isFinite(rec.sizeBytes) && rec.sizeBytes > 0 ? rec.sizeBytes : 0),
    0,
  );

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <SectionHeading
          title="Format & Berkas Rekaman"
          description="Merekam berjalan independen dari siaran dengan format WAV 16-bit aman dari korup header, MP3, atau WebM/Opus."
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <FieldLabel htmlFor="rec-codec" label="Format rekaman" />
            <StudioSelect
              id="rec-codec"
              disabled={isRecording}
              value={recording.codec}
              onChange={(e) => onChange({ codec: e.target.value as RecCodec })}
            >
              <option value="wav">WAV (Lossless PCM)</option>
              <option value="mp3">MP3 (Web Worker)</option>
              <option value="webm-opus" disabled={!webmSupported}>
                WebM / Opus{!webmSupported ? ' (tidak didukung browser ini)' : ''}
              </option>
            </StudioSelect>
          </div>
          <div>
            <FieldLabel htmlFor="rec-br" label="Bitrate" />
            <StudioSelect
              id="rec-br"
              disabled={isRecording || recording.codec === 'wav'}
              value={recording.bitrate}
              onChange={(e) => onChange({ bitrate: Number(e.target.value) })}
            >
              {BITRATE_OPTIONS.filter((b) => b >= 64).map((b) => (
                <option key={b} value={b}>{b} kbps</option>
              ))}
            </StudioSelect>
          </div>
          <div>
            <FieldLabel htmlFor="rec-ch" label="Kanal" />
            <StudioSelect
              id="rec-ch"
              disabled={isRecording}
              value={recording.channels}
              onChange={(e) => onChange({ channels: Number(e.target.value) === 1 ? 1 : 2 })}
            >
              <option value={2}>Stereo</option>
              <option value={1}>Mono</option>
            </StudioSelect>
          </div>
        </div>

        {!webmSupported && recording.codec === 'webm-opus' && (
          <p role="alert" className="text-xs leading-relaxed text-[#FCD34D]">
            Browser ini tidak mendukung perekaman WebM / Opus. Pilih format MP3 atau WAV sebelum mulai merekam.
          </p>
        )}

        <div className="space-y-2">
          <FieldLabel htmlFor="rec-tpl" label="Pola nama file" />
          <StudioInput
            id="rec-tpl"
            value={recording.filenameTemplate}
            onChange={(e) => onChange({ filenameTemplate: e.target.value })}
            placeholder="rec_%Y%m%d-%H%M%S_%i"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {FILENAME_TOKENS.map((t) => (
              <button
                key={t.token}
                type="button"
                onClick={() => onChange({ filenameTemplate: `${recording.filenameTemplate}${t.token}` })}
                className="min-h-[32px] rounded-lg bg-[#1A1D22] border border-white/[0.08] px-2.5 text-[11px] font-mono text-[#D1D5DB] hover:bg-[#23272F]"
                title={t.label}
              >
                {t.token} · {t.label}
              </button>
            ))}
          </div>
          <p className="font-mono text-xs text-[#9CA3AF]">
            Pratinjau: <span className="text-[#E5E7EB]">{previewName}</span>
          </p>
        </div>

        {supportsDirPicker && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="min-w-0">
              <span className="block text-sm font-medium text-[#F3F4F6]">Folder simpan langsung</span>
              <span className="block text-xs text-[#9CA3AF]">
                {saveDirName
                  ? `Otomatis disimpan ke folder: ${saveDirName}`
                  : 'Opsional. Tanpa folder, rekaman disimpan di browser (daftar di bawah).'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onPickSaveDir}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3.5 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] whitespace-nowrap"
              >
                <FolderOpen className="h-4 w-4" />
                <span>{saveDirName ? 'Ganti Folder' : 'Pilih Folder'}</span>
              </button>
              {saveDirName && (
                <button
                  type="button"
                  onClick={onClearSaveDir}
                  className="min-h-[40px] rounded-xl px-2.5 text-xs text-[#9CA3AF] hover:text-[#F87171]"
                >
                  Hapus
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Automation & Splitting */}
      <div className="border-t border-white/[0.07] pt-5 space-y-3">
        <SectionHeading title="Otomasi & Pemisahan File" />
        <ToggleSwitch
          checked={recording.autoStartOnConnect}
          onChange={(v) => onChange({ autoStartOnConnect: v })}
          accent="amber"
          label="Mulai rekam otomatis saat siaran terhubung"
        />
        <ToggleSwitch
          checked={recording.autoStopOnDisconnect}
          onChange={(v) => onChange({ autoStopOnDisconnect: v })}
          accent="amber"
          label="Hentikan rekam otomatis saat siaran berhenti"
        />
        <ToggleSwitch
          checked={recording.askBeforeStart}
          onChange={(v) => onChange({ askBeforeStart: v })}
          accent="amber"
          label="Tanyakan konfirmasi sebelum mulai merekam"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
          <div>
            <FieldLabel htmlFor="rec-split" label="Pisah file setiap (menit, 0 = nonaktif)" />
            <DraftNumberInput
              id="rec-split"
              min={0}
              max={1440}
              value={recording.splitMinutes}
              onCommit={(v) => onChange({ splitMinutes: v })}
            />
          </div>
          <div className="flex items-end">
            <ToggleSwitch
              checked={recording.syncToFullHour}
              onChange={(v) => onChange({ syncToFullHour: v })}
              accent="amber"
              label="Sinkronkan pemisahan ke jam tepat"
            />
          </div>
          <div>
            <FieldLabel htmlFor="rec-sig" label="Rekam otomatis saat ada sinyal (detik)" />
            <DraftNumberInput
              id="rec-sig"
              min={0}
              max={600}
              value={recording.startOnSignalSec}
              onCommit={(v) => onChange({ startOnSignalSec: v })}
            />
          </div>
          <div>
            <FieldLabel htmlFor="rec-sil" label="Stop otomatis saat hening (detik)" />
            <DraftNumberInput
              id="rec-sil"
              min={0}
              max={3600}
              value={recording.stopOnSilenceSec}
              onCommit={(v) => onChange({ stopOnSilenceSec: v })}
            />
          </div>
        </div>
      </div>

      {/* Saved Recordings Library */}
      <div className="border-t border-white/[0.07] pt-5 space-y-3">
        <SectionHeading
          title={`Rekaman Tersimpan (${recordings.length})`}
          description="Disimpan bertahap secara lokal di browser Anda agar tetap aman saat offline atau tab tertutup mendadak."
          action={
            recordings.length > 0 && onClearAllRecordings && !confirmClearAll ? (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[#F87171] hover:bg-white/[0.05] whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hapus semua</span>
              </button>
            ) : undefined
          }
        />

        {confirmClearAll && onClearAllRecordings && (
          <ConfirmBanner
            message={`Hapus seluruh ${recordings.length} rekaman tersimpan dari browser ini?`}
            confirmLabel="Hapus Semua"
            onConfirm={async () => {
              setConfirmClearAll(false);
              setConfirmDeleteId(null);
              stopPlayback();
              await onClearAllRecordings();
            }}
            onCancel={() => setConfirmClearAll(false)}
          />
        )}

        {confirmDeleteId && (() => {
          const target = recordings.find((r) => r.id === confirmDeleteId);
          if (!target) return null;
          return (
            <ConfirmBanner
              message={`Hapus rekaman "${target.filename}"?`}
              confirmLabel="Hapus"
              onConfirm={() => {
                if (playingId === target.id) stopPlayback();
                setConfirmDeleteId(null);
                onDeleteRecording(target.id);
              }}
              onCancel={() => setConfirmDeleteId(null)}
            />
          );
        })()}

        {drafts.length > 0 && onRecoverDraft && onDiscardDraft && (
          <div className="rounded-2xl border border-[#F59E0B]/35 bg-[#1F1A10] p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-[#FCD34D]">
              Draf rekaman belum selesai ({drafts.length})
            </div>
            <div className="space-y-2">
              {drafts.map((d) => {
                const dt = new Date(d.startedAt).toLocaleString('id-ID', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                });
                return (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#14110B] border border-white/[0.08] px-3 py-2.5"
                  >
                    <div className="min-w-0 text-xs">
                      <div className="font-medium text-[#F3F4F6]">
                        {d.codec.toUpperCase()} · {formatBytes(d.bytes)}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#9CA3AF]">
                        Mulai {dt} · {d.chunkCount} potongan tersimpan
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRecoverDraft(d)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#F59E0B] px-3 text-xs font-semibold text-[#0B0C0E] hover:bg-[#d97706] whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Pulihkan</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDiscardDraft(d.id)}
                        className="min-h-[36px] rounded-lg px-2.5 text-xs text-[#9CA3AF] hover:text-[#FCA5A5] hover:bg-white/[0.05] whitespace-nowrap"
                      >
                        Buang
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <LocalStorageBar
          recordingsBytes={totalRecordingsBytes}
          recordingCount={recordings.length}
          refreshToken={storageRefreshToken}
        />

        {playerUrl && playingId && (
          <div className="rounded-xl bg-[#0D0F12] border border-white/[0.08] p-3">
            <audio
              src={playerUrl}
              controls
              autoPlay
              onEnded={() => stopPlayback()}
              onError={() => {
                stopPlayback();
                onNotify?.('File rekaman tidak dapat diputar atau formatnya tidak didukung browser.');
              }}
              className="w-full h-10"
            />
          </div>
        )}

        {recordings.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/[0.12] bg-[#101215] px-4 py-8 text-center text-xs text-[#9CA3AF]">
            Belum ada file rekaman. Tekan tombol Rekam di konsol untuk menyimpan audio secara lokal.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
            {recordings.map((rec) => {
              const active = playingId === rec.id;
              const isEditing = editingId === rec.id;
              const dateStr = new Date(rec.createdAt).toLocaleString('id-ID', {
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              });
              const commitRename = async () => {
                const next = renameDraft.trim();
                if (next && onRenameRecording) {
                  await onRenameRecording(rec.id, next);
                }
                setEditingId(null);
                setRenameDraft('');
              };
              return (
                <div key={rec.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  {isEditing ? (
                    <div className="flex flex-1 items-center gap-2 min-w-0">
                      <StudioInput
                        type="text"
                        autoFocus
                        maxLength={170}
                        value={renameDraft}
                        aria-label="Nama file rekaman baru"
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename();
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        className="!min-h-[38px] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void commitRename()}
                        aria-label="Simpan nama baru"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#4ADE80] hover:bg-white/[0.06]"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Batal ubah nama"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-white/[0.06]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handlePlay(rec)}
                        className="flex flex-1 items-center gap-3 text-left min-w-0"
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                            active
                              ? 'bg-[#E5483F] border-[#E5483F] text-white'
                              : 'bg-[#1A1D22] border-white/[0.08] text-[#E5E7EB]'
                          }`}
                        >
                          {active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#F3F4F6] truncate">{rec.filename}</div>
                          <div className="font-mono-num text-xs text-[#9CA3AF]">
                            {formatDuration(rec.durationSec)} · {formatBytes(rec.sizeBytes)} · {dateStr}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {onRenameRecording && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(rec.id);
                              setRenameDraft(rec.filename.replace(/\.[^.]+$/, ''));
                            }}
                            aria-label={`Ubah nama ${rec.filename}`}
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDownloadRecording(rec)}
                          aria-label={`Unduh ${rec.filename}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
                        >
                          <Download className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(rec.id)}
                          aria-label={`Hapus ${rec.filename}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F87171] hover:bg-white/[0.06]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
