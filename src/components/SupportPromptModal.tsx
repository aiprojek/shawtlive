import { useEffect, useRef } from 'react';
import { ExternalLink, Heart, MessageSquare, Star, X } from 'lucide-react';
import { APP_LINKS, APP_NAME } from '../data/appInfo';

export type SupportPromptSource = 'recording' | 'broadcast';

const STORAGE_KEY = 'shawtlive_support_prompt_v1';
const MIN_SESSION_SEC = 120; // Abaikan sesi singkat seperti tes mikrofon
const MIN_SESSIONS_TO_SHOW = 3; // Mulai muncul setelah 3 sesi bermakna selesai
const COOLDOWN_MS = 21 * 24 * 60 * 60 * 1000; // Jeda 21 hari setelah tampil / ditutup
const SESSION_DEDUP_MS = 60 * 1000; // Hindari hitungan ganda saat siaran & rekam berhenti bersamaan

interface SupportPromptState {
  completedSessions: number;
  lastSessionAt: number;
  lastShownAt: number;
  dismissedForever: boolean;
}

const DEFAULT_STATE: SupportPromptState = {
  completedSessions: 0,
  lastSessionAt: 0,
  lastShownAt: 0,
  dismissedForever: false,
};

function readState(): SupportPromptState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<SupportPromptState> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_STATE };
    return {
      completedSessions:
        typeof parsed.completedSessions === 'number' && Number.isFinite(parsed.completedSessions) && parsed.completedSessions >= 0
          ? Math.floor(parsed.completedSessions)
          : 0,
      lastSessionAt:
        typeof parsed.lastSessionAt === 'number' && Number.isFinite(parsed.lastSessionAt) && parsed.lastSessionAt >= 0
          ? parsed.lastSessionAt
          : 0,
      lastShownAt:
        typeof parsed.lastShownAt === 'number' && Number.isFinite(parsed.lastShownAt) && parsed.lastShownAt >= 0
          ? parsed.lastShownAt
          : 0,
      dismissedForever: parsed.dismissedForever === true,
    };
  } catch {
    return null;
  }
}

function writeState(state: SupportPromptState): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * Mencatat sesi siaran/rekaman bermakna yang selesai normal dan menentukan
 * apakah modal ajakan kontribusi layak ditampilkan saat ini.
 */
export function recordMeaningfulSession(
  durationSec: number,
  canShowNow: boolean,
  now = Date.now(),
): boolean {
  if (!Number.isFinite(durationSec) || durationSec < MIN_SESSION_SEC) return false;
  const state = readState();
  if (!state || state.dismissedForever) return false;
  if (state.lastSessionAt > 0 && now - state.lastSessionAt < SESSION_DEDUP_MS) return false;

  const next: SupportPromptState = {
    ...state,
    completedSessions: state.completedSessions + 1,
    lastSessionAt: now,
  };

  const cooldownPassed = next.lastShownAt === 0 || now - next.lastShownAt >= COOLDOWN_MS;
  const shouldShow = canShowNow && next.completedSessions >= MIN_SESSIONS_TO_SHOW && cooldownPassed;

  if (shouldShow) {
    next.lastShownAt = now;
  }

  return writeState(next) && shouldShow;
}

export function snoozeSupportPrompt(now = Date.now()): void {
  const state = readState();
  if (!state || state.dismissedForever) return;
  writeState({ ...state, lastShownAt: now });
}

export function dismissSupportPromptForever(now = Date.now()): void {
  const state = readState() ?? { ...DEFAULT_STATE };
  writeState({ ...state, lastShownAt: now, dismissedForever: true });
}

interface SupportPromptModalProps {
  source: SupportPromptSource;
  onClose: () => void;
  onDismissForever: () => void;
  onOpenFeedback: () => void;
}

export function SupportPromptModal({
  source,
  onClose,
  onDismissForever,
  onOpenFeedback,
}: SupportPromptModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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

  const subtitle = source === 'recording' ? 'Rekaman berhasil disimpan' : 'Siaran selesai';
  const showGithub = !APP_LINKS.github.draft && Boolean(APP_LINKS.github.url);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="support-prompt-title"
      aria-describedby="support-prompt-desc"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#15181D] p-5 sm:p-6 shadow-2xl space-y-5 outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5483F]/25 bg-[#E5483F]/10 text-[#E5483F]">
              <Heart className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#9CA3AF]">{subtitle}</p>
              <h3
                id="support-prompt-title"
                className="font-display text-base font-semibold tracking-tight text-[#F9FAFB] leading-snug"
              >
                Dukung {APP_NAME} tetap gratis
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela ajakan kontribusi"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#9CA3AF] hover:bg-white/[0.06] hover:text-[#F9FAFB] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p id="support-prompt-desc" className="text-xs sm:text-[13px] text-[#D1D5DB] leading-relaxed">
          {APP_NAME} dibuat gratis, tanpa iklan, dan sumber terbuka. Jika aplikasi ini membantu
          kegiatan siaran atau rekaman Anda, Anda bisa ikut mendukung pengembangan dan biaya
          operasional jalur relay gratis.
        </p>

        <div className="space-y-2.5">
          <a
            href={APP_LINKS.donation.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            <Heart className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Donasi via {APP_LINKS.donation.platform}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-90" aria-hidden="true" />
          </a>

          <p className="pt-0.5 text-center text-[11px] text-[#8B92A0]">
            Atau dukung tanpa donasi
          </p>

          <div className={`grid gap-2 ${showGithub ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            {showGithub && (
              <a
                href={APP_LINKS.github.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onClose}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-[#1B1F26] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#242933] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
              >
                <Star className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
                <span>Bintang di GitHub</span>
                <ExternalLink className="h-3 w-3 shrink-0 text-[#6F7682]" aria-hidden="true" />
              </a>
            )}
            <button
              type="button"
              onClick={onOpenFeedback}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-[#1B1F26] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#242933] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
            >
              <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
              <span>Kirim masukan</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 border-t border-white/[0.08] pt-3.5">
          <button
            type="button"
            onClick={onDismissForever}
            className="min-h-[40px] rounded-xl px-2 text-xs text-[#8B92A0] hover:text-[#D1D5DB] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            Jangan tampilkan lagi
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-xl border border-white/[0.12] bg-[#22262E] px-5 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2B303A] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            Nanti saja
          </button>
        </div>
      </div>
    </div>
  );
}
