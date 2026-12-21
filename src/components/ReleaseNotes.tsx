import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { RELEASE_NOTES, type ReleaseNote, type ReleaseNoteItem } from '../data/appInfo';

export function releaseKindColor(kind: ReleaseNoteItem['kind']): string {
  switch (kind) {
    case 'Baru':
      return 'text-[#4ADE80]';
    case 'Peningkatan':
      return 'text-[#60A5FA]';
    case 'Perbaikan':
      return 'text-[#FCD34D]';
    case 'Keamanan':
      return 'text-[#FCA5A5]';
    case 'Panduan':
      return 'text-[#93C5FD]';
  }
}

export function ReleaseNoteItems({
  items,
  className = '',
}: {
  items: readonly ReleaseNoteItem[];
  className?: string;
}) {
  return (
    <ul className={`space-y-2.5 text-xs text-[#C7CCD6] leading-relaxed ${className}`}>
      {items.map((item, itemIdx) => (
        <li key={`${item.kind}-${itemIdx}`} className="flex items-start gap-2.5">
          <span className={`w-[82px] shrink-0 font-semibold ${releaseKindColor(item.kind)}`}>
            {item.kind}
          </span>
          <span className="min-w-0 flex-1">{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function ReleaseNotesList({
  releases = RELEASE_NOTES,
  defaultOpenVersion = releases[0]?.version ?? null,
}: {
  releases?: readonly ReleaseNote[];
  defaultOpenVersion?: string | null;
}) {
  const [openVersion, setOpenVersion] = useState<string | null>(defaultOpenVersion);

  return (
    <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
      {releases.map((release, idx) => {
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
                className="border-t border-white/[0.05] bg-[#101216] px-4 py-3.5"
              >
                <ReleaseNoteItems items={release.items} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
