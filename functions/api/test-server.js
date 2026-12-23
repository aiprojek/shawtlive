import {
  fetchTextLimited,
  formatHostForUrl,
  guardApiRequest,
  isBlockedTarget,
  isValidPublicPort,
  jsonResponse,
  readJsonLimited,
  safePublicErrorMessage,
} from './_shared.js';

export async function onRequestPost({ request, env }) {
  const blocked = guardApiRequest(request, env, { rateKey: 'test', rateLimit: 30 });
  if (blocked) return blocked;

  const parsed = await readJsonLimited(request, 64 * 1024);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  }

  const start = Date.now();
  try {
    const host = parsed.body?.host;
    const protocol = parsed.body?.protocol;
    const basePort = Number(parsed.body?.port);
    const tlsEnabled = Boolean(parsed.body?.tls);
    const isShoutcast = protocol === 'shoutcast1' || protocol === 'shoutcast2';

    if (isBlockedTarget(host)) {
      return jsonResponse({ ok: false, error: 'Alamat host tujuan tidak diizinkan.' }, 400);
    }
    if (!isValidPublicPort(basePort)) {
      return jsonResponse({ ok: false, error: 'Port server tidak valid atau diblokir.' }, 400);
    }
    const sourcePort = isShoutcast ? basePort + 1 : basePort;
    if (!isValidPublicPort(sourcePort)) {
      return jsonResponse({ ok: false, error: 'Port sumber server tidak valid atau diblokir.' }, 400);
    }

    const scheme = tlsEnabled ? 'https' : 'http';
    const url = `${scheme}://${formatHostForUrl(host)}:${basePort}/`;
    const res = await fetchTextLimited(url, {
      method: 'GET',
      timeoutMs: 5000,
      redirect: 'error',
      discardBody: true,
    });
    const latencyMs = Date.now() - start;

    return jsonResponse({
      ok: true,
      latencyMs,
      testedPort: basePort,
      message: isShoutcast
        ? `Port ${basePort} (HTTP ${res.status}) dapat dijangkau. Port source ${sourcePort} diverifikasi saat siaran dimulai melalui Worker.`
        : `Port ${basePort} (${tlsEnabled ? 'HTTPS' : 'HTTP'} ${res.status}) dapat dijangkau. Username, password, mountpoint & metode PUT/SOURCE diverifikasi saat siaran dimulai.`,
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: safePublicErrorMessage(err, 'Server tidak dapat dijangkau.') },
      400,
    );
  }
}
