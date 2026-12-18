import {
  fetchTextLimited,
  formatHostForUrl,
  guardApiRequest,
  isBlockedTarget,
  isValidProtocol,
  isValidPublicPort,
  jsonResponse,
  normalizeMountpoint,
  parseListenerCount,
  readJsonLimited,
} from './_shared.js';

export async function onRequestPost({ request, env }) {
  const blocked = guardApiRequest(request, env, { rateKey: 'stats', rateLimit: 90 });
  if (blocked) return blocked;

  const parsed = await readJsonLimited(request, 64 * 1024);
  if (!parsed.ok) {
    return jsonResponse({ ok: true, listeners: null });
  }

  try {
    const body = parsed.body;
    const protocol = body.protocol;
    if (!isValidProtocol(protocol)) {
      return jsonResponse({ ok: true, listeners: null });
    }

    const customUrl = String(body.customStatsUrl ?? '').trim();
    const customMount = String(body.customStatsMount ?? '').trim();
    const mount = customMount || normalizeMountpoint(body.mountpoint);
    const scheme = body.tls ? 'https' : 'http';

    let targetUrl = customUrl;
    if (!targetUrl) {
      if (isBlockedTarget(body.host)) {
        return jsonResponse({ ok: true, listeners: null });
      }
      const port = Number(body.port);
      if (!isValidPublicPort(port)) {
        return jsonResponse({ ok: true, listeners: null });
      }
      const formattedHost = formatHostForUrl(body.host);
      if (protocol === 'icecast' || protocol === 'radioco') {
        targetUrl = `${scheme}://${formattedHost}:${port}/status-json.xsl`;
      } else {
        const rawSid = Number(body.shoutcastSid ?? 1);
        const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;
        targetUrl = `${scheme}://${formattedHost}:${port}/stats?sid=${sid}&json=1`;
      }
    }

    const result = await fetchTextLimited(targetUrl, {
      timeoutMs: 4500,
      maxBytes: 128 * 1024,
    });
    if (result.status >= 200 && result.status < 300) {
      return jsonResponse({ ok: true, listeners: parseListenerCount(protocol, result.text, mount) });
    }
    return jsonResponse({ ok: true, listeners: null });
  } catch {
    return jsonResponse({ ok: true, listeners: null });
  }
}
