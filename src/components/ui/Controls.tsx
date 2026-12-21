import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  accent = 'red',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  accent?: 'red' | 'amber' | 'neutral';
}) {
  const activeBg =
    accent === 'amber' ? 'bg-[#F59E0B]' : accent === 'neutral' ? 'bg-[#4B5563]' : 'bg-[#E5483F]';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full min-h-[44px] items-center justify-between gap-4 py-1.5 text-left transition-opacity disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5483F] rounded-lg"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[#F3F4F6] leading-snug">{label}</span>
        {description && (
          <span className="mt-0.5 block text-xs text-[#9CA3AF] leading-relaxed">{description}</span>
        )}
      </span>
      <span
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-white/10 transition-colors duration-150 ${
          checked ? activeBg : 'bg-[#23272F]'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-150 ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </span>
    </button>
  );
}

export function SectionHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h3 className="font-display text-base font-semibold text-[#F3F4F6] tracking-tight">{title}</h3>
        {description && (
          <p className="mt-0.5 text-xs text-[#9CA3AF] leading-relaxed">{description}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function FieldLabel({
  htmlFor,
  label,
  value,
}: {
  htmlFor?: string;
  label: string;
  value?: string;
}) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <label htmlFor={htmlFor} className="text-xs font-medium text-[#A1A7B3]">
        {label}
      </label>
      {value !== undefined && (
        <span className="font-mono-num text-xs text-[#D1D5DB]">{value}</span>
      )}
    </div>
  );
}

export function StudioInput({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full min-h-[44px] rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3.5 text-base sm:text-sm text-[#F3F4F6] placeholder:text-[#6B7280] focus:border-[#E5483F]/70 focus:outline-none focus:ring-2 focus:ring-[#E5483F]/25 disabled:opacity-50 ${className}`}
    />
  );
}

export function StudioSelect({ className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full min-h-[44px] rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3 text-base sm:text-sm text-[#F3F4F6] focus:border-[#E5483F]/70 focus:outline-none focus:ring-2 focus:ring-[#E5483F]/25 disabled:opacity-50 ${className}`}
    >
      {children}
    </select>
  );
}

export function StudioTextarea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3.5 py-2.5 text-base sm:text-sm text-[#F3F4F6] placeholder:text-[#6B7280] focus:border-[#E5483F]/70 focus:outline-none focus:ring-2 focus:ring-[#E5483F]/25 disabled:opacity-50 ${className}`}
    />
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  fullWidth = false,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  fullWidth?: boolean;
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-1 rounded-xl bg-[#131518] border border-white/[0.07] p-1 overflow-x-auto no-scrollbar ${
        fullWidth ? 'w-full' : 'max-w-full'
      }`}
    >
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => {
              let nextIdx = idx;
              if (e.key === 'ArrowRight') nextIdx = (idx + 1) % options.length;
              else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + options.length) % options.length;
              else if (e.key === 'Home') nextIdx = 0;
              else if (e.key === 'End') nextIdx = options.length - 1;
              else return;
              e.preventDefault();
              onChange(options[nextIdx].value);
              const tabs = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
              tabs?.[nextIdx]?.focus();
            }}
            className={`min-h-[44px] rounded-lg px-2.5 sm:px-3.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#E5483F] ${
              fullWidth ? 'flex-1' : ''
            } ${
              active
                ? 'bg-[#252A33] text-[#F9FAFB]'
                : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function ConfirmBanner({
  message,
  confirmLabel,
  cancelLabel = 'Batal',
  tone = 'danger',
  onConfirm,
  onCancel,
}: {
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'amber';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const btnCls =
    tone === 'amber'
      ? 'bg-[#F59E0B] text-[#0B0C0E] hover:bg-[#d97706]'
      : 'bg-[#E5483F] text-white hover:bg-[#d13b33]';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#1A1D22] border border-white/[0.12] px-3.5 py-2.5">
      <p className="text-xs text-[#E5E7EB] leading-snug">{message}</p>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] rounded-lg px-3.5 text-xs font-medium text-[#A1A7B3] hover:text-white hover:bg-white/[0.06] whitespace-nowrap"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`min-h-[44px] rounded-lg px-4 text-xs font-semibold whitespace-nowrap ${btnCls}`}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}
