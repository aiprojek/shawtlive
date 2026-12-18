import {
  guardApiRequest,
  jsonResponse,
  mintDevWorkerTicket,
  parseDevWorkers,
  readJsonLimited,
} from '../_shared.js';

export async function onRequestPost({ request, env }) {
  const blocked = guardApiRequest(request, env, {
    rateKey: 'ticket',
    rateLimit: 20,
    requireOrigin: true,
  });
  if (blocked) return blocked;

  const devWorkers = parseDevWorkers(env);
  if (devWorkers.length === 0) {
    return jsonResponse({ error: 'Cloudflare Worker Jalur 1 belum diatur di server.' }, 404);
  }

  const parsed = await readJsonLimited(request, 16 * 1024);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, parsed.status);
  }

  const rawIndex = parsed.body?.index;
  const index = rawIndex === undefined || rawIndex === null ? 0 : Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index >= devWorkers.length) {
    return jsonResponse({ error: 'Indeks Cloudflare Worker Jalur 1 tidak valid.' }, 400);
  }

  const worker = devWorkers[index];
  if (!worker.token) {
    return jsonResponse({ ticket: '', expiresAt: 0 });
  }

  const issued = await mintDevWorkerTicket(worker.token);
  return jsonResponse(issued);
}
