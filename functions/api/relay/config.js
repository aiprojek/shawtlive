import {
  buildPath1Policy,
  guardApiRequest,
  jsonResponse,
  normalizeWorkerWsUrl,
  parseDevWorkers,
} from '../_shared.js';

export async function onRequestGet({ request, env }) {
  const blocked = guardApiRequest(request, env, { rateKey: 'cfg', rateLimit: 90 });
  if (blocked) return blocked;

  const devWorkers = parseDevWorkers(env);
  const primary = devWorkers[0] || null;
  const fallbackLabel = String(env?.DEV_WORKER_LABEL || 'Jalur Utama').trim() || 'Jalur Utama';

  return jsonResponse({
    devWorkerConfigured: devWorkers.length > 0,
    devWorkerWsUrl: primary ? normalizeWorkerWsUrl(primary.url) : null,
    devWorkerLabel: primary ? primary.label : fallbackLabel,
    devWorkerRequiresAuth: Boolean(primary?.token),
    devWorkers: devWorkers.map((w) => ({
      index: w.index,
      label: w.label,
      wsUrl: normalizeWorkerWsUrl(w.url),
      requiresAuth: Boolean(w.token),
    })),
    // Cloudflare Pages tidak menjalankan server WebSocket bawaan (/ws/relay)
    builtinRelayDisabled: true,
    builtinRelayAvailable: false,
    path1Policy: buildPath1Policy(env),
    builtInRelay: {
      active: 0,
      max: 0,
      hasFfmpeg: false,
      hasLibfdkAac: false,
    },
  });
}
