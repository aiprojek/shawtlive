import type { DevWorkerInfo, RelayServerConfig } from '../types/broadcast';
import { fetchWithTimeout } from './fetchWithTimeout';

export interface DevWorkerProbeItem {
  index: number;
  configuredLabel?: string;
  ok: boolean;
  label?: string;
  active?: number;
  max?: number;
  requiresAuth?: boolean;
  warning?: string;
  latencyMs?: number;
  error?: string;
  policy?: { locked?: boolean; allowedBitrates?: number[] };
}

export interface ProbeResult {
  ok: boolean;
  mode?: 'worker' | 'builtin';
  label?: string;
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

function getKnownDevWorkers(
  serverConfig: Pick<
    RelayServerConfig,
    'devWorkerConfigured' | 'devWorkerWsUrl' | 'devWorkerLabel' | 'devWorkerRequiresAuth' | 'devWorkers'
  >,
): DevWorkerInfo[] {
  if (serverConfig.devWorkers && serverConfig.devWorkers.length > 0) {
    return serverConfig.devWorkers;
  }
  if (serverConfig.devWorkerConfigured && serverConfig.devWorkerWsUrl) {
    return [
      {
        index: 0,
        label: serverConfig.devWorkerLabel || 'Jalur Utama',
        wsUrl: serverConfig.devWorkerWsUrl,
        requiresAuth: serverConfig.devWorkerRequiresAuth,
      },
    ];
  }
  return [];
}

/**
 * Menguji endpoint /health milik Cloudflare Worker secara langsung dari browser.
 * Berguna untuk Jalur 2 maupun sebagai cadangan Jalur 1 ketika Cloudflare Pages
 * Function terkena pembatasan Error 1042 saat memanggil Worker di akun yang sama.
 */
export async function probeWorkerDirect(
  rawUrl: string,
  opts?: { timeoutMs?: number },
): Promise<ProbeResult> {
  let raw = rawUrl.trim();
  if (!raw) {
    return { ok: false, error: 'URL Worker belum diisi.', checkedAt: Date.now() };
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'Format URL Worker tidak valid.', checkedAt: Date.now() };
  }
  if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
  if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'URL Worker harus diawali https:// atau http://.', checkedAt: Date.now() };
  }
  const base = `${parsed.origin}${parsed.pathname.replace(/\/ws\/?$/i, '').replace(/\/+$/, '')}`;
  const t0 = Date.now();
  try {
    const directRes = await fetchWithTimeout(`${base}/health`, {}, opts?.timeoutMs ?? 5500);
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
      active: Number(d.active ?? 0),
      max: Number(d.max ?? 20),
      requiresAuth: Boolean(d.requiresAuth),
      warning: typeof d.warning === 'string' ? d.warning : undefined,
      policy: d.policy && typeof d.policy === 'object' ? d.policy : undefined,
      latencyMs: Date.now() - t0,
      checkedAt: Date.now(),
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      ok: false,
      error: isTimeout
        ? 'Waktu tunggu ke Worker habis (timeout).'
        : 'Gagal menghubungi Worker secara langsung (jaringan/CORS/Error Worker). Pastikan URL benar dan Worker sudah ter-deploy.',
      checkedAt: Date.now(),
    };
  }
}

const PATH1_PROBE_CACHE_TTL_MS = 25_000;
let path1ProbeCache: { key: string; result: ProbeResult; expiresAt: number } | null = null;
let path1ProbeInFlight: { key: string; promise: Promise<ProbeResult> } | null = null;

/**
 * Menguji seluruh Worker Jalur 1 via /api/relay/probe, lalu otomatis fallback
 * ke pemeriksaan langsung dari browser untuk Worker yang gagal dijangkau dari
 * server/Pages Function (misalnya Cloudflare Error 1042 antar Worker satu akun).
 * Menggunakan cache singkat dan deduplikasi request aktif kecuali `opts.force` = true.
 */
