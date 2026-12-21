import type { BroadcastSessionRecord } from '../types/broadcast';
import { formatBytes, formatDuration, serverTypeLabel } from './config';

/**
 * Format hitung mundur ringkas MM:SS atau HH:MM:SS.
 */
export function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSec) ? totalSec : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

/**
 * Escaping CSV sesuai RFC 4180 sekaligus aman terhadap formula injection di Excel/Sheets.
 */
export function csvCell(value: unknown): string {
  let str = String(value ?? '').replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function stopReasonLabel(reason: BroadcastSessionRecord['stopReason']): string {
  switch (reason) {
    case 'timer':
      return 'Timer selesai';
    case 'network':
      return 'Gangguan jaringan';
    case 'error':
      return 'Terputus / error';
    case 'silence':
      return 'Otomatis (senyap)';
    default:
      return 'Dihentikan manual';
  }
}

export function exportBroadcastSessionsCsv(sessions: BroadcastSessionRecord[]): string {
  const header = [
    'ID',
    'Waktu Mulai (ISO)',
    'Waktu Selesai (ISO)',
    'Durasi (detik)',
    'Durasi',
    'Server',
    'Protokol',
    'Bitrate (kbps)',
    'Data Terkirim (byte)',
    'Puncak Pendengar',
    'Rata-rata Pendengar',
    'Jumlah Ganti Judul',
    'Jumlah Reconnect',
    'Alasan Berhenti',
    'Daftar Judul Siaran',
  ];

  const rows = sessions.map((s) => [
    s.id,
    new Date(s.startedAt).toISOString(),
    new Date(s.endedAt).toISOString(),
    Math.round(s.durationSec),
    formatDuration(s.durationSec),
    s.serverName,
    serverTypeLabel(s.protocol),
    s.bitrate,
    s.bytesSent,
    s.peakListeners ?? '',
    s.avgListeners !== null ? s.avgListeners.toFixed(1) : '',
    s.songChanges.length,
    s.reconnectCount,
    stopReasonLabel(s.stopReason),
    s.songChanges.map((c) => c.title).join(' | '),
  ]);

  // UTF-8 BOM agar Excel langsung membaca karakter Indonesia dengan benar.
  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}

export function exportBroadcastSessionsTxt(sessions: BroadcastSessionRecord[]): string {
  if (sessions.length === 0) {
    return 'Riwayat Log Siaran ShawtLive\n\nBelum ada sesi siaran tersimpan.\n';
  }

  const lines: string[] = ['RIWAYAT LOG SIARAN SHAWTLIVE', `Diekspor: ${new Date().toLocaleString('id-ID')}`, ''];

  sessions.forEach((s, idx) => {
    lines.push(`=== Sesi #${idx + 1}: ${s.serverName} (${serverTypeLabel(s.protocol)}) ===`);
    lines.push(`Mulai          : ${new Date(s.startedAt).toLocaleString('id-ID')}`);
    lines.push(`Selesai        : ${new Date(s.endedAt).toLocaleString('id-ID')}`);
    lines.push(`Durasi         : ${formatDuration(s.durationSec)}`);
    lines.push(`Bitrate        : ${s.bitrate} kbps`);
    lines.push(`Data Terkirim  : ${formatBytes(s.bytesSent)}`);
    lines.push(`Puncak Pendengar: ${s.peakListeners !== null ? s.peakListeners : '—'}`);
    lines.push(`Rata-rata      : ${s.avgListeners !== null ? s.avgListeners.toFixed(1) : '—'}`);
    lines.push(`Reconnect      : ${s.reconnectCount}x`);
    lines.push(`Status Berhenti: ${stopReasonLabel(s.stopReason)}`);
    if (s.songChanges.length > 0) {
      lines.push('Judul Siaran:');
      for (const c of s.songChanges) {
        lines.push(`  - [${new Date(c.at).toLocaleTimeString('id-ID')}] ${c.title}`);
      }
    } else {
      lines.push('Judul Siaran   : (tidak ada)');
    }
    lines.push('');
  });

  return lines.join('\n');
}
