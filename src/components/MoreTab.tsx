import { useRef, useState } from 'react';
import { Check, Copy, Download, Eye, EyeOff, Lock, RotateCcw, Trash2, Upload } from 'lucide-react';
import { SCREEN_SCALE_OPTIONS } from '../types/broadcast';
import type {
  BroadcastSessionRecord,
  LogEntry,
  MidiAction,
  MidiSettings,
  MiscSettings,
  TlsSettings,
  VuStyle,
} from '../types/broadcast';
import { APP_NAME, APP_VERSION } from '../data/appInfo';
import { triggerDownload } from '../utils/config';
import { CONFIG_CRYPTO_MIN_PASSPHRASE } from '../utils/configCrypto';
import { AboutTab } from './AboutTab';
import { BroadcastHistoryPanel } from './BroadcastHistoryPanel';
import { GuideTab, type GuideNavigateTarget } from './GuideTab';
import { PWAInstallButton } from './PWAControls';
import {
  ConfirmBanner,
  FieldLabel,
  SectionHeading,
  SegmentedControl,
  StudioInput,
  StudioSelect,
  StudioTextarea,
  ToggleSwitch,
} from './ui/Controls';

export type MoreSubTab = 'midi' | 'tls' | 'misc' | 'history' | 'log' | 'guide' | 'about';

const MIDI_ACTIONS: Array<{ action: MidiAction; label: string; kind: 'button' | 'fader' }> = [
  { action: 'toggleBroadcast', label: 'Mulai / Hentikan Siaran', kind: 'button' },
  { action: 'startBroadcast', label: 'Mulai Siaran (terpisah)', kind: 'button' },
  { action: 'stopBroadcast', label: 'Hentikan Siaran (terpisah)', kind: 'button' },
  { action: 'toggleRecord', label: 'Mulai / Hentikan Rekam', kind: 'button' },
  { action: 'startRecord', label: 'Mulai Rekam (terpisah)', kind: 'button' },
  { action: 'stopRecord', label: 'Hentikan Rekam (terpisah)', kind: 'button' },
  { action: 'splitRecord', label: 'Pisah File Rekaman', kind: 'button' },
  { action: 'toggleMute', label: 'Bisu / Aktifkan Siaran', kind: 'button' },
  { action: 'masterGain', label: 'Fader Gain Siaran (CC)', kind: 'fader' },
  { action: 'crossfader', label: 'Crossfader Utama / Sekunder (CC)', kind: 'fader' },
  { action: 'primaryGain', label: 'Gain Input Utama (CC)', kind: 'fader' },
  { action: 'secondaryGain', label: 'Gain Input Sekunder (CC)', kind: 'fader' },
];

