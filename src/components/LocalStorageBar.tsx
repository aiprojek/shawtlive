import { useCallback, useEffect, useRef, useState } from 'react';
import { HardDrive, ShieldCheck } from 'lucide-react';
import { formatBytes } from '../utils/config';
import {
  getLocalStorageInfo,
  requestPersistentStorage,
  type LocalStorageInfo,
} from '../utils/localDb';

function formatPercent(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  if (pct < 0.1) return '< 0,1%';
  if (pct < 1) return `${pct.toFixed(1).replace('.', ',')}%`;
  return `${Math.min(100, Math.round(pct))}%`;
}

export function LocalStorageBar({
  recordingsBytes,
  recordingCount,
  refreshToken = 0,
}: {
  recordingsBytes: number;
  recordingCount: number;
  refreshToken?: number;
}) {
  const [info, setInfo] = useState<LocalStorageInfo | null>(null);
  const [requestingPersist, setRequestingPersist] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const next = await getLocalStorageInfo(recordingsBytes);
    if (mountedRef.current) setInfo(next);
  }, [recordingsBytes]);

  const handleRequestPersist = async () => {
    if (requestingPersist) return;
    setRequestingPersist(true);
    try {
      await requestPersistentStorage();
      await refresh();
    } finally {
      setRequestingPersist(false);
    }
  };

  useEffect(() => {
    let active = true;
    void getLocalStorageInfo(recordingsBytes).then((next) => {
      if (active) setInfo(next);
    });
    return () => {
      active = false;
    };
  }, [recordingsBytes, recordingCount, refreshToken]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  const supported = info?.supported ?? false;
  const usedPercent = info?.usedPercent ?? 0;
  const isCritical = supported && usedPercent >= 95;
  const isLow = supported && usedPercent >= 85;

  const trackWidth = 1000;
  const rawRecW = supported ? (info!.recordingsPercent / 100) * trackWidth : 0;
  const recW =
    supported && info!.recordingsBytes > 0 ? Math.min(trackWidth, Math.max(8, rawRecW)) : 0;
  const rawOtherW = supported ? (info!.otherPercent / 100) * trackWidth : 0;
  const remainingTrack = Math.max(0, trackWidth - recW);
  const otherW =
    supported && info!.otherUsageBytes > 0 && remainingTrack > 0
      ? Math.min(remainingTrack, Math.max(4, rawOtherW))
      : 0;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#131518] p-3.5 sm:p-4 space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E5E7EB]">
          <HardDrive className="h-4 w-4 text-[#9CA3AF] shrink-0" aria-hidden="true" />
          <span>Penyimpanan Lokal</span>
        </div>

        {info === null ? (
          <span className="text-xs text-[#8B92A0]">Menghitung ruang...</span>
        ) : supported ? (
          <span className="font-mono-num text-xs text-[#9CA3AF]">
            Tersedia{' '}
            <strong
              className={
                isCritical
                  ? 'font-semibold text-[#FCA5A5]'
                  : isLow
                    ? 'font-semibold text-[#FCD34D]'
                    : 'font-semibold text-[#F9FAFB]'
              }
            >
              {formatBytes(info.availableBytes)}
            </strong>{' '}
            dari {formatBytes(info.quotaBytes)}
          </span>
        ) : (
          <span className="font-mono-num text-xs text-[#D1D5DB]">
            Rekaman: {formatBytes(info.recordingsBytes)}
          </span>
        )}
      </div>

      {supported && info && (
        <>
          <div
            role="progressbar"
            aria-label="Penggunaan penyimpanan lokal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(usedPercent)}
            className="h-2.5 w-full overflow-hidden rounded-full border border-white/[0.06] bg-[#0B0C0E]"
          >
            <svg
              viewBox="0 0 1000 10"
              preserveAspectRatio="none"
              className="block h-full w-full"
              aria-hidden="true"
            >
              {recW > 0 && (
                <rect
                  x={0}
                  y={0}
                  width={recW}
                  height={10}
                  className={
                    isCritical
                      ? 'fill-[#E5483F] transition-all duration-300'
                      : 'fill-[#F59E0B] transition-all duration-300'
                  }
                />
              )}
              {otherW > 0 && (
                <rect
                  x={recW}
                  y={0}
                  width={otherW}
                  height={10}
                  className="fill-[#4B5563] transition-all duration-300"
                />
              )}
            </svg>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-[#9CA3AF]">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-[2px] ${isCritical ? 'bg-[#E5483F]' : 'bg-[#F59E0B]'}`}
                  aria-hidden="true"
                />
                <span>
                  Rekaman{' '}
                  <span className="font-mono-num text-[#D1D5DB]">
                    {formatBytes(info.recordingsBytes)}
                  </span>
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-[#4B5563]" aria-hidden="true" />
                <span>
                  Data &amp; cache{' '}
                  <span className="font-mono-num text-[#D1D5DB]">
                    {formatBytes(info.otherUsageBytes)}
                  </span>
                </span>
              </span>
            </div>
            <span className="font-mono-num">{formatPercent(usedPercent)} terpakai</span>
          </div>

          {isLow && (
            <p
              className={`text-[11px] leading-relaxed ${
                isCritical ? 'text-[#FCA5A5]' : 'text-[#FCD34D]'
              }`}
            >
              {isCritical
                ? 'Penyimpanan lokal hampir penuh. Unduh lalu hapus rekaman lama atau gunakan folder simpan langsung.'
                : 'Ruang penyimpanan lokal mulai menipis. Pertimbangkan untuk mengunduh dan menghapus rekaman lama.'}
            </p>
          )}
        </>
      )}

      {info !== null && !supported && (
        <p className="text-[11px] text-[#8B92A0] leading-relaxed">
          Perkiraan kuota penyimpanan tidak tersedia di browser ini. Rekaman dan konfigurasi tetap
          disimpan secara lokal.
        </p>
      )}

      {info?.persisted === true && (
        <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-[#4ADE80]/90">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Penyimpanan persisten aktif — terlindungi dari pembersihan otomatis browser.</span>
        </div>
      )}

      {info?.canRequestPersist && info.persisted === false && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
          <span className="text-[11px] text-[#8B92A0] leading-snug">
            Minta izin browser agar rekaman tidak terhapus otomatis saat ruang perangkat menipis.
          </span>
          <button
            type="button"
            disabled={requestingPersist}
            onClick={() => void handleRequestPersist()}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#1A1D22] border border-white/[0.09] px-2.5 text-[11px] font-medium text-[#E5E7EB] hover:bg-[#23272F] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{requestingPersist ? 'Meminta izin...' : 'Lindungi dari hapus otomatis'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
