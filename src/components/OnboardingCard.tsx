import { CheckCircle2, X } from 'lucide-react';

export function OnboardingCard({
  hasServer,
  armed,
  isLive,
  onAddServer,
  onArmAudio,
  onDismiss,
}: {
  hasServer: boolean;
  armed: boolean;
  isLive: boolean;
  onAddServer: () => void;
  onArmAudio: () => void;
  onDismiss: () => void;
}) {
  const steps = [
    {
      num: 1,
      done: hasServer,
      title: 'Tambah server radio',
      desc: 'Icecast, SHOUTcast, Radio.co, atau WebRTC WHIP.',
      actionLabel: hasServer ? 'Lihat Server' : 'Atur Server',
      onAction: onAddServer,
    },
    {
      num: 2,
      done: armed,
      title: 'Aktifkan & uji mikrofon',
      desc: 'Izinkan akses audio lalu pantau level pada VU Meter.',
      actionLabel: armed ? 'Aktif' : 'Aktifkan Audio',
      onAction: onArmAudio,
      disabled: armed,
    },
    {
      num: 3,
      done: isLive,
      title: 'Mulai siaran',
      desc: 'Tekan tombol Mulai Siaran di konsol utama.',
    },
  ];

  return (
    <section
      aria-label="Panduan cepat memulai"
      className="rounded-2xl border border-white/[0.09] bg-[#131518] p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-[#F9FAFB]">
            Mulai siaran dalam 3 langkah
          </h2>
          <p className="mt-0.5 text-xs text-[#9CA3AF]">
            Panduan singkat untuk menyiapkan siaran pertama Anda.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup panduan cepat"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#8B92A0] hover:text-white hover:bg-white/[0.06]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <ol className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {steps.map((step) => (
          <li
            key={step.num}
            className="flex flex-col justify-between gap-2.5 rounded-xl border border-white/[0.07] bg-[#0F1114] p-3"
          >
            <div className="flex items-start gap-2.5">
              {step.done ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#4ADE80]"
                  aria-hidden="true"
                />
              ) : (
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1F232B] font-mono-num text-[11px] font-semibold text-[#D1D5DB]">
                  {step.num}
                </span>
              )}
              <div className="min-w-0">
                <div
                  className={`text-xs font-semibold ${
                    step.done ? 'text-[#9CA3AF] line-through' : 'text-[#F3F4F6]'
                  }`}
                >
                  {step.title}
                </div>
                <p className="mt-0.5 text-[11px] text-[#8B92A0] leading-relaxed">{step.desc}</p>
              </div>
            </div>
            {step.onAction && step.actionLabel && !step.done && (
              <button
                type="button"
                disabled={step.disabled}
                onClick={step.onAction}
                className="self-start min-h-[34px] rounded-lg bg-[#22262E] border border-white/[0.09] px-3 text-[11px] font-semibold text-[#F3F4F6] hover:bg-[#2B303A] disabled:opacity-50"
              >
                {step.actionLabel}
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
