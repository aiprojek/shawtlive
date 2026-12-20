import { useEffect, useRef, useState } from 'react';
import { Check, Download, RefreshCw, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall, usePwaStatus } from '../hooks/usePWAInstall';

export function PWAInstallButton({
  variant = 'header',
  updateBlocked = false,
}: {
  variant?: 'header' | 'card';
  updateBlocked?: boolean;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const {
    offlineReady,
    needRefresh,
    updateCheckStatus,
    updateCheckMessage,
    lastCheckedAt,
    checkForUpdate,
    applyUpdate,
  } = usePwaStatus();
  const isOnline = useOnlineStatus();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const iosDialogRef = useRef<HTMLDivElement | null>(null);
  const checking = updateCheckStatus === 'checking';

  useEffect(() => {
    if (!showIOSGuide) return;
    const prevOverflow = document.body.style.overflow;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    iosDialogRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowIOSGuide(false);
        return;
      }
      if (e.key === 'Tab' && iosDialogRef.current) {
        const focusable = Array.from(
          iosDialogRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === iosDialogRef.current) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      prevFocused?.focus?.();
    };
  }, [showIOSGuide]);

  const iosModal = showIOSGuide ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-install-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={() => setShowIOSGuide(false)}
    >
      <div
        ref={iosDialogRef}
        tabIndex={-1}
        className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#15181D] p-5 shadow-2xl space-y-4 outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <img
            src="/apple-touch-icon.png"
            alt="Ikon ShawtLive"
            width={44}
            height={44}
            referrerPolicy="no-referrer"
            className="h-11 w-11 rounded-xl border border-white/[0.08] shrink-0"
          />
          <div>
            <h3 id="ios-install-title" className="text-sm font-semibold text-[#F9FAFB]">
              Pasang di iPhone / iPad
            </h3>
            <p className="text-xs text-[#9CA3AF]">Tambahkan ke Layar Utama lewat Safari</p>
          </div>
        </div>

        <ol className="space-y-2.5 text-xs text-[#D1D5DB] leading-relaxed list-decimal list-outside pl-5">
          <li>
            Ketuk tombol{' '}
            <span className="inline-flex items-center gap-1 font-semibold text-[#F9FAFB]">
              <Share className="h-3.5 w-3.5" aria-hidden="true" />
              Bagikan (Share)
            </span>{' '}
            pada bilah bawah atau atas Safari.
          </li>
          <li>
            Geser ke bawah lalu pilih{' '}
            <strong className="font-semibold text-[#F9FAFB]">Tambahkan ke Layar Utama</strong>{' '}
            (Add to Home Screen).
          </li>
          <li>
            Ketuk <strong className="font-semibold text-[#F9FAFB]">Tambah</strong> di pojok kanan atas.
          </li>
        </ol>

        <button
          type="button"
          onClick={() => setShowIOSGuide(false)}
          className="w-full min-h-[44px] rounded-xl bg-[#22262E] border border-white/[0.09] text-xs font-semibold text-[#F3F4F6] hover:bg-[#2B303A] transition-colors"
        >
          Mengerti
        </button>
      </div>
    </div>
  ) : null;

  if (variant === 'header') {
    if (isInstalled) return null;

    if (isInstallable) {
      return (
        <button
          type="button"
          onClick={() => void install()}
          className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#E5483F] px-3 text-xs font-semibold text-white hover:bg-[#d13b33] whitespace-nowrap shrink-0 transition-colors"
        >
          <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Instal</span>
        </button>
      );
    }

    if (isIOS) {
      return (
        <>
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.1] px-3 text-xs font-semibold text-[#F3F4F6] hover:bg-[#23272F] whitespace-nowrap shrink-0 transition-colors"
          >
            <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Instal</span>
          </button>
          {iosModal}
        </>
      );
    }

    return null;
  }

  return (
    <>
      <div className="rounded-2xl border border-white/[0.08] bg-[#16191E] p-4 space-y-3.5">
        <div className="flex items-start gap-3">
          <img
            src="/pwa-192x192.png"
            alt="Ikon ShawtLive"
            width={44}
            height={44}
            referrerPolicy="no-referrer"
            className="h-11 w-11 rounded-xl border border-white/[0.08] shrink-0"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-sm font-semibold text-[#F3F4F6]">
              Aplikasi &amp; Mode Offline (PWA)
            </div>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Seluruh antarmuka, font, audio worklet, dan encoder MP3 tersimpan otomatis di perangkat sehingga aplikasi tetap dapat dibuka penuh, mengatur profil, dan merekam saat offline. Siaran langsung tetap memerlukan internet.
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#D1D5DB]">
              <span className={offlineReady ? 'text-[#4ADE80]' : 'text-[#9CA3AF]'}>
                {offlineReady ? 'Cache offline aktif' : 'Menyiapkan cache offline…'}
              </span>
              <span aria-hidden="true" className="text-[#6F7682]">·</span>
              <span className={isOnline ? 'text-[#9CA3AF]' : 'text-[#FCD34D]'}>
                {isOnline ? 'Online' : 'Offline'}
              </span>
              {isInstalled && (
                <>
                  <span aria-hidden="true" className="text-[#6F7682]">·</span>
                  <span className="inline-flex items-center gap-1 text-[#4ADE80]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Terpasang</span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={() => void install()}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] transition-colors whitespace-nowrap"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Pasang ShawtLive</span>
            </button>
          )}
          {!isInstalled && !isInstallable && isIOS && (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#22262E] border border-white/[0.09] px-4 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2B303A] transition-colors whitespace-nowrap"
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              <span>Cara Pasang di iPhone / iPad</span>
            </button>
          )}
          <button
            type="button"
            disabled={checking}
            onClick={() => void checkForUpdate()}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#22262E] border border-white/[0.09] px-4 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2B303A] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{checking ? 'Memeriksa...' : 'Cek Pembaruan'}</span>
          </button>
          {needRefresh && (
            <button
              type="button"
              disabled={updateBlocked || applyingUpdate}
              onClick={() => {
                if (updateBlocked || applyingUpdate) return;
                setApplyingUpdate(true);
                void applyUpdate();
              }}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`h-4 w-4 ${applyingUpdate ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>
                {updateBlocked
                  ? 'Pembaruan Tertunda'
                  : applyingUpdate
                    ? 'Memuat Ulang...'
                    : 'Perbarui Sekarang'}
              </span>
            </button>
          )}
        </div>

        {(updateCheckMessage || lastCheckedAt) && (
          <p
            role="status"
            aria-live="polite"
            className={`text-[11px] leading-relaxed ${
              updateCheckStatus === 'update-ready'
                ? 'text-[#FCA5A5]'
                : updateCheckStatus === 'up-to-date'
                  ? 'text-[#4ADE80]'
                  : updateCheckStatus === 'offline' || updateCheckStatus === 'error'
                    ? 'text-[#FCD34D]'
                    : 'text-[#9CA3AF]'
            }`}
          >
            {updateCheckMessage}
            {lastCheckedAt && updateCheckStatus !== 'checking' && (
              <span className="text-[#6F7682]">
                {' '}
                · Dicek{' '}
                {new Date(lastCheckedAt).toLocaleTimeString('id-ID', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </p>
        )}

        {needRefresh && updateBlocked && (
          <p className="text-[11px] text-[#FCD34D] leading-relaxed">
            Pembaruan versi baru siap, namun ditunda sementara agar siaran atau rekaman yang sedang berjalan tidak terputus.
          </p>
        )}

        {!isInstalled && !isInstallable && !isIOS && (
          <p className="text-[11px] text-[#8B92A0] leading-relaxed">
            Untuk memasang ke layar utama atau desktop, buka menu browser (ikon titik tiga atau ikon instal di bilah alamat) lalu pilih <strong className="text-[#D1D5DB] font-medium">Instal aplikasi</strong> atau <strong className="text-[#D1D5DB] font-medium">Tambahkan ke Layar Utama</strong>.
          </p>
        )}
      </div>
      {iosModal}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] left-3 right-3 sm:left-4 sm:right-auto lg:bottom-4 z-40 flex items-center gap-2 rounded-xl border border-amber-400/30 bg-[#1F1A10]/95 px-3.5 py-2.5 text-xs font-medium text-[#FDE68A] shadow-xl backdrop-blur-md"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
      <span>Mode offline — pengaturan &amp; rekam tetap aktif; siaran butuh internet.</span>
    </div>
  );
}

export function PWAUpdateBanner({ blocked }: { blocked: boolean }) {
  const { needRefresh, updateNoticeNonce, applyUpdate } = usePwaStatus();
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (updateNoticeNonce > 0) {
      setDismissed(false);
    }
  }, [updateNoticeNonce]);

  if (!needRefresh || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5483F]/35 bg-[#1B1517] px-4 py-3 text-xs text-[#F3F4F6]"
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" aria-hidden="true" />
        <p className="leading-relaxed">
          {blocked
            ? 'Pembaruan ShawtLive tersedia. Reload ditunda otomatis hingga siaran dan rekaman selesai.'
            : 'Versi baru ShawtLive siap digunakan. Muat ulang untuk menerapkan pembaruan.'}
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {!blocked && (
          <button
            type="button"
            disabled={applying}
            onClick={() => {
              setApplying(true);
              void applyUpdate();
            }}
            className="min-h-[38px] rounded-xl bg-[#E5483F] px-3.5 text-xs font-semibold text-white hover:bg-[#d13b33] disabled:opacity-50 whitespace-nowrap"
          >
            {applying ? 'Memuat...' : 'Perbarui Sekarang'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Tunda pemberitahuan pembaruan"
          className="flex h-[38px] w-[38px] items-center justify-center rounded-xl text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
