import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
} from 'lucide-react';
import workerJsRaw from '../../cloudflare-worker/worker.js?raw';
import { WORKER_COMPAT_VERSION } from '../data/appInfo';
import { DEFAULT_PATH1_POLICY } from '../types/broadcast';
import type { RelayPathChoice, RelayServerConfig, RelaySettings } from '../types/broadcast';
import { triggerDownload } from '../utils/config';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import {
  FieldLabel,
  SectionHeading,
  StudioInput,
  ToggleSwitch,
} from './ui/Controls';

interface DevWorkerProbeItem {
  index: number;
  configuredLabel?: string;
  ok: boolean;
  label?: string;
  workerVersion?: string;
  active?: number;
  max?: number;
  requiresAuth?: boolean;
  warning?: string;
  latencyMs?: number;
  error?: string;
}

interface ProbeResult {
  ok: boolean;
  mode?: 'worker' | 'builtin';
  label?: string;
  workerVersion?: string;
  active?: number;
  max?: number;
  latencyMs?: number;
  requiresAuth?: boolean;
  warning?: string;
  policy?: { locked?: boolean; allowedBitrates?: number[] };
  error?: string;
  workers?: DevWorkerProbeItem[];
  checkedAt: number;
}

function isWorkerVersionOutdated(version?: string): boolean {
  if (!version) return true;
  const parse = (v: string) =>
    v
      .trim()
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const actual = parse(version);
  const target = parse(WORKER_COMPAT_VERSION);
  const len = Math.max(actual.length, target.length);
  for (let i = 0; i < len; i += 1) {
    const a = actual[i] ?? 0;
    const b = target[i] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}

/**
 * Menyesuaikan salinan worker.js untuk pemakaian pribadi (Jalur 2) agar
 * pengguna cukup salin-tempel di Cloudflare Dashboard tanpa mengatur variabel.
 */
function buildPersonalWorkerCode(source: string): string {
  return source
    .replace('const DEFAULT_LOCKED_PROFILE = true;', 'const DEFAULT_LOCKED_PROFILE = false;')
    .replace('const DEFAULT_MAX_CONNECTIONS = 20;', 'const DEFAULT_MAX_CONNECTIONS = 3;')
    .replace("const DEFAULT_WORKER_LABEL = 'Jalur Utama';", "const DEFAULT_WORKER_LABEL = 'Jalur Pribadi Saya';");
}

function generateRandomToken(byteLength = 18): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function RelayTab({
  relay,
  serverConfig,
  activeSlotInfo,
  onChange,
  onRefreshConfig,
  onNotify,
  onPath1SlotDetected,
}: {
  relay: RelaySettings;
  serverConfig: RelayServerConfig;
  activeSlotInfo: { active: number; max: number } | null;
  onChange: (patch: Partial<RelaySettings>) => void;
  onRefreshConfig: () => void;
  onNotify?: (msg: string) => void;
  onPath1SlotDetected?: (slot: { active: number; max: number }) => void;
}) {
  const [showToken, setShowToken] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedVarName, setCopiedVarName] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  const [probing, setProbing] = useState<'path1' | 'path2' | null>(null);
  const [probe1, setProbe1] = useState<ProbeResult | null>(null);
  const [probe2, setProbe2] = useState<ProbeResult | null>(null);

  const personalWorkerCode = useMemo(() => buildPersonalWorkerCode(workerJsRaw), []);

  const probePath2Direct = async (): Promise<ProbeResult | null> => {
    let raw = relay.path2Url.trim();
    if (!raw) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return { ok: false, error: 'Format URL Worker Jalur 2 tidak valid.', checkedAt: Date.now() };
    }
    if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'URL Worker harus diawali https:// atau http://.', checkedAt: Date.now() };
    }
    const base = `${parsed.origin}${parsed.pathname.replace(/\/ws\/?$/i, '').replace(/\/+$/, '')}`;
    const t0 = Date.now();
    try {
      const directRes = await fetchWithTimeout(`${base}/health`, {}, 5000);
      if (!directRes.ok) {
        return {
          ok: false,
          error: `Worker merespons HTTP ${directRes.status}.`,
          checkedAt: Date.now(),
        };
      }
      const ct = (directRes.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) {
        return {
          ok: false,
          error: 'Endpoint Worker tidak mengembalikan respons JSON yang valid.',
          checkedAt: Date.now(),
        };
      }
      const d = (await directRes.json()) as {
        ok?: boolean;
        label?: string;
        workerVersion?: string;
        active?: number;
        max?: number;
        requiresAuth?: boolean;
        warning?: string;
        policy?: { locked?: boolean; allowedBitrates?: number[] };
      };
      if (!d || typeof d !== 'object' || d.ok !== true) {
        return {
          ok: false,
          error: 'Respons Worker tidak sesuai format ShawtLive.',
          checkedAt: Date.now(),
        };
      }
      return {
        ok: true,
        mode: 'worker',
        label: d.label,
        workerVersion: typeof d.workerVersion === 'string' && d.workerVersion.trim() ? d.workerVersion.trim() : undefined,
        active: d.active,
        max: d.max,
        requiresAuth: d.requiresAuth,
        warning: typeof d.warning === 'string' ? d.warning : undefined,
        policy: d.policy,
        latencyMs: Date.now() - t0,
        checkedAt: Date.now(),
      };
    } catch {
      return {
        ok: false,
        error: 'Gagal menghubungi Worker secara langsung. Pastikan URL benar dan CORS/origin diizinkan.',
        checkedAt: Date.now(),
      };
    }
  };

  const runProbe = async (which: RelayPathChoice) => {
    if (!navigator.onLine) {
      const err: ProbeResult = {
        ok: false,
        error: 'Perangkat sedang offline. Uji jalur memerlukan koneksi internet.',
        checkedAt: Date.now(),
      };
      if (which === 'path1') setProbe1(err);
      else setProbe2(err);
      return;
    }
    setProbing(which);
    try {
      const res = await fetchWithTimeout(
        '/api/relay/probe',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            which === 'path1' ? { target: 'dev' } : { target: 'custom', url: relay.path2Url },
          ),
        },
        10_000,
      );
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) {
        if (which === 'path2') {
          const direct = await probePath2Direct();
          if (direct) setProbe2(direct);
          return;
        }
        setProbe1({
          ok: false,
          error: 'Endpoint uji Jalur 1 tidak tersedia di hosting statis ini.',
          checkedAt: Date.now(),
        });
        return;
      }
      const data = (await res.json()) as Omit<ProbeResult, 'checkedAt'>;
      const result: ProbeResult = { ...data, checkedAt: Date.now() };
      if (which === 'path1') {
        setProbe1(result);
        if (result.ok && result.max) {
          onPath1SlotDetected?.({ active: result.active ?? 0, max: result.max });
        }
        onRefreshConfig();
      } else if (!result.ok && res.status === 404) {
        const direct = await probePath2Direct();
        setProbe2(direct ?? result);
      } else {
        setProbe2(result);
      }
    } catch {
      if (which === 'path2') {
        const direct = await probePath2Direct();
        if (direct) {
          setProbe2(direct);
          return;
        }
      }
      const err: ProbeResult = { ok: false, error: 'Gagal menghubungi server uji.', checkedAt: Date.now() };
      if (which === 'path1') setProbe1(err);
      else setProbe2(err);
    } finally {
      setProbing(null);
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(personalWorkerCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setShowCode(true);
      onNotify?.('Gagal menyalin otomatis. Gunakan tombol Unduh File atau salin manual dari kotak kode di bawah.');
    }
  };

  const handleDownloadCode = () => {
    triggerDownload(
      new Blob([personalWorkerCode], { type: 'text/javascript;charset=utf-8' }),
      'worker.js',
    );
  };

  const handleCopyVarName = async () => {
    try {
      await navigator.clipboard.writeText('RELAY_TOKEN');
      setCopiedVarName(true);
      setTimeout(() => setCopiedVarName(false), 1800);
    } catch {
      onNotify?.('Gagal menyalin otomatis. Ketik manual nama variabel: RELAY_TOKEN');
    }
  };

  const handleGenerateToken = async () => {
    const token = generateRandomToken();
    onChange({ path2Token: token });
    setShowToken(true);
    try {
      await navigator.clipboard.writeText(token);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2200);
    } catch {
      onNotify?.('Kata sandi acak sudah diisi di kolom. Salin manual dari kolom kata sandi jalur.');
    }
  };

  const handleCopyOrigin = async () => {
    const origin = window.location.origin;
    try {
      await navigator.clipboard.writeText(origin);
      setCopiedOrigin(true);
      setTimeout(() => setCopiedOrigin(false), 1800);
    } catch {
      onNotify?.(`Gagal menyalin otomatis. Salin manual: ${origin}`);
    }
  };

  const path1Policy = serverConfig.path1Policy ?? DEFAULT_PATH1_POLICY;
  const isPath1Locked =
    probe1?.ok && probe1.policy?.locked !== undefined
      ? Boolean(probe1.policy.locked)
      : path1Policy.locked;
  const path1Bitrates =
    probe1?.ok && probe1.policy?.allowedBitrates?.length
      ? probe1.policy.allowedBitrates
      : path1Policy.allowedBitrates;
  const minBr = path1Bitrates[0] ?? 32;
  const maxBr = path1Bitrates[path1Bitrates.length - 1] ?? 64;

  const devWorkers = serverConfig.devWorkers ?? [];
  const devWorkerCount = devWorkers.length > 0 ? devWorkers.length : serverConfig.devWorkerConfigured ? 1 : 0;
  const isPath1Unavailable = !serverConfig.devWorkerConfigured && serverConfig.builtinRelayAvailable === false;

  const path1Slots = isPath1Unavailable
    ? 'Belum aktif di hosting ini'
    : probe1?.ok && probe1.max
      ? `${probe1.active ?? 0}/${probe1.max} slot`
      : activeSlotInfo
        ? `${activeSlotInfo.active}/${activeSlotInfo.max} slot`
        : serverConfig.devWorkerConfigured
          ? 'Belum diuji'
          : serverConfig.builtInRelay.max > 0
            ? `${serverConfig.builtInRelay.active}/${serverConfig.builtInRelay.max} slot`
            : 'Memeriksa...';

  const path1Title = isPath1Unavailable
    ? 'Utama (Belum Aktif)'
    : serverConfig.devWorkerConfigured && serverConfig.devWorkerLabel
      ? serverConfig.devWorkerLabel
      : 'Utama (Siap Pakai)';

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Jalur Siaran (Relay)"
        description="Gunakan Jalur 1 untuk langsung siaran, atau buat jalur cadangan pribadi gratis di Cloudflare jika Jalur 1 penuh atau ingin suara stereo hingga 320 kbps."
      />

      {/* Pilihan Jalur */}
      <div className="space-y-3">
        {/* Jalur 1 — Utama */}
        <div
          className={`rounded-2xl border p-4 transition-colors ${
            relay.preferredPath === 'path1'
              ? 'bg-[#171A20] border-[#E5483F]/60'
              : 'bg-[#131518] border-white/[0.08]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={() => onChange({ preferredPath: 'path1' })}
              className="flex flex-1 items-start gap-3 text-left min-w-0"
            >
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                  relay.preferredPath === 'path1'
                    ? 'border-[#E5483F] bg-[#E5483F]'
                    : 'border-white/25 bg-transparent'
                }`}
              >
                {relay.preferredPath === 'path1' && (
                  <span className="h-2 w-2 rounded-full bg-white" />
                )}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F3F4F6]">
                  Jalur 1 — {path1Title}
                </div>
                <p className="mt-0.5 text-xs text-[#9CA3AF] leading-relaxed">
                  {isPath1Unavailable
                    ? 'Hosting statis ini belum memiliki Worker Jalur 1. Atur DEV_WORKER_URL pada variabel lingkungan, atau gunakan Jalur 2 (Cadangan Pribadi) di bawah.'
                    : isPath1Locked
                      ? `Langsung bisa dipakai tanpa pengaturan tambahan. Kualitas diatur ke MP3 Mono 44.1 kHz (${minBr}–${maxBr} kbps) agar stabil dipakai bersama.`
                      : 'Langsung bisa dipakai tanpa pengaturan tambahan untuk menghubungkan siaran Anda ke server radio.'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono-num text-xs text-[#D1D5DB]">
                  <span>
                    {isPath1Unavailable
                      ? 'Mode Statis'
                      : serverConfig.devWorkerConfigured
                        ? devWorkerCount > 1
                          ? `Jalur Resmi (${devWorkerCount} Worker)`
                          : 'Jalur Resmi'
                        : 'Server Utama'}
                  </span>
                  <span aria-hidden="true" className="text-[#6F7682]">·</span>
                  <span className={isPath1Unavailable ? 'text-[#FBBF24]' : undefined}>{path1Slots}</span>
                  {!isPath1Unavailable && isPath1Locked && (
                    <>
                      <span aria-hidden="true" className="text-[#6F7682]">·</span>
                      <span className="inline-flex items-center gap-1 text-[#A1A7B3]">
                        <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>MP3 Mono {minBr}–{maxBr} kbps</span>
                      </span>
                    </>
                  )}
                  {probe1?.ok && probe1.latencyMs !== undefined && (
                    <>
                      <span aria-hidden="true" className="text-[#6F7682]">·</span>
                      <span className="text-[#4ADE80]">
                        {probe1.mode === 'worker' && probe1.workerVersion ? `v${probe1.workerVersion} · ` : ''}
                        {probe1.latencyMs} ms
                      </span>
                    </>
                  )}
                </div>
                {serverConfig.devWorkerConfigured && (
                  <p className="mt-1.5 text-[11px] text-[#8B92A0] leading-snug">
                    {devWorkerCount > 1
                      ? 'Dilengkapi Worker bawaan cadangan otomatis saat Worker utama penuh atau tidak merespons. Batas slot paket gratis dihitung per instance server edge.'
                      : 'Batas slot pada Cloudflare paket gratis dihitung per instance server edge, bukan total global yang ketat.'}
                  </p>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => runProbe('path1')}
              disabled={probing !== null}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#22262E] border border-white/[0.08] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#2A2F39] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {probing === 'path1' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Uji</span>
            </button>
          </div>

          {devWorkers.length > 1 && (
            <div className="mt-3 space-y-1.5 rounded-xl border border-white/[0.06] bg-[#0F1114] px-3 py-2.5">
              {devWorkers.map((w) => {
                const res = probe1?.workers?.find((item) => item.index === w.index);
                return (
                  <div
                    key={w.index}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-[#D1D5DB] truncate">
                      {w.index + 1}. {w.label}
                    </span>
                    <span
                      className={`font-mono-num ${
                        !res
                          ? 'text-[#8B92A0]'
                          : res.ok
                            ? 'text-[#4ADE80]'
                            : 'text-[#FCA5A5]'
                      }`}
                    >
                      {!res
                        ? 'Siap (belum diuji)'
                        : res.ok
                          ? `${res.workerVersion ? `v${res.workerVersion} · ` : ''}${res.active ?? 0}/${res.max ?? 20} slot · ${res.latencyMs ?? 0} ms`
                          : 'Tidak merespons'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {probe1 && !probe1.ok && (
            <p className="mt-3 text-xs text-[#FCA5A5]">{probe1.error}</p>
          )}
          {probe1?.ok && probe1.mode !== 'builtin' && serverConfig.devWorkerConfigured && isWorkerVersionOutdated(probe1.workerVersion) && (
            <p className="mt-3 text-xs text-[#FBBF24]">
              {probe1.workerVersion
                ? `Worker Jalur 1 masih v${probe1.workerVersion}. Perbarui ke v${WORKER_COMPAT_VERSION} agar perbaikan siaran audio aktif.`
                : `Worker Jalur 1 masih versi lama (< ${WORKER_COMPAT_VERSION}). Perbarui ke v${WORKER_COMPAT_VERSION} dan klik Deploy di Cloudflare.`}
            </p>
          )}
          {probe1?.ok && probe1.requiresAuth === false && (
            <p className="mt-3 text-xs text-[#FBBF24]">
              {probe1.warning ||
                'Worker Jalur 1 belum memasang RELAY_TOKEN. Disarankan mengatur secret RELAY_TOKEN di Cloudflare.'}
            </p>
          )}
        </div>

        {/* Jalur 2 — Cadangan Pribadi */}
        <div
          className={`rounded-2xl border p-4 space-y-4 transition-colors ${
            relay.preferredPath === 'path2'
              ? 'bg-[#171A20] border-[#E5483F]/60'
              : 'bg-[#131518] border-white/[0.08]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={() => onChange({ preferredPath: 'path2' })}
              className="flex flex-1 items-start gap-3 text-left min-w-0"
            >
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                  relay.preferredPath === 'path2'
                    ? 'border-[#E5483F] bg-[#E5483F]'
                    : 'border-white/25 bg-transparent'
                }`}
              >
                {relay.preferredPath === 'path2' && (
                  <span className="h-2 w-2 rounded-full bg-white" />
                )}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#F3F4F6]">
                  Jalur 2 — Cadangan Pribadi (Cloudflare)
                </div>
                <p className="mt-0.5 text-xs text-[#9CA3AF] leading-relaxed">
                  Milik Anda sendiri dan gratis. Cocok saat Jalur 1 penuh, atau jika ingin siaran stereo dan bitrate hingga 320 kbps.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runProbe('path2')}
              disabled={probing !== null || !relay.path2Url.trim()}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#22262E] border border-white/[0.08] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#2A2F39] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {probing === 'path2' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Uji</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <FieldLabel htmlFor="path2-label" label="Nama tampilan" />
              <StudioInput
                id="path2-label"
                value={relay.path2Label}
                onChange={(e) => onChange({ path2Label: e.target.value })}
                placeholder="Jalur Pribadi Saya"
              />
            </div>
            <div>
              <FieldLabel htmlFor="path2-token" label="Kata sandi jalur (opsional)" />
              <div className="relative">
                <StudioInput
                  id="path2-token"
                  type={showToken ? 'text' : 'password'}
                  value={relay.path2Token}
                  onChange={(e) => onChange({ path2Token: e.target.value })}
                  placeholder="Isi jika memasang RELAY_TOKEN"
                  className="pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  className="absolute right-1 top-1 flex h-[36px] w-[36px] items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white"
                >
                  {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="sm:col-span-2">
              <FieldLabel htmlFor="path2-url" label="Alamat URL Worker (https://...workers.dev)" />
              <StudioInput
                id="path2-url"
                value={relay.path2Url}
                onChange={(e) => onChange({ path2Url: e.target.value })}
                placeholder="https://radio-saya.nama-akun.workers.dev"
              />
            </div>
          </div>

          {probe2 && (
            <div className="space-y-1">
              <div className={`text-xs font-mono-num ${probe2.ok ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}`}>
                {probe2.ok
                  ? `Terhubung · ${probe2.label ?? 'Jalur Pribadi'}${probe2.workerVersion ? ` · v${probe2.workerVersion}` : ''} · ${probe2.active ?? 0}/${probe2.max ?? 3} slot · ${probe2.latencyMs ?? 0} ms`
                  : probe2.error}
              </div>
              {probe2.ok && isWorkerVersionOutdated(probe2.workerVersion) && (
                <p className="text-[11px] text-[#FBBF24] leading-snug">
                  {probe2.workerVersion
                    ? `Worker Jalur 2 masih v${probe2.workerVersion}. Salin kode Worker v${WORKER_COMPAT_VERSION} di bawah lalu klik Deploy di Cloudflare.`
                    : `Worker Jalur 2 masih versi lama (< ${WORKER_COMPAT_VERSION}). Klik Salin Kode Siap Pakai di bawah, tempel di editor Worker Cloudflare, lalu klik Deploy.`}
                </p>
              )}
              {probe2.ok && probe2.requiresAuth === false && (
                <p className="text-[11px] text-[#FBBF24] leading-snug">
                  {probe2.warning ||
                    'RELAY_TOKEN belum diatur di Worker ini. Disarankan memasang RELAY_TOKEN agar jalur pribadi tidak dipakai orang lain.'}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Pindah Otomatis */}
      <div className="border-t border-white/[0.07] pt-4">
        <ToggleSwitch
          checked={relay.autoFailover}
          onChange={(v) => onChange({ autoFailover: v })}
          label="Otomatis pindah ke Jalur 2 saat Jalur 1 penuh"
          description="Jika Jalur 1 sedang penuh atau tidak merespons, ShawtLive langsung mencoba Jalur 2 Anda."
        />
      </div>

      {/* Panduan GUI End User (Tanpa Instalasi / Tanpa Terminal) */}
      <div className="border-t border-white/[0.07] pt-5 space-y-4">
        <SectionHeading
          title="Cara Buat Jalur Cadangan Gratis"
          description="Cukup lewat browser di website Cloudflare, tanpa instal aplikasi tambahan. Kode di bawah sudah siap pakai untuk pribadi (bebas stereo dan bitrate hingga 320 kbps)."
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyCode}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] transition-colors whitespace-nowrap"
          >
            {copiedCode ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            <span>{copiedCode ? 'Kode Tersalin' : 'Salin Kode Siap Pakai'}</span>
          </button>
          <a
            href="https://dash.cloudflare.com"
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#22262E] border border-white/[0.09] px-3.5 text-xs font-medium text-[#F3F4F6] hover:bg-[#2A2F39] transition-colors whitespace-nowrap"
          >
            <span>Buka Cloudflare</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={handleDownloadCode}
            className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.08] px-3.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#23272F] transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Unduh File</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            className="min-h-[44px] px-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6] whitespace-nowrap"
          >
            {showCode ? 'Sembunyikan kode' : 'Lihat kode'}
          </button>
        </div>

        <ol className="space-y-3 text-xs text-[#B4BAC6] leading-relaxed list-decimal list-outside pl-5">
          <li>
            Klik tombol <strong className="text-[#F3F4F6] font-semibold">Salin Kode Siap Pakai</strong> di atas, lalu klik <strong className="text-[#F3F4F6] font-semibold">Buka Cloudflare</strong> untuk masuk atau daftar akun gratis.
          </li>
          <li>
            Di menu sebelah kiri, pilih <strong className="text-[#F3F4F6] font-semibold">Workers &amp; Pages</strong> (jika memakai tampilan baru, ada di dalam <strong className="text-[#F3F4F6] font-semibold">Compute (Workers)</strong>), lalu klik <strong className="text-[#F3F4F6] font-semibold">Create</strong>. <span className="text-[#8B92A0]">Jika baru pertama kali, pilih dulu nama alamat gratis workers.dev.</span>
          </li>
          <li>
            Pada bagian <strong className="text-[#F3F4F6] font-semibold">Start with Hello World!</strong> (atau <strong className="text-[#F3F4F6] font-semibold">Create Worker</strong>), beri nama bebas (misalnya <span className="font-mono text-[#E5E7EB]">radio-saya</span>), lalu klik <strong className="text-[#F3F4F6] font-semibold">Deploy</strong>.
          </li>
          <li>
            Setelah berhasil dibuat, klik <strong className="text-[#F3F4F6] font-semibold">Edit code</strong>. Hapus semua tulisan contoh di dalam kotak editor (<span className="font-mono text-[#E5E7EB]">Ctrl+A</span> lalu <span className="font-mono text-[#E5E7EB]">Delete</span>), tempel kode yang sudah Anda salin (<span className="font-mono text-[#E5E7EB]">Ctrl+V</span>), lalu klik <strong className="text-[#F3F4F6] font-semibold">Deploy</strong>.
          </li>
          <li className="space-y-2">
            <div>
              <span className="text-[#D1D5DB]">(Disarankan agar tidak dipakai orang lain)</span> Kembali ke halaman Worker Anda, buka tab <strong className="text-[#F3F4F6] font-semibold">Settings</strong> → <strong className="text-[#F3F4F6] font-semibold">Variables and Secrets</strong> → <strong className="text-[#F3F4F6] font-semibold">Add</strong>. Pilih <strong className="text-[#F3F4F6] font-semibold">Type: Secret</strong>, isi nama variabel dengan <span className="font-mono text-[#F3F4F6]">RELAY_TOKEN</span>, masukkan kata sandi acak pada kolom <strong className="text-[#F3F4F6] font-semibold">Value</strong>, lalu klik <strong className="text-[#F3F4F6] font-semibold">Deploy</strong>.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleGenerateToken}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.09] px-3 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] whitespace-nowrap"
              >
                {copiedToken ? <Check className="h-3.5 w-3.5 text-[#4ADE80]" /> : <KeyRound className="h-3.5 w-3.5" />}
                <span>{copiedToken ? 'Sandi dibuat & disalin' : 'Buat kata sandi acak'}</span>
              </button>
              <button
                type="button"
                onClick={handleCopyVarName}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.08] px-3 text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#23272F] whitespace-nowrap"
              >
                {copiedVarName ? <Check className="h-3.5 w-3.5 text-[#4ADE80]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedVarName ? 'Tersalin' : 'Salin RELAY_TOKEN'}</span>
              </button>
              <button
                type="button"
                onClick={handleCopyOrigin}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1A1D22] border border-white/[0.08] px-3 text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#23272F] whitespace-nowrap"
              >
                {copiedOrigin ? <Check className="h-3.5 w-3.5 text-[#4ADE80]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedOrigin ? 'Alamat tersalin' : 'Salin alamat situs ini'}</span>
              </button>
            </div>
            <p className="text-[11px] text-[#8B92A0] leading-relaxed">
              <span className="text-[#D1D5DB]">(Opsional, keamanan ekstra)</span> Di menu yang sama, Anda juga bisa menambah variabel <strong className="text-[#D1D5DB] font-medium">Type: Text</strong> bernama <span className="font-mono text-[#E5E7EB]">ALLOWED_ORIGINS</span> lalu tempel alamat situs ShawtLive ini agar Worker hanya bisa diakses dari aplikasi ini (permintaan dari situs lain otomatis ditolak).
            </p>
          </li>
          <li>
            Salin alamat Worker Anda (berakhiran <span className="font-mono text-[#E5E7EB]">.workers.dev</span>, ada di bagian atas halaman Worker / tombol <strong className="text-[#F3F4F6] font-semibold">Visit</strong>), tempel ke kolom <strong className="text-[#F3F4F6] font-semibold">Alamat URL Worker</strong> di atas, pastikan kata sandi sama jika Anda memasang <span className="font-mono text-[#E5E7EB]">RELAY_TOKEN</span>, lalu tekan <strong className="text-[#F3F4F6] font-semibold">Uji</strong>.
          </li>
        </ol>

        <div className="space-y-1.5 text-xs text-[#8B92A0] leading-relaxed">
          <p>
            Tips: Kode Worker ini sudah dilengkapi perlindungan otomatis (memblokir alamat jaringan lokal &amp; port sensitif, memutus koneksi yang tidak aktif terlalu lama, serta memastikan domain radio publik tetap lancar). Jalur Cloudflare memakai format MP3 langsung dari browser; jika server radio mendukung WebRTC WHIP, Anda juga bisa siaran langsung tanpa Worker.
          </p>
          <p>
            Cadangan: Alamat dan pengaturan Jalur 2 ikut tersimpan saat Anda mengekspor konfigurasi di menu <strong className="text-[#D1D5DB] font-medium">Lainnya → Tampilan &amp; Config</strong> (aktifkan opsi <strong className="text-[#D1D5DB] font-medium">Sertakan kata sandi &amp; token</strong> bila ingin ikut menyimpan kata sandi jalur).
          </p>
        </div>

        {showCode && (
          <pre className="max-h-72 overflow-auto rounded-xl bg-[#0D0F12] border border-white/[0.08] p-3.5 font-mono text-[11px] leading-relaxed text-[#D1D5DB]">
            <code>{personalWorkerCode}</code>
          </pre>
        )}
      </div>
    </div>
  );
}
