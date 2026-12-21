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

    let candidateUrls = customUrl ? [customUrl] : [];
    if (candidateUrls.length === 0) {
      if (isBlockedTarget(body.host)) {
        return jsonResponse({ ok: true, listeners: null });
      }
      const port = Number(body.port);
      if (!isValidPublicPort(port)) {
        return jsonResponse({ ok: true, listeners: null });
      }
      const formattedHost = formatHostForUrl(body.host);
      if (protocol === 'icecast' || protocol === 'radioco') {
        candidateUrls = [`${scheme}://${formattedHost}:${port}/status-json.xsl`];
      } else {
        const rawSid = Number(body.shoutcastSid ?? 1);
        const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;
        candidateUrls =
          protocol === 'shoutcast1'
            ? [
                `${scheme}://${formattedHost}:${port}/7.html`,
                `${scheme}://${formattedHost}:${port}/stats?sid=1&json=1`,
              ]
            : [
                `${scheme}://${formattedHost}:${port}/stats?sid=${sid}&json=1`,
                `${scheme}://${formattedHost}:${port}/7.html`,
              ];
      }
    }

    for (const targetUrl of candidateUrls) {
      try {
        const result = await fetchTextLimited(targetUrl, {
          timeoutMs: 4500,
          maxBytes: 128 * 1024,
          headers: { 'User-Agent': 'Mozilla/5.0 (ShawtLive; BUTT-compatible)' },
        });
        if (result.status >= 200 && result.status < 300) {
          const listeners = parseListenerCount(protocol, result.text, mount);
          if (typeof listeners === 'number') {
            return jsonResponse({ ok: true, listeners });
          }
        }
      } catch {
        // try next candidate URL
      }
    }
    return jsonResponse({ ok: true, listeners: null });
  } catch {
    return jsonResponse({ ok: true, listeners: null });
  }
}
