import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  GitBranch,
  Globe,
  Heart,
  Mail,
  RefreshCw,
  Scale,
  Send,
} from 'lucide-react';
import { usePwaStatus } from '../hooks/usePWAInstall';
import {
  APP_DESCRIPTION,
  APP_LINKS,
  APP_NAME,
  APP_RELEASE_DATE,
  APP_TAGLINE,
  APP_VERSION,
  RELEASE_NOTES,
  WORKER_COMPAT_VERSION,
} from '../data/appInfo';
import type { ProjectLink, ReleaseNoteItem } from '../data/appInfo';
import {
  sendAppOpenPing,
  submitFeedback,
  type TelemetryCategory,
} from '../utils/telemetry';
import {
  FieldLabel,
  SectionHeading,
  StudioInput,
  StudioSelect,
  StudioTextarea,
  ToggleSwitch,
} from './ui/Controls';

function kindColor(kind: ReleaseNoteItem['kind']): string {
  switch (kind) {
    case 'Baru':
      return 'text-[#4ADE80]';
    case 'Keamanan':
      return 'text-[#FCA5A5]';
    case 'Perbaikan':
      return 'text-[#FCD34D]';
    case 'Panduan':
      return 'text-[#93C5FD]';
  }
}

function CommunityLinkRow({
  link,
  icon: Icon,
}: {
  link: ProjectLink;
  icon: typeof GitBranch;
}) {
  if (link.draft) {
    return (
      <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3.5">
        <div className="flex items-start gap-3 min-w-0">
          <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#6F7682]" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-sm font-medium text-[#D1D5DB]">{link.label}</span>
              <span className="text-[11px] font-medium text-[#FCD34D]/85">Draft</span>
            </div>
            <p className="mt-0.5 text-xs text-[#8B92A0] leading-relaxed">{link.description}</p>
            <p className="mt-0.5 font-mono text-[11px] text-[#6F7682] truncate">{link.handle}</p>
          </div>
        </div>
        <span className="text-[11px] text-[#6F7682] whitespace-nowrap shrink-0">Segera</span>
      </div>
    );
  }

  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.03] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E5483F]"
    >
      <div className="flex items-start gap-3 min-w-0">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#F3F4F6]">{link.label}</div>
          <p className="mt-0.5 text-xs text-[#9CA3AF] leading-relaxed">{link.description}</p>
          <p className="mt-0.5 font-mono text-[11px] text-[#8B92A0] truncate">{link.handle}</p>
        </div>
      </div>
      <ExternalLink className="h-4 w-4 shrink-0 text-[#6F7682]" aria-hidden="true" />
    </a>
  );
}

const MAX_FEEDBACK_CHARS = 1500;

function describeFeedbackError(reason: string): string {
  switch (reason) {
    case 'offline':
      return 'Perangkat sedang offline. Sambungkan internet lalu coba lagi.';
    case 'telemetry_endpoint_not_configured':
      return 'Layanan pengiriman pesan belum diaktifkan oleh pengelola aplikasi.';
    case 'empty_message':
      return 'Mohon tulis isi pesan terlebih dahulu.';
    case 'rate_limited':
      return 'Terlalu banyak pengiriman dalam waktu singkat. Coba lagi sebentar.';
    case 'payload_too_large':
      return 'Pesan terlalu panjang. Persingkat lalu coba kirim ulang.';
    case 'timeout':
      return 'Waktu tunggu server habis. Silakan coba lagi sebentar.';
    default:
      return 'Gagal mengirim masukan saat ini. Silakan coba lagi nanti.';
  }
}

