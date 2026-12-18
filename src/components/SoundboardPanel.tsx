import { useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Pencil, Play, Square, Trash2, Upload, Volume2, X } from 'lucide-react';
import { formatDb } from '../utils/config';
import { SOUNDBOARD_PAD_IDS, type SoundboardPadMeta } from '../utils/localDb';
import { ConfirmBanner, FieldLabel, SectionHeading } from './ui/Controls';

export function SoundboardPanel({
  pads,
  playingIds,
  gainDb,
  onChangeGain,
  onLoadPad,
  onRenamePad,
  onDeletePad,
  onTriggerPad,
}: {
  pads: SoundboardPadMeta[];
  playingIds: ReadonlySet<string>;
  gainDb: number;
  onChangeGain: (db: number) => void;
  onLoadPad: (padId: string, file: File) => void;
  onRenamePad: (padId: string, label: string) => void;
  onDeletePad: (padId: string) => void;
  onTriggerPad: (padId: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const targetPadIdRef = useRef<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const padMap = new Map(pads.map((p) => [p.id, p]));

  const commitRename = (padId: string) => {
    const clean = draftLabel.trim();
    if (clean) onRenamePad(padId, clean);
    setEditingId(null);
    setDraftLabel('');
  };

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Soundboard / Jingle Pad"
        description="Simpan hingga 6 jingle, efek suara, atau bumper secara lokal (disarankan ≤ 10 MB per file). Audio langsung masuk ke jalur siaran & rekaman."
      />

      <div>
        <FieldLabel htmlFor="sfx-gain" label="Volume master soundboard" value={formatDb(gainDb)} />
        <input
          id="sfx-gain"
          type="range"
          min={-36}
          max={12}
          step={0.5}
          value={gainDb}
          onChange={(e) => onChangeGain(Number(e.target.value))}
          className="studio-slider w-full"
        />
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const targetId = targetPadIdRef.current;
          if (f && targetId) onLoadPad(targetId, f);
          e.target.value = '';
          targetPadIdRef.current = null;
        }}
      />

      {confirmDeleteId && (() => {
        const target = padMap.get(confirmDeleteId);
        if (!target) return null;
        return (
          <ConfirmBanner
            message={`Hapus audio pad "${target.label}"?`}
            confirmLabel="Hapus"
            onConfirm={() => {
              onDeletePad(target.id);
              setConfirmDeleteId(null);
            }}
            onCancel={() => setConfirmDeleteId(null)}
          />
        );
      })()}

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {SOUNDBOARD_PAD_IDS.map((padId, idx) => {
          const pad = padMap.get(padId);
          const isPlaying = playingIds.has(padId);
          const isEditing = editingId === padId;

          if (!pad) {
            return (
              <button
                key={padId}
                type="button"
                onClick={() => {
                  targetPadIdRef.current = padId;
                  fileRef.current?.click();
                }}
                className="flex min-h-[88px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/[0.14] bg-[#101215] p-3 text-xs text-[#8B92A0] hover:border-white/[0.28] hover:text-[#E5E7EB] transition-colors touch-manipulation"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span className="font-medium">Pad {idx + 1}</span>
                <span className="text-[10px] text-[#6F7682]">Muat audio</span>
              </button>
            );
          }

          return (
            <div
              key={padId}
              className={`flex min-h-[88px] flex-col justify-between rounded-xl border p-2.5 transition-colors ${
                isPlaying
                  ? 'border-[#E5483F]/70 bg-[#261718]'
                  : 'border-white/[0.1] bg-[#16191E]'
              }`}
            >
              {isEditing ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={draftLabel}
                    maxLength={32}
                    autoFocus
                    aria-label="Nama pad"
                    onChange={(e) => setDraftLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename(padId);
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                    className="min-w-0 flex-1 rounded-lg bg-[#0D0F12] border border-white/[0.14] px-2 py-1 text-xs text-[#F3F4F6] focus:outline-none focus:border-[#E5483F]"
                  />
                  <button
                    type="button"
                    onClick={() => commitRename(padId)}
                    aria-label="Simpan nama pad"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4ADE80] hover:bg-white/[0.06]"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    aria-label="Batal ubah nama pad"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-white/[0.06]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onTriggerPad(padId)}
                  aria-pressed={isPlaying}
                  className="flex flex-1 items-start gap-2 text-left min-w-0 touch-manipulation"
                >
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      isPlaying ? 'bg-[#E5483F] text-white' : 'bg-[#22262E] text-[#E5E7EB]'
                    }`}
                  >
                    {isPlaying ? (
                      <Square className="h-3 w-3 fill-current" />
                    ) : (
                      <Play className="h-3 w-3 fill-current" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-[#F3F4F6] line-clamp-2 leading-snug">
                      {pad.label}
                    </span>
                  </span>
                </button>
              )}

              <div className="mt-2 flex items-center justify-between border-t border-white/[0.06] pt-1.5">
                <span className="font-mono-num text-[10px] text-[#6F7682]">Pad {idx + 1}</span>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(padId);
                      setDraftLabel(pad.label);
                    }}
                    aria-label={`Ubah nama ${pad.label}`}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B92A0] hover:text-white hover:bg-white/[0.06]"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      targetPadIdRef.current = padId;
                      fileRef.current?.click();
                    }}
                    aria-label={`Ganti audio ${pad.label}`}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B92A0] hover:text-white hover:bg-white/[0.06]"
                  >
                    <Upload className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(padId)}
                    aria-label={`Hapus ${pad.label}`}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B92A0] hover:text-[#F87171] hover:bg-white/[0.06]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SoundboardMiniStrip({
  pads,
  playingIds,
  onTriggerPad,
}: {
  pads: SoundboardPadMeta[];
  playingIds: ReadonlySet<string>;
  onTriggerPad: (padId: string) => void;
}) {
  const [open, setOpen] = useState(false);

  if (pads.length === 0) return null;

  const ordered = SOUNDBOARD_PAD_IDS.map((id) => pads.find((p) => p.id === id)).filter(
    (p): p is SoundboardPadMeta => Boolean(p),
  );

  return (
    <div className="pt-3 border-t border-white/[0.06] space-y-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-h-[38px] items-center justify-between gap-2 rounded-xl bg-[#101215] border border-white/[0.07] px-3 text-xs font-medium text-[#D1D5DB] hover:bg-[#181B20]"
      >
        <span className="inline-flex items-center gap-1.5">
          <Volume2 className="h-3.5 w-3.5 text-[#9CA3AF]" aria-hidden="true" />
          <span>Soundboard ({ordered.length})</span>
        </span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 text-[#8B92A0]" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-[#8B92A0]" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {ordered.map((pad) => {
            const playing = playingIds.has(pad.id);
            return (
              <button
                key={pad.id}
                type="button"
                aria-pressed={playing}
                onClick={() => onTriggerPad(pad.id)}
                className={`flex min-h-[42px] items-center gap-1.5 rounded-xl border px-2.5 text-left text-xs font-medium transition-colors touch-manipulation ${
                  playing
                    ? 'bg-[#E5483F] border-[#E5483F] text-white'
                    : 'bg-[#1A1D22] border-white/[0.08] text-[#E5E7EB] hover:bg-[#23272F]'
                }`}
              >
                {playing ? (
                  <Square className="h-3 w-3 shrink-0 fill-current" />
                ) : (
                  <Play className="h-3 w-3 shrink-0 fill-current" />
                )}
                <span className="truncate">{pad.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