export function MoreTab({
  subTab,
  onSubTabChange,
  midi,
  midiSupported,
  midiInputs,
  learningAction,
  tls,
  misc,
  logs,
  onChangeMidi,
  onStartMidiLearn,
  onClearMidiBinding,
  onRefreshMidi,
  onChangeTls,
  onChangeMisc,
  onExportButtRc,
  onExportJson,
  onImportConfig,
  onResetConfig,
  onClearLogs,
  onNotify,
  configSummary,
  radioName,
  updateBlocked = false,
  pendingEncryptedImport = null,
  encryptedImportError = null,
  encryptedImportBusy = false,
  onUnlockEncryptedImport,
  onCancelEncryptedImport,
  broadcastSessions = [],
  onDeleteBroadcastSession,
  onClearBroadcastSessions,
  onNavigate,
}: {
  subTab: MoreSubTab;
  onSubTabChange: (t: MoreSubTab) => void;
  midi: MidiSettings;
  midiSupported: boolean;
  midiInputs: Array<{ id: string; name: string }>;
  learningAction: MidiAction | null;
  tls: TlsSettings;
  misc: MiscSettings;
  logs: LogEntry[];
  onChangeMidi: (patch: Partial<MidiSettings>) => void;
  onStartMidiLearn: (action: MidiAction | null) => void;
  onClearMidiBinding: (action: MidiAction) => void;
  onRefreshMidi: () => void;
  onChangeTls: (patch: Partial<TlsSettings>) => void;
  onChangeMisc: (patch: Partial<MiscSettings>) => void;
  onExportButtRc: (includeSecrets: boolean, passphrase?: string) => void;
  onExportJson: (includeSecrets: boolean, passphrase?: string) => void;
  onImportConfig: (file: File) => void;
  onResetConfig: () => void;
  onClearLogs: () => void;
  onNotify?: (msg: string) => void;
  configSummary?: string;
  radioName?: string;
  updateBlocked?: boolean;
  pendingEncryptedImport?: { filename: string } | null;
  encryptedImportError?: string | null;
  encryptedImportBusy?: boolean;
  onUnlockEncryptedImport?: (passphrase: string) => void;
  onCancelEncryptedImport?: () => void;
  broadcastSessions?: BroadcastSessionRecord[];
  onDeleteBroadcastSession?: (id: string) => void;
  onClearBroadcastSessions?: () => void;
  onNavigate?: (tab: GuideNavigateTarget['tab'], sub?: string) => void;
}) {
  const importRef = useRef<HTMLInputElement | null>(null);
  const caRef = useRef<HTMLInputElement | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [encryptBackup, setEncryptBackup] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showExportPass, setShowExportPass] = useState(false);
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const passphraseTooShort =
    includeSecrets && encryptBackup && exportPassphrase.length < CONFIG_CRYPTO_MIN_PASSPHRASE;
  const passphraseMismatch =
    includeSecrets && encryptBackup && exportPassphrase !== confirmPassphrase;
  const exportBlocked = passphraseTooShort || passphraseMismatch;
  const activeExportPass = includeSecrets && encryptBackup ? exportPassphrase : undefined;

  const handleCopyLogs = async () => {
    const text = logs
      .map((l) => `[${new Date(l.ts).toLocaleTimeString('id-ID')}] [${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLog(true);
      setTimeout(() => setCopiedLog(false), 1800);
    } catch {
      onNotify?.('Gagal menyalin log otomatis. Gunakan tombol unduh log.');
    }
  };

  const handleDownloadLogs = () => {
    const text = logs
      .map((l) => `[${new Date(l.ts).toISOString()}] [${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
    triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), 'shawtlive-log.txt');
  };

  return (
    <div className="space-y-6">
      <SegmentedControl
        fullWidth
        value={subTab}
        onChange={onSubTabChange}
        options={[
          { value: 'misc', label: 'Umum' },
          { value: 'history', label: 'Riwayat' },
          { value: 'midi', label: 'MIDI' },
          { value: 'tls', label: 'TLS' },
          { value: 'log', label: 'Log' },
          { value: 'guide', label: 'Panduan' },
          { value: 'about', label: 'Tentang' },
        ]}
      />

      {subTab === 'misc' && (
        <div className="space-y-6">
          <div className="space-y-4">
            <SectionHeading
              title="Tampilan & Meteran"
              description="Termasuk pengaturan skala layar (screen scaling) dan gaya VU Meter."
            />

            <div className="space-y-2">
              <FieldLabel label="Skala tampilan layar" value={`${Math.round(misc.screenScale * 100)}%`} />
              <SegmentedControl
                fullWidth
                value={String(misc.screenScale)}
                onChange={(v) => onChangeMisc({ screenScale: Number(v) })}
                options={SCREEN_SCALE_OPTIONS.map((s) => ({
                  value: String(s),
                  label: `${Math.round(s * 100)}%`,
                }))}
              />
            </div>

            <div className="space-y-2">
              <FieldLabel label="Gaya VU Meter" />
              <SegmentedControl
                value={misc.vuStyle}
                onChange={(v) => onChangeMisc({ vuStyle: v as VuStyle })}
                options={[
                  { value: 'led', label: 'LED Segmen' },
                  { value: 'gradient', label: 'Gradien Halus' },
                ]}
              />
            </div>

            <div className="space-y-1">
              <ToggleSwitch
                checked={misc.vuPeakHold}
                onChange={(v) => onChangeMisc({ vuPeakHold: v })}
                label="Tampilkan Peak Hold pada VU Meter"
              />
              <ToggleSwitch
                checked={misc.showVuMeter}
                onChange={(v) => onChangeMisc({ showVuMeter: v })}
                label="Tampilkan VU Meter di konsol"
              />
              <ToggleSwitch
                checked={misc.wakeLockEnabled}
                onChange={(v) => onChangeMisc({ wakeLockEnabled: v })}
                label="Jaga layar tetap menyala saat siaran / rekam"
                description="Mencegah ponsel masuk mode tidur di tengah siaran langsung."
              />
              <ToggleSwitch
                checked={misc.confirmBeforeStop}
                onChange={(v) => onChangeMisc({ confirmBeforeStop: v })}
                label="Konfirmasi sebelum menghentikan siaran"
              />
            </div>
          </div>

          <div className="border-t border-white/[0.07] pt-5 space-y-4">
            <SectionHeading
              title="Cadangan & File Konfigurasi Lengkap"
              description="Mencakup seluruh pengaturan aplikasi: semua server (termasuk WHIP & TURN), info stream, Worker pribadi Jalur 2, judul & stream, audio & encoding, DSP, rekaman, MIDI, TLS, dan tampilan."
            />

            {configSummary && (
              <p className="font-mono-num text-xs text-[#A1A7B3]">
                Isi saat ini: <span className="text-[#E5E7EB]">{configSummary}</span>
              </p>
            )}

            <ToggleSwitch
              checked={includeSecrets}
              onChange={(v) => {
                setIncludeSecrets(v);
                if (!v) {
                  setEncryptBackup(false);
                  setExportPassphrase('');
                  setConfirmPassphrase('');
                  setShowExportPass(false);
                }
              }}
              accent="amber"
              label="Sertakan kata sandi & token saat ekspor"
              description={
                includeSecrets
                  ? 'Peringatan: file akan berisi kata sandi server, token WHIP, kredensial TURN, dan kata sandi Worker Jalur 2. Simpan secara pribadi atau kunci dengan frasa sandi.'
                  : 'Default nonaktif agar aman dibagikan. Alamat URL Worker Jalur 2 tetap tersimpan; aktifkan jika ingin ikut memindahkan kata sandi & token.'
              }
            />

            {includeSecrets && (
              <div className="rounded-xl border border-white/[0.08] bg-[#101215] p-3.5 space-y-3">
                <ToggleSwitch
                  checked={encryptBackup}
                  onChange={(v) => {
                    setEncryptBackup(v);
                    if (!v) {
                      setExportPassphrase('');
                      setConfirmPassphrase('');
                      setShowExportPass(false);
                    }
                  }}
                  accent="amber"
                  label="Kunci backup dengan frasa sandi (AES-256)"
                  description="Menghasilkan file .shawtlive.enc terenkripsi (PBKDF2 + AES-256-GCM). Catat frasa sandi Anda — file tidak dapat dibuka jika lupa."
                />
                {encryptBackup && (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <FieldLabel
                        htmlFor="export-passphrase"
                        label="Frasa sandi enkripsi"
                        value={`Min. ${CONFIG_CRYPTO_MIN_PASSPHRASE} karakter`}
                      />
                      <div className="relative">
                        <StudioInput
                          id="export-passphrase"
                          type={showExportPass ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={exportPassphrase}
                          onChange={(e) => setExportPassphrase(e.target.value)}
                          placeholder="Masukkan frasa sandi yang kuat"
                          className="pr-11"
                        />
                        <button
                          type="button"
                          onClick={() => setShowExportPass((v) => !v)}
                          aria-label={showExportPass ? 'Sembunyikan frasa sandi' : 'Tampilkan frasa sandi'}
                          className="absolute right-1 top-1 flex h-[36px] w-[36px] items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white"
                        >
                          {showExportPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {passphraseTooShort && exportPassphrase.length > 0 && (
                        <p className="text-[11px] text-[#FCD34D]">
                          Tambahkan minimal {CONFIG_CRYPTO_MIN_PASSPHRASE - exportPassphrase.length} karakter lagi.
                        </p>
                      )}
                    </div>
                    <div className="space-y-1">
                      <FieldLabel htmlFor="export-passphrase-confirm" label="Konfirmasi frasa sandi" />
                      <StudioInput
                        id="export-passphrase-confirm"
                        type={showExportPass ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassphrase}
                        onChange={(e) => setConfirmPassphrase(e.target.value)}
                        placeholder="Ulangi frasa sandi"
                      />
                      {passphraseMismatch && confirmPassphrase.length > 0 && (
                        <p className="text-[11px] text-[#FCA5A5]">
                          Konfirmasi frasa sandi belum cocok.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={exportBlocked}
                onClick={() => onExportJson(includeSecrets, activeExportPass)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#22262E] border border-white/[0.09] px-4 text-xs font-semibold text-[#F3F4F6] hover:bg-[#2B303A] disabled:opacity-45 whitespace-nowrap"
              >
                {activeExportPass ? <Lock className="h-4 w-4" /> : <Download className="h-4 w-4" />}
                <span>{activeExportPass ? 'Ekspor JSON Terenkripsi' : 'Ekspor JSON (Penuh)'}</span>
              </button>
              <button
                type="button"
                disabled={exportBlocked}
                onClick={() => onExportButtRc(includeSecrets, activeExportPass)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-4 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] disabled:opacity-45 whitespace-nowrap"
              >
                {activeExportPass ? <Lock className="h-4 w-4" /> : <Download className="h-4 w-4" />}
                <span>{activeExportPass ? 'Ekspor .buttrc Terenkripsi' : 'Ekspor .buttrc (BUTT)'}</span>
              </button>
              <input
                ref={importRef}
                type="file"
                accept=".buttrc,.ini,.txt,.json,.enc,.shawtlive.enc"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setUnlockPassphrase('');
                    onImportConfig(f);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-4 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] whitespace-nowrap"
              >
                <Upload className="h-4 w-4" />
                <span>Impor Config</span>
              </button>
            </div>

            {pendingEncryptedImport && onUnlockEncryptedImport && onCancelEncryptedImport && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!encryptedImportBusy && unlockPassphrase) {
                    onUnlockEncryptedImport(unlockPassphrase);
                  }
                }}
                className="rounded-xl border border-[#F59E0B]/35 bg-[#1F1A10] p-3.5 space-y-2.5"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-[#FCD34D]">
                  <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Buka cadangan terenkripsi: {pendingEncryptedImport.filename}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StudioInput
                    type="password"
                    autoFocus
                    autoComplete="current-password"
                    disabled={encryptedImportBusy}
                    value={unlockPassphrase}
                    onChange={(e) => setUnlockPassphrase(e.target.value)}
                    placeholder="Masukkan frasa sandi file"
                    aria-label="Frasa sandi untuk membuka cadangan"
                    className="!min-h-[40px] flex-1 min-w-[180px]"
                  />
                  <button
                    type="submit"
                    disabled={encryptedImportBusy || !unlockPassphrase}
                    className="min-h-[40px] rounded-xl bg-[#F59E0B] px-4 text-xs font-semibold text-[#0B0C0E] hover:bg-[#d97706] disabled:opacity-45 whitespace-nowrap"
                  >
                    {encryptedImportBusy ? 'Membuka...' : 'Buka & Impor'}
                  </button>
                  <button
                    type="button"
                    disabled={encryptedImportBusy}
                    onClick={() => {
                      setUnlockPassphrase('');
                      onCancelEncryptedImport();
                    }}
                    className="min-h-[40px] rounded-xl px-3 text-xs text-[#9CA3AF] hover:text-white whitespace-nowrap"
                  >
                    Batal
                  </button>
                </div>
                {encryptedImportError && (
                  <p role="alert" className="text-xs text-[#FCA5A5]">
                    {encryptedImportError}
                  </p>
                )}
              </form>
            )}

            <p className="text-[11px] text-[#8B92A0] leading-relaxed">
              Format <strong className="text-[#D1D5DB] font-medium">JSON</strong> dan <strong className="text-[#D1D5DB] font-medium">.buttrc</strong> sama-sama menyimpan seluruh pengaturan ShawtLive. File <span className="font-mono">.shawtlive.enc</span> dapat dibuka kembali langsung lewat tombol Impor Config.
            </p>

            <div className="pt-2">
              {confirmReset ? (
                <ConfirmBanner
                  message="Atur ulang seluruh profil server, DSP, dan preferensi ke bawaan?"
                  confirmLabel="Reset Semua"
                  onConfirm={() => {
                    setConfirmReset(false);
                    onResetConfig();
                  }}
                  onCancel={() => setConfirmReset(false)}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-[#F87171] hover:text-[#FCA5A5]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset pengaturan ke awal</span>
                </button>
              )}
            </div>
          </div>

          <div className="border-t border-white/[0.07] pt-5">
            <PWAInstallButton variant="card" updateBlocked={updateBlocked} />
          </div>

          <div className="border-t border-white/[0.07] pt-4 text-xs text-[#8B92A0] space-y-1">
            <p className="font-medium text-[#D1D5DB]">Pintasan keyboard</p>
            <p>Alt + Shift + B (Mulai/Hentikan Siaran) · Alt + Shift + R (Rekam) · Alt + Shift + M (Bisu Siaran) · Tahan Spasi (Push-to-Talk saat aktif)</p>
          </div>

          <div className="border-t border-white/[0.07] pt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              onClick={() => onSubTabChange('guide')}
              className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-[#E5E7EB] hover:text-white transition-colors"
            >
              <span>Panduan penggunaan &amp; alur setup →</span>
            </button>
            <button
              type="button"
              onClick={() => onSubTabChange('about')}
              className="inline-flex min-h-[40px] items-center gap-1.5 text-xs text-[#9CA3AF] hover:text-[#F3F4F6] transition-colors"
            >
              <span className="font-medium text-[#D1D5DB]">{APP_NAME}</span>
              <span className="font-mono-num">v{APP_VERSION}</span>
              <span aria-hidden="true" className="text-[#6F7682]">·</span>
              <span>Tentang aplikasi, catatan rilis &amp; lisensi →</span>
            </button>
          </div>
        </div>
      )}

      {subTab === 'midi' && (
        <div className="space-y-5">
          <SectionHeading
            title="Kontroler MIDI"
            description="Mendukung pesan CC dan NOTE_ON serta perintah Mulai/Hentikan siaran dan rekaman terpisah."
          />

          {!midiSupported ? (
            <p className="rounded-xl bg-[#1A1D22] border border-white/[0.08] p-4 text-xs text-[#D1D5DB] leading-relaxed">
              Browser ini belum mendukung Web MIDI API. Gunakan Chrome, Edge, atau Opera di desktop/Android untuk menghubungkan kontroler MIDI USB.
            </p>
          ) : (
            <>
              <ToggleSwitch
                checked={midi.enabled}
                onChange={(v) => {
                  if (!v) onStartMidiLearn(null);
                  onChangeMidi({ enabled: v });
                }}
                label="Aktifkan input MIDI"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <FieldLabel htmlFor="midi-dev" label="Perangkat MIDI" />
                  <StudioSelect
                    id="midi-dev"
                    disabled={!midi.enabled}
                    value={midi.deviceId}
                    onChange={(e) => onChangeMidi({ deviceId: e.target.value })}
                  >
                    <option value="">Semua perangkat terhubung</option>
                    {midiInputs.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </StudioSelect>
                </div>
                <div>
                  <FieldLabel htmlFor="midi-ch" label="Kanal MIDI" />
                  <StudioSelect
                    id="midi-ch"
                    disabled={!midi.enabled}
                    value={midi.channel}
                    onChange={(e) => onChangeMidi({ channel: Number(e.target.value) })}
                  >
                    <option value={0}>Semua kanal (1–16)</option>
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                      <option key={ch} value={ch}>Kanal {ch}</option>
                    ))}
                  </StudioSelect>
                </div>
              </div>

              <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#131518] overflow-hidden">
                {MIDI_ACTIONS.map(({ action, label }) => {
                  const binding = midi.bindings[action];
                  const isLearning = learningAction === action;
                  return (
                    <div key={action} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="text-sm text-[#F3F4F6] truncate">{label}</div>
                        <div className="font-mono-num text-xs text-[#9CA3AF]">
                          {isLearning
                            ? 'Tekan tombol atau geser fader MIDI...'
                            : binding
                              ? `${binding.kind === 'note' ? 'NOTE_ON' : 'CC'} ${binding.number} · Ch ${binding.channel || 'Any'}`
                              : 'Belum dipetakan'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {action === 'toggleMute' && binding && !isLearning && (
                          <button
                            type="button"
                            disabled={!midi.enabled}
                            onClick={() => {
                              const nextMode = binding.mode === 'hold' ? 'toggle' : 'hold';
                              onChangeMidi({
                                bindings: {
                                  ...midi.bindings,
                                  [action]: { ...binding, mode: nextMode },
                                },
                              });
                            }}
                            title="Pilih mode tekan-sekali (Toggle) atau tahan-untuk-bisu (Tahan)"
                            className="min-h-[38px] rounded-xl px-2.5 text-xs font-medium border border-white/[0.08] bg-[#1A1D22] text-[#D1D5DB] hover:bg-[#23272F] whitespace-nowrap disabled:opacity-40"
                          >
                            {binding.mode === 'hold' ? 'Tahan' : 'Toggle'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!midi.enabled}
                          onClick={() => onStartMidiLearn(isLearning ? null : action)}
                          className={`min-h-[38px] rounded-xl px-3 text-xs font-medium border whitespace-nowrap disabled:opacity-40 ${
                            isLearning
                              ? 'bg-[#E5483F] border-[#E5483F] text-white'
                              : 'bg-[#1A1D22] border-white/[0.09] text-[#E5E7EB] hover:bg-[#23272F]'
                          }`}
                        >
                          {isLearning ? 'Batal' : 'Learn'}
                        </button>
                        {binding && (
                          <button
                            type="button"
                            onClick={() => onClearMidiBinding(action)}
                            aria-label={`Hapus pemetaan ${label}`}
                            className="flex h-[38px] w-[38px] items-center justify-center rounded-xl text-[#9CA3AF] hover:text-[#F87171] hover:bg-white/[0.06]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {subTab === 'tls' && (
        <div className="space-y-5">
          <SectionHeading
            title="Sertifikat SSL/TLS"
            description="Hanya berlaku untuk Relay Bawaan server Node.js. Jalur Cloudflare Worker dan Cloudflare Pages selalu menerapkan verifikasi TLS standar dan tidak mendukung CA kustom atau sertifikat self-signed."
          />

          <ToggleSwitch
            checked={tls.ignoreCertErrors}
            onChange={(v) => onChangeTls({ ignoreCertErrors: v })}
            label="Abaikan error sertifikat (self-signed)"
            description="Aktifkan hanya untuk server pribadi dengan sertifikat yang ditandatangani sendiri."
          />

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="tls-ca" label="Sertifikat CA kustom (format PEM, opsional)" />
              <input
                ref={caRef}
                type="file"
                accept=".pem,.crt,.cer"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    if (f.size > 64 * 1024) {
                      onNotify?.('Ukuran file sertifikat CA terlalu besar (maks. 64 KB).');
                      e.target.value = '';
                      return;
                    }
                    try {
                      const txt = await f.text();
                      if (txt.length > 32_768) {
                        onNotify?.('Sertifikat CA melebihi batas 32 KB dan dipotong.');
                      }
                      onChangeTls({ customCaPem: txt.slice(0, 32_768) });
                    } catch {
                      onNotify?.('Gagal membaca file sertifikat CA.');
                    }
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => caRef.current?.click()}
                className="text-xs font-medium text-[#E5483F] hover:text-[#f0645c]"
              >
                Muat file .pem
              </button>
            </div>
            <StudioTextarea
              id="tls-ca"
              rows={6}
              maxLength={32768}
              value={tls.customCaPem}
              onChange={(e) => onChangeTls({ customCaPem: e.target.value })}
              placeholder="-----BEGIN CERTIFICATE-----"
              className="font-mono text-xs"
            />
          </div>
        </div>
      )}

      {subTab === 'history' && (
        <BroadcastHistoryPanel
          sessions={broadcastSessions}
          onDeleteSession={(id) => onDeleteBroadcastSession?.(id)}
          onClearAll={() => onClearBroadcastSessions?.()}
        />
      )}

      {subTab === 'log' && (
        <div className="space-y-4">
          <SectionHeading
            title="Riwayat Aktivitas Siaran"
            description="Catatan koneksi, pembaruan judul siaran, dan rekaman pada sesi ini (password tidak pernah dicatat)."
            action={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyLogs}
                  className="flex min-h-[38px] items-center gap-1 rounded-xl bg-[#1A1D22] border border-white/[0.08] px-3 text-xs text-[#E5E7EB] hover:bg-[#23272F]"
                >
                  {copiedLog ? <Check className="h-3.5 w-3.5 text-[#4ADE80]" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>Salin</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadLogs}
                  aria-label="Unduh log"
                  className="flex h-[38px] w-[38px] items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.08] text-[#E5E7EB] hover:bg-[#23272F]"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onClearLogs}
                  aria-label="Bersihkan log"
                  className="flex h-[38px] w-[38px] items-center justify-center rounded-xl bg-[#1A1D22] border border-white/[0.08] text-[#9CA3AF] hover:text-[#F87171]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            }
          />

          <div className="max-h-96 overflow-auto rounded-2xl bg-[#0D0F12] border border-white/[0.08] p-3.5 font-mono text-xs space-y-1.5">
            {logs.length === 0 ? (
              <p className="text-[#6F7682] py-6 text-center">Belum ada catatan aktivitas.</p>
            ) : (
              logs.map((entry) => {
                const color =
                  entry.level === 'error'
                    ? 'text-[#FCA5A5]'
                    : entry.level === 'warn'
                      ? 'text-[#FCD34D]'
                      : entry.level === 'success'
                        ? 'text-[#4ADE80]'
                        : 'text-[#D1D5DB]';
                return (
                  <div key={entry.id} className="flex gap-2.5 leading-relaxed">
                    <span className="text-[#6F7682] shrink-0 tabular-nums">
                      {new Date(entry.ts).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    <span className={color}>{entry.message}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {subTab === 'guide' && <GuideTab onNavigate={onNavigate} />}

      {subTab === 'about' && (
        <AboutTab
          radioName={radioName}
          shareRadioName={misc.shareRadioNameInTelemetry}
          onToggleShareRadioName={(v) => onChangeMisc({ shareRadioNameInTelemetry: v })}
          onNotify={onNotify}
          updateBlocked={updateBlocked}
        />
      )}
    </div>
  );
}
