export type LufsTargetId = 'radio' | 'podcast' | 'relaxed';

export interface LufsTargetPreset {
  id: LufsTargetId;
  label: string;
  targetLufs: number;
  minLufs: number;
  maxLufs: number;
}

export const LUFS_TARGETS: Record<LufsTargetId, LufsTargetPreset> = {
  radio: {
    id: 'radio',
    label: 'Radio Online (-14 LUFS)',
    targetLufs: -14,
    minLufs: -16,
    maxLufs: -12,
  },
  podcast: {
    id: 'podcast',
    label: 'Podcast / Bicara (-16 LUFS)',
    targetLufs: -16,
    minLufs: -18,
    maxLufs: -14,
  },
  relaxed: {
    id: 'relaxed',
    label: 'Siaran Santai (-18 LUFS)',
    targetLufs: -18,
    minLufs: -20,
    maxLufs: -16,
  },
};

export interface MicCheckStats {
  avgLufs: number;
  peakDb: number;
  clipCount: number;
  noiseFloorDb: number;
  sampleCount: number;
}

export interface MicCheckVerdict {
  status: 'no-signal' | 'too-quiet' | 'ideal' | 'too-loud';
  headline: string;
  advice: string;
  suggestedGainDeltaDb: number;
}

function dbToLinear(db: number): number {
  if (!Number.isFinite(db) || db <= -90) return 0;
  return Math.pow(10, db / 20);
}

/**
 * Estimasi kasar loudness (LUFS) dari level RMS stereo dBFS.
 * Mengikuti basis daya rata-rata stereo (BS.1770 tanpa filter K-weighting penuh),
 * cukup akurat untuk memandu target volume penyiar secara real-time di browser.
 */
export function estimateLufsFromStereoRms(rmsLDb: number, rmsRDb: number): number {
  const linL = dbToLinear(rmsLDb);
  const linR = dbToLinear(rmsRDb);
  const meanSquare = (linL * linL + linR * linR) * 0.5;
  if (meanSquare <= 1e-8) return -70;
  const lufs = -0.691 + 10 * Math.log10(meanSquare);
  return Math.max(-70, Math.min(0, lufs));
}

/**
 * Menormalkan nilai LUFS (-42..0) ke rentang bar meter 0..1.
 */
export function lufsToMeterNorm(lufs: number): number {
  if (!Number.isFinite(lufs)) return 0;
  return Math.max(0, Math.min(1, (lufs - -42) / 42));
}

export function formatLufs(lufs: number): string {
  if (!Number.isFinite(lufs) || lufs <= -65) return '—';
  return `${lufs.toFixed(1)}`;
}

export function evaluateMicCheck(stats: MicCheckStats, targetId: LufsTargetId): MicCheckVerdict {
  const target = LUFS_TARGETS[targetId] ?? LUFS_TARGETS.radio;

  if (stats.sampleCount === 0 || stats.avgLufs <= -52) {
    return {
      status: 'no-signal',
      headline: 'Sinyal belum terdeteksi',
      advice: 'Pastikan mikrofon aktif, tidak dibisukan, dan bicaralah dengan jarak normal saat menguji.',
      suggestedGainDeltaDb: 0,
    };
  }

  if (stats.clipCount > 0 || stats.peakDb >= -0.5) {
    const rawDelta = Math.min(-3, Math.round((target.targetLufs - stats.avgLufs) * 2) / 2);
    const delta = Math.max(-18, Math.min(-2, rawDelta));
    return {
      status: 'too-loud',
      headline: 'Terlalu keras / berpotensi pecah',
      advice: `Terdeteksi ${stats.clipCount > 0 ? `${stats.clipCount} momen clipping` : `puncak ${stats.peakDb.toFixed(1)} dBFS`}. Turunkan Gain sekitar ${Math.abs(delta).toFixed(1)} dB atau aktifkan Limiter.`,
      suggestedGainDeltaDb: delta,
    };
  }

  if (stats.avgLufs > target.maxLufs) {
    const delta = Math.max(-18, Math.round((target.targetLufs - stats.avgLufs) * 2) / 2);
    return {
      status: 'too-loud',
      headline: 'Di atas target volume siaran',
      advice: `Rata-rata ${stats.avgLufs.toFixed(1)} LUFS terlalu tinggi untuk ${target.label}. Turunkan Gain sekitar ${Math.abs(delta).toFixed(1)} dB.`,
      suggestedGainDeltaDb: delta,
    };
  }

  if (stats.avgLufs < target.minLufs) {
    const rawDelta = target.targetLufs - stats.avgLufs;
    const headroom = Math.max(0, -1.5 - stats.peakDb);
    const safeDelta = Math.min(rawDelta, headroom > 0 ? headroom : rawDelta);
    const delta = Math.max(1, Math.min(18, Math.round(safeDelta * 2) / 2));
    const noiseHint =
      stats.noiseFloorDb > -48
        ? ' Noise ruangan cukup terdengar — pertimbangkan Noise Gate atau De-Hum.'
        : '';
    return {
      status: 'too-quiet',
      headline: 'Volume masih terlalu pelan',
      advice: `Rata-rata ${stats.avgLufs.toFixed(1)} LUFS berada di bawah target ${target.label}. Naikkan Gain sekitar +${delta.toFixed(1)} dB.${noiseHint}`,
      suggestedGainDeltaDb: delta,
    };
  }

  const noiseHint =
    stats.noiseFloorDb > -48
      ? ' Catatan: noise latar agak tinggi, coba aktifkan Noise Gate.'
      : '';
  return {
    status: 'ideal',
    headline: 'Volume sudah pas untuk On Air',
    advice: `Rata-rata ${stats.avgLufs.toFixed(1)} LUFS berada tepat di zona aman ${target.label}.${noiseHint}`,
    suggestedGainDeltaDb: 0,
  };
}
