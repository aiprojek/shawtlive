import { useEffect, useRef } from 'react';
import { Sparkles, X } from 'lucide-react';
import { APP_NAME, type ReleaseNote } from '../data/appInfo';
import { ReleaseNoteItems } from './ReleaseNotes';

interface WhatsNewModalProps {
  release: ReleaseNote;
  onClose: () => void;
  onOpenAbout: () => void;
}

export function WhatsNewModal({ release, onClose, onOpenAbout }: WhatsNewModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === dialogRef.current) {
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
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="whats-new-title"
      aria-describedby="whats-new-desc"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#15181D] p-5 sm:p-6 shadow-2xl space-y-4 outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#4ADE80]/25 bg-[#4ADE80]/10 text-[#4ADE80]">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="font-medium text-[#4ADE80]">Aplikasi diperbarui</span>
                <span aria-hidden="true" className="text-[#6F7682]">·</span>
                <span className="font-mono-num font-semibold text-[#F9FAFB]">
                  v{release.version}
                </span>
                <span aria-hidden="true" className="text-[#6F7682]">·</span>
                <span className="font-mono-num text-[#8B92A0]">{release.date}</span>
              </div>
              <h3
                id="whats-new-title"
                className="mt-0.5 font-display text-base font-semibold tracking-tight text-[#F9FAFB] leading-snug"
              >
                {APP_NAME} v{release.version} — Yang Baru
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pemberitahuan pembaruan"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#9CA3AF] hover:bg-white/[0.06] hover:text-[#F9FAFB] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p id="whats-new-desc" className="text-xs sm:text-[13px] text-[#B4BAC6] leading-relaxed">
          {release.title}. Berikut ringkasan perubahan pada versi yang sedang Anda gunakan:
        </p>

        <div className="rounded-xl border border-white/[0.07] bg-[#101216] p-4 max-h-[45dvh] overflow-y-auto">
          <ReleaseNoteItems items={release.items} />
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 border-t border-white/[0.08] pt-3.5">
          <button
            type="button"
            onClick={onOpenAbout}
            className="min-h-[40px] rounded-xl px-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            Lihat semua catatan rilis
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl bg-[#E5483F] px-5 text-xs font-semibold text-white hover:bg-[#d13b33] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            Mengerti
          </button>
        </div>
      </div>
    </div>
  );
}
