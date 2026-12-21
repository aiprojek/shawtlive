import { useState } from 'react';
import { ChevronDown, ChevronUp, Download, FileText, Trash2 } from 'lucide-react';
import type { BroadcastSessionRecord } from '../types/broadcast';
import {
  exportBroadcastSessionsCsv,
  exportBroadcastSessionsTxt,
  stopReasonLabel,
} from '../utils/broadcastHistory';
import { formatBytes, formatDuration, serverTypeLabel, triggerDownload } from '../utils/config';
import { ConfirmBanner, SectionHeading } from './ui/Controls';

export function BroadcastHistoryPanel({
  sessions,
  onDeleteSession,
  onClearAll,
}: {
  sessions: BroadcastSessionRecord[];
  onDeleteSession: (id: string) => void;
  onClearAll: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const handleExportCsv = () => {
    const csv = exportBroadcastSessionsCsv(sessions);
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `shawtlive-riwayat-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  };

  const handleExportTxt = () => {
    const txt = exportBroadcastSessionsTxt(sessions);
    triggerDownload(
      new Blob([txt], { type: 'text/plain;charset=utf-8' }),
      `shawtlive-riwayat-${new Date().toISOString().slice(0, 10)}.txt`,
    );
  };

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Riwayat Log Siaran"
        description="Ringkasan sesi siaran tersimpan lokal di perangkat (waktu, durasi, judul siaran, puncak pendengar, dan reconnect)."
        action={
          sessions.length > 0 ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportCsv}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.08] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={handleExportTxt}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.08] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>TXT</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                aria-label="Hapus semua riwayat siaran"
                className="flex h-[38px] w-[38px] items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.08] text-[#9CA3AF] hover:text-[#F87171]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : undefined
        }
      />

      {confirmClear && (
        <ConfirmBanner
          message={`Hapus seluruh ${sessions.length} riwayat sesi siaran dari perangkat ini?`}
          confirmLabel="Hapus Semua"
          onConfirm={() => {
            setConfirmClear(false);
            onClearAll();
          }}
          onCancel={() => setConfirmClear(false)}
        />
      )}

      {sessions.length === 0 ? (
        <div className="rounded-2xl bg-[#0D0F12] border border-white/[0.08] px-4 py-8 text-center text-xs text-[#6F7682]">
          Belum ada riwayat siaran tersimpan. Setiap sesi yang selesai akan tercatat otomatis di sini.
        </div>
      ) : (
        <div className="space-y-2.5">
          {sessions.map((s) => {
            const expanded = expandedId === s.id;
            return (
              <div
                key={s.id}
                className="rounded-xl bg-[#131518] border border-white/[0.08] overflow-hidden"
              >
                <div className="flex items-start justify-between gap-3 p-3.5">
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-semibold text-[#F3F4F6] truncate">
                      {s.serverName}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8B92A0] font-mono-num">
                      <span>
                        {new Date(s.startedAt).toLocaleString('id-ID', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDuration(s.durationSec)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{serverTypeLabel(s.protocol)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{s.bitrate} kbps</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#9CA3AF]">
                      <span>Pendengar maks: {s.peakListeners !== null ? s.peakListeners : '—'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{s.songChanges.length} judul siaran</span>
                      <span aria-hidden="true">·</span>
                      <span>Reconnect: {s.reconnectCount}x</span>
                      <span aria-hidden="true">·</span>
                      <span>{stopReasonLabel(s.stopReason)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : s.id)}
                      aria-label={expanded ? 'Tutup detail sesi' : 'Lihat detail sesi'}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-white/[0.06] hover:text-white"
                    >
                      {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(s.id)}
                      aria-label="Hapus sesi"
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6F7682] hover:bg-white/[0.06] hover:text-[#F87171]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-white/[0.06] bg-[#0D0F12] px-3.5 py-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#9CA3AF] font-mono-num">
                      <span>Data terkirim: {formatBytes(s.bytesSent)}</span>
                      {s.avgListeners !== null && (
                        <span>Rata-rata pendengar: {s.avgListeners.toFixed(1)}</span>
                      )}
                    </div>
                    {s.songChanges.length === 0 ? (
                      <p className="text-[#6F7682]">Tidak ada perubahan judul siaran pada sesi ini.</p>
                    ) : (
                      <div className="space-y-1 max-h-40 overflow-auto">
                        {s.songChanges.map((c, idx) => (
                          <div key={`${c.at}-${idx}`} className="flex gap-2 leading-relaxed">
                            <span className="font-mono-num text-[#6F7682] shrink-0">
                              {new Date(c.at).toLocaleTimeString('id-ID', {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </span>
                            <span className="text-[#D1D5DB] truncate">{c.title}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