export function AboutTab({
  radioName = '',
  shareRadioName = true,
  onToggleShareRadioName,
  onNotify,
  updateBlocked = false,
}: {
  radioName?: string;
  shareRadioName?: boolean;
  onToggleShareRadioName?: (next: boolean) => void;
  onNotify?: (msg: string) => void;
  updateBlocked?: boolean;
}) {
  const {
    needRefresh,
    updateCheckStatus,
    updateCheckMessage,
    lastCheckedAt,
    checkForUpdate,
    applyUpdate,
  } = usePwaStatus();
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [openVersion, setOpenVersion] = useState<string | null>(RELEASE_NOTES[0]?.version ?? null);
  const [category, setCategory] = useState<TelemetryCategory>('Saran Fitur');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [sending, setSending] = useState(false);
  const [sentOk, setSentOk] = useState(false);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const checkingUpdate = updateCheckStatus === 'checking';

  const effectiveRadioName = shareRadioName ? radioName : '';
  const supportEmail = APP_LINKS.developer.supportEmail.trim();
  const mailtoHref = supportEmail
    ? `mailto:${supportEmail}?subject=${encodeURIComponent(
        `[${APP_NAME} · ${category}] ${subject.trim() || 'Masukan Pengguna'}`,
      )}&body=${encodeURIComponent(
        `${message.trim()}\n\n---\nVersi: v${APP_VERSION}${
          effectiveRadioName ? `\nProfil Radio: ${effectiveRadioName}` : ''
        }${contact.trim() ? `\nKontak: ${contact.trim()}` : ''}`,
      )}`
    : '';

  const handleSubmitFeedback = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    if (!message.trim()) {
      setErrorReason('empty_message');
      setSentOk(false);
      return;
    }

    setSending(true);
    setErrorReason(null);
    setSentOk(false);

    const result = await submitFeedback({
      category,
      subject,
      message,
      contact,
      radioName: effectiveRadioName,
    });

    setSending(false);
    if (result.ok) {
      setSentOk(true);
      setSubject('');
      setMessage('');
      setContact('');
      onNotify?.('Masukan berhasil terkirim');
      void sendAppOpenPing(effectiveRadioName);
    } else {
      setErrorReason(result.reason);
    }
  };

  return (
    <div className="space-y-6">
      {/* Identitas Aplikasi */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#16191E] p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-4">
          <img
            src="/pwa-192x192.png"
            alt={`Ikon ${APP_NAME}`}
            width={56}
            height={56}
            referrerPolicy="no-referrer"
            className="h-14 w-14 rounded-2xl border border-white/[0.09] shrink-0"
          />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-bold tracking-tight text-[#F9FAFB]">
              {APP_NAME}
            </h2>
            <p className="text-xs font-medium text-[#A1A7B3]">{APP_TAGLINE}</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono-num text-xs text-[#D1D5DB]">
              <span className="font-semibold text-[#F9FAFB]">v{APP_VERSION}</span>
              <span aria-hidden="true" className="text-[#6F7682]">·</span>
              <span className="text-[#9CA3AF]">{APP_RELEASE_DATE}</span>
              <span aria-hidden="true" className="text-[#6F7682]">·</span>
              <span className="text-[#9CA3AF]">Worker v{WORKER_COMPAT_VERSION}</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#B4BAC6] leading-relaxed">{APP_DESCRIPTION}</p>

        <div className="pt-2 border-t border-white/[0.07] space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void checkForUpdate()}
              className="flex min-h-[40px] items-center gap-2 rounded-xl bg-[#22262E] border border-white/[0.09] px-3.5 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2B303A] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{checkingUpdate ? 'Memeriksa...' : 'Cek Pembaruan'}</span>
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
                className="flex min-h-[40px] items-center gap-2 rounded-xl bg-[#E5483F] px-3.5 text-xs font-semibold text-white hover:bg-[#d13b33] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${applyingUpdate ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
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
              Pembaruan siap dipasang, namun ditunda sementara agar siaran atau rekaman tidak terputus.
            </p>
          )}
        </div>
      </div>

      {/* Catatan Rilis (Dropdown) */}
      <div className="space-y-3">
        <SectionHeading
          title="Catatan Rilis"
          description="Pilih versi di bawah untuk melihat rincian pembaruan."
        />

        <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
          {RELEASE_NOTES.map((release, idx) => {
            const isOpen = openVersion === release.version;
            const isLatest = idx === 0;
            const panelId = `release-panel-${release.version}`;
            return (
              <div key={release.version}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpenVersion(isOpen ? null : release.version)}
                  className="flex w-full min-h-[52px] items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E5483F]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono-num text-sm font-semibold text-[#F9FAFB]">
                        v{release.version}
                      </span>
                      {isLatest && (
                        <span className="text-[11px] font-semibold text-[#E5483F]">Terbaru</span>
                      )}
                      {release.workerUpdated && (
                        <>
                          <span aria-hidden="true" className="text-[#6F7682]">·</span>
                          <span className="text-[11px] text-[#FCD34D]">Update Worker</span>
                        </>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#9CA3AF]">
                      <span className="text-[#C7CCD6]">{release.title}</span>
                      <span aria-hidden="true" className="text-[#6F7682]">·</span>
                      <span className="font-mono-num text-[11px] text-[#8B92A0]">{release.date}</span>
                    </div>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#8B92A0] transition-transform duration-150 ${
                      isOpen ? 'rotate-180 text-[#F3F4F6]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {isOpen && (
                  <div
                    id={panelId}
                    className="border-t border-white/[0.05] bg-[#101216] px-4 py-3.5 space-y-2.5"
                  >
                    <ul className="space-y-2 text-xs text-[#C7CCD6] leading-relaxed">
                      {release.items.map((item, itemIdx) => (
                        <li key={itemIdx} className="flex items-start gap-2.5">
                          <span
                            className={`w-[62px] shrink-0 font-semibold ${kindColor(item.kind)}`}
                          >
                            {item.kind}
                          </span>
                          <span className="min-w-0 flex-1">{item.text}</span>
                        </li>
                      ))}
                    </ul>
                    {release.workerUpdated && (
                      <p className="border-t border-white/[0.06] pt-2 text-[11px] text-[#FCD34D]/90 leading-relaxed">
                        Versi ini memperbarui skrip Cloudflare Worker. Disarankan deploy ulang Jalur 1 maupun Jalur 2 pribadi Anda.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Kirim Pesan & Masukan */}
      <div className="space-y-3">
        <SectionHeading
          title="Kirim Pesan"
          description="Laporkan bug, kirim saran fitur, atau sampaikan pesan langsung ke pengembang."
        />

        <form
          onSubmit={handleSubmitFeedback}
          className="rounded-2xl border border-white/[0.08] bg-[#131518] p-4 space-y-3.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <FieldLabel htmlFor="fb-category" label="Kategori" />
              <StudioSelect
                id="fb-category"
                value={category}
                disabled={sending}
                onChange={(e) => setCategory(e.target.value as TelemetryCategory)}
              >
                <option value="Saran Fitur">Saran Fitur</option>
                <option value="Bug">Bug</option>
                <option value="Pesan">Pesan</option>
              </StudioSelect>
            </div>
            <div>
              <FieldLabel htmlFor="fb-subject" label="Subjek (opsional)" />
              <StudioInput
                id="fb-subject"
                type="text"
                maxLength={120}
                disabled={sending}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Ringkasan singkat"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="fb-message" className="text-xs font-medium text-[#D1D5DB]">
                Pesan
              </label>
              <span className="font-mono-num text-[11px] text-[#8B92A0]">
                {message.length}/{MAX_FEEDBACK_CHARS}
              </span>
            </div>
            <StudioTextarea
              id="fb-message"
              rows={4}
              maxLength={MAX_FEEDBACK_CHARS}
              required
              disabled={sending}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (errorReason === 'empty_message') setErrorReason(null);
              }}
              placeholder="Tulis kendala, langkah reproduksi, atau saran Anda..."
            />
          </div>

          <div>
            <FieldLabel htmlFor="fb-contact" label="Kontak balik (opsional)" />
            <StudioInput
              id="fb-contact"
              type="text"
              maxLength={160}
              disabled={sending}
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="Email, WhatsApp, atau Telegram"
            />
          </div>

          {onToggleShareRadioName && (
            <div className="border-t border-white/[0.06] pt-2">
              <ToggleSwitch
                checked={shareRadioName}
                onChange={onToggleShareRadioName}
                label="Sertakan nama profil radio aktif pada telemetri & masukan"
                description="Opsional. Jika dimatikan, hanya versi aplikasi dan tipe perangkat yang dikirim."
              />
            </div>
          )}

          <p className="text-[11px] text-[#8B92A0] leading-relaxed">
            Saat dikirim, aplikasi menyertakan versi (v{APP_VERSION}), tipe perangkat
            {effectiveRadioName ? `, dan nama profil radio aktif (${effectiveRadioName})` : ''} —
            tanpa alamat server, kata sandi, atau token.
          </p>

          {sentOk && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-[#4ADE80]/25 bg-[#4ADE80]/10 px-3.5 py-2.5 text-xs text-[#BBF7D0]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4ADE80]" aria-hidden="true" />
              <span>Terima kasih! Masukan Anda berhasil terkirim.</span>
            </div>
          )}

          {errorReason && (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-[#E5483F]/35 bg-[#E5483F]/10 px-3.5 py-3 text-xs text-[#FECACA]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#FCA5A5]" aria-hidden="true" />
                <div className="min-w-0">
                  <p>{describeFeedbackError(errorReason)}</p>
                </div>
              </div>
              {mailtoHref && (
                <a
                  href={mailtoHref}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.14] bg-[#16191E] px-3 text-xs font-medium text-[#F3F4F6] hover:bg-white/[0.08] transition-colors"
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Buka Aplikasi Email</span>
                </a>
              )}
            </div>
          )}

          <div className="pt-0.5">
            <button
              type="submit"
              disabled={sending}
              className="flex w-full sm:w-auto min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#E5483F] px-5 text-xs font-semibold text-white hover:bg-[#d13b33] disabled:opacity-60 disabled:cursor-not-allowed transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{sending ? 'Mengirim...' : 'Kirim Saran & Laporan Bug'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Developer, Lisensi & Donasi */}
      <div className="space-y-3">
        <SectionHeading title="Developer, Lisensi & Dukungan" />

        <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
          <a
            href={APP_LINKS.developer.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.03] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            <div className="flex items-start gap-3 min-w-0">
              <Globe className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs text-[#8B92A0]">Developer</div>
                <div className="text-sm font-semibold text-[#F3F4F6]">
                  {APP_LINKS.developer.name}
                </div>
                <div className="font-mono text-[11px] text-[#9CA3AF] truncate">
                  aiprojek01.my.id
                </div>
              </div>
            </div>
            <ExternalLink className="h-4 w-4 shrink-0 text-[#6F7682]" aria-hidden="true" />
          </a>

          <a
            href={APP_LINKS.license.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.03] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E5483F]"
          >
            <div className="flex items-start gap-3 min-w-0">
              <Scale className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs text-[#8B92A0]">Lisensi</div>
                <div className="text-sm font-semibold text-[#F3F4F6]">
                  {APP_LINKS.license.name}{' '}
                  <span className="text-xs font-normal text-[#9CA3AF]">
                    ({APP_LINKS.license.fullName})
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#9CA3AF] leading-relaxed">
                  {APP_LINKS.license.summary}
                </p>
                <span className="mt-1 inline-block text-xs font-medium text-[#E5483F]">
                  Baca salinan lisensi GNU GPLv3
                </span>
              </div>
            </div>
            <ExternalLink className="h-4 w-4 shrink-0 text-[#6F7682]" aria-hidden="true" />
          </a>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-4 bg-[#16191E]">
            <div className="flex items-start gap-3 min-w-0">
              <Heart className="mt-0.5 h-4 w-4 shrink-0 text-[#E5483F]" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F3F4F6]">
                  Donasi · {APP_LINKS.donation.label}
                </div>
                <p className="mt-0.5 text-xs text-[#9CA3AF] leading-relaxed">
                  {APP_LINKS.donation.description}
                </p>
              </div>
            </div>
            <a
              href={APP_LINKS.donation.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F]"
            >
              <span>Donasi via {APP_LINKS.donation.platform}</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>

      {/* Repositori & Komunitas (Draft) */}
      <div className="space-y-3">
        <SectionHeading
          title="Repositori & Komunitas"
          description={
            [APP_LINKS.github, APP_LINKS.telegram].some((l) => l.draft)
              ? 'Tautan bertanda Draft adalah pratinjau awal dan belum dipublikasikan.'
              : 'Kode sumber terbuka, pelaporan isu, dan diskusi pengguna.'
          }
        />

        <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
          <CommunityLinkRow link={APP_LINKS.github} icon={GitBranch} />
          <CommunityLinkRow link={APP_LINKS.telegram} icon={Send} />
        </div>
      </div>

      <p className="border-t border-white/[0.07] pt-4 text-[11px] text-[#6F7682] leading-relaxed">
        {APP_NAME} dikembangkan secara independen oleh{' '}
        <a
          href={APP_LINKS.developer.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#9CA3AF] hover:text-[#F3F4F6] underline-offset-4 hover:underline transition-colors"
        >
          {APP_LINKS.developer.name}
        </a>
        .
      </p>
    </div>
  );
}
