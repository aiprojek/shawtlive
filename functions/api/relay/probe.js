import {
  cleanHeaderValue,
  fetchTextLimited,
  guardApiRequest,
  jsonResponse,
  normalizeWorkerHttpUrl,
  parseDevWorkers,
  readJsonLimited,
  safePublicErrorMessage,
} from '../_shared.js';

async function probeWorkerUrl(rawUrl) {
  const httpBase = normalizeWorkerHttpUrl(rawUrl).replace(/\/ws$/i, '');
  const start = Date.now();
  try {
    const result = await fetchTextLimited(`${httpBase}/health`, {
      timeoutMs: 5000,
      maxBytes: 16_384,
    });
    const latencyMs = Date.now() - start;
    let parsed = {};
    try {
      parsed = JSON.parse(result.text);
    } catch {
      parsed = {};
    }
    if (result.status >= 200 && result.status < 300 && parsed?.ok) {
      const requiresAuth = Boolean(parsed.requiresAuth);
      const workerVersion =
        typeof parsed.workerVersion === 'string' && parsed.workerVersion.trim()
          ? cleanHeaderValue(parsed.workerVersion, 24)
          : undefined;
      const warning =
        typeof parsed.warning === 'string' && parsed.warning.trim()
          ? cleanHeaderValue(parsed.warning, 200)
          : undefined;
      return {
        ok: true,
        mode: 'worker',
        label: cleanHeaderValue(parsed.label, 80) || 'Cloudflare Worker',
        ...(workerVersion ? { workerVersion } : {}),
        active: Number(parsed.active ?? 0),
        max: Number(parsed.max ?? 20),
        requiresAuth,
        ...(warning ? { warning } : {}),
        latencyMs,
        policy: parsed.policy && typeof parsed.policy === 'object' ? parsed.policy : undefined,
      };
    }
    return {
      ok: false,
      latencyMs,
      error: `Worker merespons status ${result.status}. Pastikan kode worker ShawtLive sudah ter-deploy.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: safePublicErrorMessage(err, 'Gagal menghubungi Cloudflare Worker.'),
    };
  }
}

export async function onRequestPost({ request, env }) {
  const blocked = guardApiRequest(request, env, { rateKey: 'probe', rateLimit: 40 });
  if (blocked) return blocked;

  const parsed = await readJsonLimited(request, 16 * 1024);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  }

  const target = parsed.body?.target === 'dev' ? 'dev' : 'custom';
  if (target === 'dev') {
    const devWorkers = parseDevWorkers(env);
    if (devWorkers.length === 0) {
      return jsonResponse(
        {
          ok: false,
          error:
            'Jalur 1 belum dikonfigurasi pada hosting ini. Atur DEV_WORKER_URL atau gunakan Jalur 2 (Worker pribadi).',
        },
        404,
      );
    }

    const rawIndex = parsed.body?.index;
    if (rawIndex !== undefined && rawIndex !== null) {
      const index = Number(rawIndex);
      if (!Number.isInteger(index) || index < 0 || index >= devWorkers.length) {
        return jsonResponse({ ok: false, error: 'Indeks Cloudflare Worker Jalur 1 tidak valid.' }, 400);
      }
      const single = await probeWorkerUrl(devWorkers[index].url);
      return jsonResponse(single, single.ok ? 200 : 502);
    }

    const workers = await Promise.all(
      devWorkers.map(async (w) => ({
        index: w.index,
        configuredLabel: w.label,
        ...(await probeWorkerUrl(w.url)),
      })),
    );
    const healthy = workers.filter((w) => w.ok);
    if (healthy.length > 0) {
      const first = healthy[0];
      return jsonResponse({
        ok: true,
        mode: 'worker',
        label: first.configuredLabel || first.label,
        ...(first.workerVersion ? { workerVersion: first.workerVersion } : {}),
        active: healthy.reduce((sum, w) => sum + (w.active ?? 0), 0),
        max: healthy.reduce((sum, w) => sum + (w.max ?? 0), 0),
        requiresAuth: first.requiresAuth,
        ...(first.warning ? { warning: first.warning } : {}),
        latencyMs: first.latencyMs,
        policy: first.policy,
        workers,
      });
    }
    return jsonResponse(
      {
        ok: false,
        error:
          workers.length > 1
            ? 'Semua Worker bawaan Jalur 1 tidak dapat dihubungi.'
            : workers[0]?.error || 'Gagal menghubungi Cloudflare Worker.',
        workers,
      },
      502,
    );
  }

  const rawUrl = String(parsed.body?.url ?? '').trim();
  if (!rawUrl) {
    return jsonResponse({ ok: false, error: 'URL Cloudflare Worker belum diisi.' }, 400);
  }
  const single = await probeWorkerUrl(rawUrl);
  return jsonResponse(single, single.ok ? 200 : 502);
}
