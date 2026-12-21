import { useState } from 'react';
import { CalendarClock, Clock, X } from 'lucide-react';
import { formatCountdown } from '../utils/broadcastHistory';

const PRESET_MINUTES = [0, 15, 30, 45, 60, 90, 120] as const;

export function BroadcastTimerPanel({
  autoStopMinutes,
  autoStopRemainingSec,
  scheduledStartAt,
  scheduledStartRemainingSec,
  isLive,
  onSetAutoStopMinutes,
  onSetScheduledStartAt,
}: {
  autoStopMinutes: number;
  autoStopRemainingSec: number | null;
  scheduledStartAt: number | null;
  scheduledStartRemainingSec: number | null;
  isLive: boolean;
  onSetAutoStopMinutes: (minutes: number) => void;
  onSetScheduledStartAt: (timestampMs: number | null) => void;
}) {
  const [customMin, setCustomMin] = useState('');
  const [timeDraft, setTimeDraft] = useState('');

  const handleApplyCustom = () => {
    const parsed = Math.floor(Number(customMin));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 720) return;
    onSetAutoStopMinutes(parsed);
    setCustomMin('');
  };

  const handleScheduleTime = () => {
    if (!timeDraft) return;
    const [hhStr, mmStr] = timeDraft.split(':');
    const hh = Number(hhStr);
    const mm = Number(mmStr);
    if (!Number.isInteger(hh) || !Number.isInteger(mm)) return;
    const target = new Date();
    target.setHours(hh, mm, 0, 0);
    if (target.getTime() <= Date.now()) {
      target.setDate(target.getDate() + 1);
    }
    onSetScheduledStartAt(target.getTime());
  };

  return (
    <div className="rounded-xl bg-[#0D0F12] border border-white/[0.08] p-3.5 space-y-4">
      {/* Auto-Stop Countdown */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="h-3.5 w-3.5 text-[#E5483F] shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold text-[#F3F4F6]">Berhenti Otomatis (Timer)</span>
          </div>
          <span className="font-mono-num text-xs text-[#D1D5DB] whitespace-nowrap">
            {autoStopRemainingSec !== null
              ? formatCountdown(autoStopRemainingSec)
              : autoStopMinutes > 0
                ? `${autoStopMinutes} menit`
                : 'Mati'}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {PRESET_MINUTES.map((m) => {
            const active = autoStopMinutes === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => onSetAutoStopMinutes(m)}
                className={`min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#2A1919] border-[#E5483F]/55 text-[#FCA5A5]'
                    : 'bg-[#171A20] border-white/[0.07] text-[#A1A7B3] hover:text-white'
                }`}
              >
                {m === 0 ? 'Mati' : `${m}m`}
              </button>
            );
          })}
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={720}
              value={customMin}
              onChange={(e) => setCustomMin(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleApplyCustom();
                }
              }}
              placeholder="mnt"
              aria-label="Durasi timer kustom dalam menit"
              className="w-full min-h-[36px] rounded-lg bg-[#171A20] border border-white/[0.08] px-2 text-xs text-[#F3F4F6] placeholder:text-[#6F7682] focus:border-[#E5483F]/60 focus:outline-none font-mono-num"
            />
          </div>
        </div>
        {customMin.trim() && (
          <button
            type="button"
            onClick={handleApplyCustom}
            className="w-full min-h-[34px] rounded-lg bg-[#22262E] text-xs font-medium text-[#E5E7EB] hover:bg-[#2B303A]"
          >
            Set Timer {customMin} Menit
          </button>
        )}
        <p className="text-[11px] text-[#6F7682]">
          {isLive
            ? 'Timer langsung menghitung mundur dari sekarang dan memberi peringatan 1 menit sebelum berhenti.'
            : 'Timer akan otomatis berjalan begitu siaran dimulai.'}
        </p>
      </div>

      {/* Scheduled Start */}
      {!isLive && (
        <div className="space-y-2 pt-3 border-t border-white/[0.06]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CalendarClock className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold text-[#F3F4F6]">Jadwal Mulai Otomatis</span>
            </div>
            {scheduledStartAt !== null && (
              <button
                type="button"
                onClick={() => onSetScheduledStartAt(null)}
                className="inline-flex items-center gap-1 text-[11px] text-[#FCA5A5] hover:underline"
              >
                <X className="h-3 w-3" />
                <span>Batalkan</span>
              </button>
            )}
          </div>

          {scheduledStartAt !== null ? (
            <div className="rounded-lg bg-[#1F1A10] border border-[#F59E0B]/30 px-3 py-2 text-xs text-[#FDE68A] flex items-center justify-between gap-2">
              <span>
                Mulai pukul{' '}
                <strong className="font-mono-num">
                  {new Date(scheduledStartAt).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </strong>
              </span>
              {scheduledStartRemainingSec !== null && (
                <span className="font-mono-num font-semibold">
                  {formatCountdown(scheduledStartRemainingSec)}
                </span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <input
                type="time"
                value={timeDraft}
                onChange={(e) => setTimeDraft(e.target.value)}
                aria-label="Jam mulai siaran otomatis"
                className="min-w-0 flex-1 min-h-[38px] rounded-lg bg-[#171A20] border border-white/[0.09] px-3 text-xs text-[#F3F4F6] focus:border-[#E5483F]/60 focus:outline-none"
              />
              <button
                type="button"
                disabled={!timeDraft}
                onClick={handleScheduleTime}
                className="min-h-[38px] rounded-lg bg-[#22262E] border border-white/[0.09] px-3.5 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2A2F39] disabled:opacity-40 whitespace-nowrap"
              >
                Jadwalkan
              </button>
            </div>
          )}
          <p className="text-[11px] text-[#6F7682]">
            Pastikan tab/aplikasi ShawtLive tetap terbuka dan izin mikrofon sudah aktif.
          </p>
        </div>
      )}
    </div>
  );
}
