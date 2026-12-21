import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { CheckCircle2, Gauge, Loader2, Mic, RotateCcw, AlertTriangle } from 'lucide-react';
import type { MeterSnapshot } from '../types/broadcast';
import {
  estimateLufsFromStereoRms,
  evaluateMicCheck,
  formatLufs,
  LUFS_TARGETS,
  lufsToMeterNorm,
  type LufsTargetId,
  type MicCheckVerdict,
} from '../utils/loudness';

const CHECK_DURATION_MS = 5000;

export function MicCheckPanel({
  meterRef,
  armed,
  muted,
  currentGainDb,
  onArmAudio,
  onApplyGainDb,
}: {
  meterRef: RefObject<MeterSnapshot>;
  armed: boolean;
  muted: boolean;
  currentGainDb: number;
  onArmAudio: () => Promise<boolean> | void;
  onApplyGainDb: (db: number) => void;
}) {
  const [targetId, setTargetId] = useState<LufsTargetId>('radio');
  const [liveLufs, setLiveLufs] = useState<number>(-70);
  const [testing, setTesting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [verdict, setVerdict] = useState<MicCheckVerdict | null>(null);
  const [appliedHint, setAppliedHint] = useState<string | null>(null);
  const testTimerRef = useRef<number | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const target = LUFS_TARGETS[targetId];

  // Sample real-time approximate LUFS from meterRef while panel is mounted, armed & visible
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hidden) return;
      if (!armed || mutedRef.current) {
        setLiveLufs(-70);
        return;
      }
      const m = meterRef.current;
      const instant = estimateLufsFromStereoRms(m.rmsL, m.rmsR);
      setLiveLufs((prev) => (prev <= -65 ? instant : prev * 0.65 + instant * 0.35));
    }, 120);
    return () => clearInterval(id);
  }, [armed, meterRef]);

  useEffect(() => {
    return () => {
      if (testTimerRef.current !== null) {
        clearInterval(testTimerRef.current);
      }
    };
  }, []);

  const runMicCheck = async () => {
    setVerdict(null);
    setAppliedHint(null);
    if (!armed) {
      const ok = await onArmAudio();
      if (ok === false) return;
    }
    if (testTimerRef.current !== null) {
      clearInterval(testTimerRef.current);
    }

    setTesting(true);
    setProgress(0);

    const startTs = Date.now();
    let peakDb = -96;
    let clipCount = 0;
    let mutedDuringTest = false;
    const activeLufs: number[] = [];
    const quietRms: number[] = [];

    testTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startTs;
      setProgress(Math.min(1, elapsed / CHECK_DURATION_MS));

      if (mutedRef.current) {
        mutedDuringTest = true;
      } else {
        const m = meterRef.current;
        const instPeak = Math.max(m.peakL, m.peakR);
        const instLufs = estimateLufsFromStereoRms(m.rmsL, m.rmsR);
        if (instPeak > peakDb) peakDb = instPeak;
        if (m.clipL || m.clipR) clipCount += 1;
        if (instLufs > -52) {
          activeLufs.push(instLufs);
        } else {
          quietRms.push(instLufs);
        }
      }

      if (elapsed >= CHECK_DURATION_MS) {
        if (testTimerRef.current !== null) {
          clearInterval(testTimerRef.current);
          testTimerRef.current = null;
        }
        setTesting(false);
        setProgress(1);

        const avgLufs =
          activeLufs.length > 0
            ? activeLufs.reduce((a, b) => a + b, 0) / activeLufs.length
            : -70;
        const noiseFloorDb =
          quietRms.length > 0
            ? quietRms.reduce((a, b) => a + b, 0) / quietRms.length
            : -70;

        const nextVerdict = evaluateMicCheck(
          {
            avgLufs,
            peakDb,
            clipCount,
            noiseFloorDb,
            sampleCount: activeLufs.length,
          },
          targetId,
        );
        if (mutedDuringTest) {
          nextVerdict.advice = `${nextVerdict.advice} Catatan: audio sempat dibisukan saat pengukuran.`;
        }
        setVerdict(nextVerdict);
      }
    }, 100);
  };

  const normLive = lufsToMeterNorm(liveLufs);
  const normMin = lufsToMeterNorm(target.minLufs);
  const normMax = lufsToMeterNorm(target.maxLufs);

  const barColor =
    liveLufs > target.maxLufs
      ? 'bg-[#E5483F]'
      : liveLufs >= target.minLufs
        ? 'bg-[#22C55E]'
        : 'bg-[#F59E0B]';

  const handleApplySuggestedGain = () => {
    if (!verdict || verdict.suggestedGainDeltaDb === 0) return;
    const next = Math.max(-24, Math.min(24, Math.round((currentGainDb + verdict.suggestedGainDeltaDb) * 2) / 2));
    onApplyGainDb(next);
    setAppliedHint(`Gain disesuaikan ke ${next > 0 ? '+' : ''}${next.toFixed(1)} dB.`);
  };

  return (
    <div className="rounded-xl bg-[#0D0F12] border border-white/[0.08] p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Gauge className="h-3.5 w-3.5 text-[#E5483F] shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#F3F4F6]">Cek Audio &amp; Target LUFS</span>
        </div>
        <span className="font-mono-num text-xs text-[#D1D5DB] whitespace-nowrap">
          {armed && !muted ? `${formatLufs(liveLufs)} LUFS` : 'LUFS: —'}
        </span>
      </div>

      {/* Live LUFS Bar with Target Window */}
      <div className="space-y-1">
        <div className="relative h-2.5 w-full overflow-hidden rounded-md bg-white/[0.06]">
          <div
            className="absolute top-0 bottom-0 bg-[#22C55E]/20 border-x border-[#22C55E]/45"
            style={{ left: `${normMin * 100}%`, width: `${Math.max(2, (normMax - normMin) * 100)}%` }}
            aria-hidden="true"
          />
          <div
            className={`absolute top-0 bottom-0 left-0 transition-[width] duration-100 ${barColor}`}
            style={{ width: `${armed && !muted ? normLive * 100 : 0}%` }}
          />
        </div>
        <div className="flex justify-between font-mono-num text-[10px] text-[#6F7682]">
          <span>-42</span>
          <span>Target {target.minLufs} s.d. {target.maxLufs} LUFS (est.)</span>
          <span>0</span>
        </div>
      </div>

      {/* Target Preset Selector */}
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#15181E] p-1">
        {(['radio', 'podcast', 'relaxed'] as LufsTargetId[]).map((id) => {
          const active = targetId === id;
          const shortLabel = id === 'radio' ? 'Radio -14' : id === 'podcast' ? 'Podcast -16' : 'Santai -18';
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTargetId(id);
                setVerdict(null);
                setAppliedHint(null);
              }}
              className={`min-h-[34px] rounded-md px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                active ? 'bg-[#262A34] text-[#F9FAFB]' : 'text-[#8B92A0] hover:text-[#E5E7EB]'
              }`}
            >
              {shortLabel}
            </button>
          );
        })}
      </div>

      {/* Test Button & Progress */}
      <button
        type="button"
        disabled={testing}
        onClick={() => void runMicCheck()}
        className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#1A1D22] border border-white/[0.1] px-3 text-xs font-semibold text-[#F3F4F6] hover:bg-[#23272F] disabled:opacity-70 transition-colors"
      >
        {testing ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5483F]" />
            <span>Mengukur suara ({Math.max(1, Math.ceil((1 - progress) * 5))}d)...</span>
          </>
        ) : verdict ? (
          <>
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Uji Ulang 5 Detik</span>
          </>
        ) : (
          <>
            <Mic className="h-3.5 w-3.5 text-[#E5483F]" />
            <span>Mulai Cek Mic 5 Detik</span>
          </>
        )}
      </button>

      {testing && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
          <div
            className="h-full bg-[#E5483F] transition-[width] duration-100"
            style={{ width: `${progress * 100}%` }}
          />
        </div>
      )}

      {muted && armed && (
        <p className="text-[11px] text-[#FCD34D]">
          Audio siaran sedang dibisukan. Aktifkan suara dulu agar pengukuran berjalan akurat.
        </p>
      )}

      {/* Verdict Summary */}
      {verdict && !testing && (
        <div
          className={`rounded-lg border px-3 py-2.5 text-xs space-y-2 ${
            verdict.status === 'ideal'
              ? 'bg-[#102016] border-[#22C55E]/30 text-[#BBF7D0]'
              : verdict.status === 'too-loud'
                ? 'bg-[#261616] border-[#E5483F]/35 text-[#FECACA]'
                : 'bg-[#1F1A10] border-[#F59E0B]/30 text-[#FDE68A]'
          }`}
        >
          <div className="flex items-start gap-2">
            {verdict.status === 'ideal' ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4ADE80]" />
            ) : (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FBBF24]" />
            )}
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold">{verdict.headline}</p>
              <p className="text-[11px] opacity-90 leading-relaxed">{verdict.advice}</p>
            </div>
          </div>

          {verdict.suggestedGainDeltaDb !== 0 && !appliedHint && (
            <button
              type="button"
              onClick={handleApplySuggestedGain}
              className="flex w-full min-h-[36px] items-center justify-center rounded-lg bg-white/[0.1] px-3 text-[11px] font-semibold text-white hover:bg-white/[0.16] transition-colors"
            >
              Terapkan Penyesuaian Gain ({verdict.suggestedGainDeltaDb > 0 ? '+' : ''}
              {verdict.suggestedGainDeltaDb.toFixed(1)} dB)
            </button>
          )}
          {appliedHint && <p className="text-[11px] font-medium text-[#86EFAC]">{appliedHint}</p>}
        </div>
      )}
    </div>
  );
}