export async function probePath1Workers(
  serverConfig: Pick<
    RelayServerConfig,
    'devWorkerConfigured' | 'devWorkerWsUrl' | 'devWorkerLabel' | 'devWorkerRequiresAuth' | 'devWorkers'
  >,
  opts?: { force?: boolean },
): Promise<ProbeResult> {
  const knownWorkers = getKnownDevWorkers(serverConfig);
  const cacheKey = knownWorkers.map((w) => `${w.index}:${w.wsUrl}`).join('|') || 'none';
  const now = Date.now();

  if (!opts?.force) {
    if (path1ProbeCache && path1ProbeCache.key === cacheKey && path1ProbeCache.expiresAt > now) {
      return path1ProbeCache.result;
    }
    if (path1ProbeInFlight && path1ProbeInFlight.key === cacheKey) {
      return path1ProbeInFlight.promise;
    }
  }

  const run = async (): Promise<ProbeResult> => {
    let backendResult: ProbeResult | null = null;
    let backendNonJson = false;

  try {
    const res = await fetchWithTimeout(
      '/api/relay/probe',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'dev' }),
      },
      10_000,
    );
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const data = (await res.json()) as Omit<ProbeResult, 'checkedAt'>;
      backendResult = { ...data, checkedAt: Date.now() };
    } else {
      backendNonJson = true;
    }
  } catch {
    backendResult = null;
  }

  // Jika tidak ada daftar URL Worker untuk diuji langsung, kembalikan hasil backend apa adanya.
  if (knownWorkers.length === 0) {
    if (backendResult) return backendResult;
    return {
      ok: false,
      error: backendNonJson
        ? 'Endpoint uji Jalur 1 tidak tersedia di hosting statis ini.'
        : 'Gagal menghubungi server uji.',
      checkedAt: Date.now(),
    };
  }

  // Jika backend sudah berhasil untuk semua Worker, langsung gunakan hasilnya.
  const backendWorkers = backendResult?.workers ?? [];
  const allBackendOk =
    Boolean(backendResult?.ok) &&
    knownWorkers.every((w) => backendWorkers.some((bw) => bw.index === w.index && bw.ok));
  if (allBackendOk && backendResult) {
    return backendResult;
  }

  // Fallback: uji langsung dari browser untuk Worker yang gagal atau belum ada di hasil backend.
  const mergedWorkers = await Promise.all(
    knownWorkers.map(async (w): Promise<DevWorkerProbeItem> => {
      const fromBackend = backendWorkers.find((bw) => bw.index === w.index);
      if (fromBackend?.ok) {
        return fromBackend;
      }
      const direct = await probeWorkerDirect(w.wsUrl);
      if (direct.ok) {
        return {
          index: w.index,
          configuredLabel: w.label,
          ok: true,
          label: direct.label || w.label,
          active: direct.active ?? 0,
          max: direct.max ?? 20,
          requiresAuth: direct.requiresAuth,
          warning: direct.warning,
          latencyMs: direct.latencyMs,
          policy: direct.policy,
        };
      }
      const combinedError =
        fromBackend?.error && /status \d{3}/i.test(fromBackend.error)
          ? `${fromBackend.error}`
          : direct.error || fromBackend?.error || 'Tidak dapat menghubungi Worker.';
      return {
        index: w.index,
        configuredLabel: w.label,
        ok: false,
        error: combinedError,
      };
    }),
  );

  const healthy = mergedWorkers.filter((w) => w.ok);
  if (healthy.length > 0) {
    const first = healthy[0];
    return {
      ok: true,
      mode: 'worker',
      label: first.configuredLabel || first.label || 'Jalur Utama',
      active: healthy.reduce((sum, w) => sum + (w.active ?? 0), 0),
      max: healthy.reduce((sum, w) => sum + (w.max ?? 0), 0),
      requiresAuth: first.requiresAuth,
      warning: first.warning,
      latencyMs: first.latencyMs,
      policy: first.policy ?? backendResult?.policy,
      workers: mergedWorkers,
      checkedAt: Date.now(),
    };
  }

    return {
      ok: false,
      error:
        mergedWorkers.length > 1
          ? 'Semua Worker bawaan Jalur 1 tidak dapat dihubungi.'
          : mergedWorkers[0]?.error || backendResult?.error || 'Gagal menghubungi Cloudflare Worker.',
      workers: mergedWorkers,
      checkedAt: Date.now(),
    };
  };

  const promise = run()
    .then((result) => {
      path1ProbeCache = {
        key: cacheKey,
        result,
        expiresAt: Date.now() + (result.ok ? PATH1_PROBE_CACHE_TTL_MS : 5_000),
      };
      return result;
    })
    .finally(() => {
      if (path1ProbeInFlight?.promise === promise) {
        path1ProbeInFlight = null;
      }
    });

  path1ProbeInFlight = { key: cacheKey, promise };
  return promise;
}
