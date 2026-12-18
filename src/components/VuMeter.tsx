import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { MeterSnapshot, VuStyle } from '../types/broadcast';

const MIN_DB = -54;
const MAX_DB = 0;
const SEGMENTS = 36;
const SCALE_MARKS = [-54, -42, -30, -18, -12, -6, -3, 0];

function dbToNorm(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db - MIN_DB) / (MAX_DB - MIN_DB)));
}

function segmentColor(norm: number, active: boolean): string {
  if (!active) return 'rgba(255,255,255,0.06)';
  if (norm >= 0.89) return '#E5483F'; // -6..0 dB
  if (norm >= 0.67) return '#F59E0B'; // -18..-6 dB
  return '#22C55E'; // -54..-18 dB
}

export function VuMeter({
  meterRef,
  style,
  peakHold,
  signalThresholdDb,
  silenceThresholdDb,
  armed,
  muted,
  onArm,
}: {
  meterRef: RefObject<MeterSnapshot>;
  style: VuStyle;
  peakHold: boolean;
  signalThresholdDb: number;
  silenceThresholdDb: number;
  armed: boolean;
  muted: boolean;
  onArm: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const labelLRef = useRef<HTMLSpanElement | null>(null);
  const labelRRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let running = false;
    let lastTextTs = 0;
    let clipUntilL = 0;
    let clipUntilR = 0;
    let cachedWidth = Math.max(200, Math.floor(canvas.getBoundingClientRect().width));
    let cachedGrad: CanvasGradient | null = null;
    let cachedGradBarWidth = -1;

    const drawRoundedRect = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, w, h, r);
      } else {
        ctx.rect(x, y, w, h);
      }
      ctx.fill();
    };

    const renderFrame = (now: number, forceText = false) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = cachedWidth;
      const height = 74;
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const m = meterRef.current;
      const peakL = armed && !muted ? m.peakL : -96;
      const peakR = armed && !muted ? m.peakR : -96;
      const holdL = armed && !muted ? m.holdL : -96;
      const holdR = armed && !muted ? m.holdR : -96;

      if (armed && !muted && m.clipL) clipUntilL = now + 1400;
      if (armed && !muted && m.clipR) clipUntilR = now + 1400;

      const padLeft = 18;
      const padRight = 10;
      const barWidth = width - padLeft - padRight;
      const barHeight = 14;
      const rows = [
        { label: 'L', peak: peakL, hold: holdL, clip: armed && !muted && now < clipUntilL, y: 8 },
        { label: 'R', peak: peakR, hold: holdR, clip: armed && !muted && now < clipUntilR, y: 29 },
      ];

      ctx.font = '500 10px "IBM Plex Mono", monospace';
      ctx.textBaseline = 'middle';

      for (const row of rows) {
        ctx.fillStyle = row.clip ? '#E5483F' : '#8B92A0';
        ctx.textAlign = 'left';
        ctx.fillText(row.label, 2, row.y + barHeight / 2);

        const normPeak = dbToNorm(row.peak);
        const normHold = dbToNorm(row.hold);

        if (style === 'led') {
          const gap = 2;
          const segW = Math.max(2, (barWidth - gap * (SEGMENTS - 1)) / SEGMENTS);
          const litCount = Math.round(normPeak * SEGMENTS);
          for (let i = 0; i < SEGMENTS; i++) {
            const x = padLeft + i * (segW + gap);
            const segNorm = (i + 1) / SEGMENTS;
            ctx.fillStyle = segmentColor(segNorm, i < litCount);
            drawRoundedRect(x, row.y, segW, barHeight, 1.5);
          }
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          drawRoundedRect(padLeft, row.y, barWidth, barHeight, 3);

          if (normPeak > 0) {
            if (!cachedGrad || cachedGradBarWidth !== barWidth) {
              const grad = ctx.createLinearGradient(padLeft, 0, padLeft + barWidth, 0);
              grad.addColorStop(0, '#16A34A');
              grad.addColorStop(0.65, '#22C55E');
              grad.addColorStop(0.78, '#F59E0B');
              grad.addColorStop(0.92, '#E5483F');
              grad.addColorStop(1, '#DC2626');
              cachedGrad = grad;
              cachedGradBarWidth = barWidth;
            }
            ctx.fillStyle = cachedGrad;
            drawRoundedRect(padLeft, row.y, Math.max(3, normPeak * barWidth), barHeight, 3);
          }
        }

        if (peakHold && normHold > 0.02) {
          const hx = padLeft + normHold * barWidth;
          ctx.fillStyle = normHold >= 0.89 ? '#FCA5A5' : '#F3F4F6';
          ctx.fillRect(Math.min(padLeft + barWidth - 2, hx), row.y, 2, barHeight);
        }
      }

      // Signal & Silence threshold subtle markers on scale line
      const scaleY = 54;
      const drawMarker = (db: number, color: string) => {
        const n = dbToNorm(db);
        const x = padLeft + n * barWidth;
        ctx.fillStyle = color;
        ctx.fillRect(x - 0.5, 45, 1.5, 5);
      };
      drawMarker(silenceThresholdDb, 'rgba(156,163,175,0.55)');
      drawMarker(signalThresholdDb, 'rgba(34,197,94,0.7)');

      // dBFS scale labels
      ctx.font = '400 10px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#6F7682';
      ctx.textBaseline = 'top';
      for (const mark of SCALE_MARKS) {
        const x = padLeft + dbToNorm(mark) * barWidth;
        ctx.textAlign = mark === MIN_DB ? 'left' : mark === MAX_DB ? 'right' : 'center';
        ctx.fillText(mark === 0 ? '0' : String(mark), x, scaleY);
      }

      if (forceText || now - lastTextTs > 95) {
        lastTextTs = now;
        if (labelLRef.current) {
          labelLRef.current.textContent = peakL <= -90 ? '-∞' : `${peakL.toFixed(1)}`;
        }
        if (labelRRef.current) {
          labelRRef.current.textContent = peakR <= -90 ? '-∞' : `${peakR.toFixed(1)}`;
        }
      }
    };

    const draw = (now: number) => {
      if (!running) return;
      renderFrame(now);
      rafId = requestAnimationFrame(draw);
    };

    const stopLoop = () => {
      running = false;
      cancelAnimationFrame(rafId);
    };

    const syncLoop = () => {
      const shouldAnimate = armed && !muted && !document.hidden;
      if (shouldAnimate) {
        if (!running) {
          running = true;
          rafId = requestAnimationFrame(draw);
        }
      } else {
        stopLoop();
        renderFrame(performance.now(), true);
      }
    };

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const nextW = entries[0]?.contentRect.width;
            if (typeof nextW === 'number' && nextW > 0) {
              const floored = Math.max(200, Math.floor(nextW));
              if (floored !== cachedWidth) {
                cachedWidth = floored;
                if (!running) renderFrame(performance.now(), true);
              }
            }
          })
        : null;
    observer?.observe(canvas);

    syncLoop();
    document.addEventListener('visibilitychange', syncLoop);
    return () => {
      stopLoop();
      observer?.disconnect();
      document.removeEventListener('visibilitychange', syncLoop);
    };
  }, [meterRef, style, peakHold, signalThresholdDb, silenceThresholdDb, armed, muted]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs text-[#8B92A0]">
        <span>Level stereo (dBFS)</span>
        {armed ? (
          <span className="font-mono-num text-[#D1D5DB]">
            L <span ref={labelLRef}>-∞</span> · R <span ref={labelRRef}>-∞</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={onArm}
            className="text-xs font-medium text-[#E5483F] hover:text-[#f0645c] transition-colors"
          >
            Aktifkan meteran audio
          </button>
        )}
      </div>
      <div className="relative rounded-xl bg-[#0D0F12] border border-white/[0.06] px-2.5 py-1.5">
        <canvas ref={canvasRef} className="block w-full h-[74px]" aria-label="Stereo VU Meter" />
      </div>
    </div>
  );
}
