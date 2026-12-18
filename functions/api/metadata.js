import {
  cleanHeaderValue,
  cleanSecretValue,
  fetchTextLimited,
  formatHostForUrl,
  guardApiRequest,
  isBlockedTarget,
  isValidProtocol,
  isValidPublicPort,
  jsonResponse,
  normalizeMountpoint,
  readJsonLimited,
  safePublicErrorMessage,
  toBase64,
} from './_shared.js';

export async function onRequestPost({ request, env }) {
  const blocked = guardApiRequest(request, env, { rateKey: 'meta', rateLimit: 60 });
  if (blocked) return blocked;

  const parsed = await readJsonLimited(request, 64 * 1024);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  }

  const body = parsed.body;
  if (!isValidProtocol(body.protocol)) {
    return jsonResponse({ ok: false, error: 'Protokol server tidak didukung untuk update metadata.' }, 400);
  }
  if (isBlockedTarget(body.host)) {
    return jsonResponse({ ok: false, error: 'Alamat host tujuan tidak diizinkan.' }, 400);
  }
  const port = Number(body.port);
  if (!isValidPublicPort(port)) {
    return jsonResponse({ ok: false, error: 'Port server tidak valid atau diblokir.' }, 400);
  }

  const scheme = body.tls ? 'https' : 'http';
  const safeHost = formatHostForUrl(body.host);
  const song = cleanHeaderValue(String(body.song ?? ''), 300);
  const headers = { 'User-Agent': 'Mozilla/5.0 (ShawtLive; BUTT-compatible)' };
  let url;

  if (body.protocol === 'icecast' || body.protocol === 'radioco') {
    const mount = normalizeMountpoint(body.mountpoint);
    const user = cleanHeaderValue(String(body.username || 'source'), 128) || 'source';
    const pass = cleanSecretValue(String(body.password ?? ''), 256);
    headers.Authorization = `Basic ${toBase64(`${user}:${pass}`)}`;
    url = `${scheme}://${safeHost}:${port}/admin/metadata?mode=updinfo&mount=${encodeURIComponent(mount)}&song=${encodeURIComponent(song)}`;
  } else {
    const pass = cleanSecretValue(String(body.password ?? ''), 256);
    const rawSid = Number(body.shoutcastSid ?? 1);
    const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;
    url = `${scheme}://${safeHost}:${port}/admin.cgi?pass=${encodeURIComponent(pass)}&sid=${sid}&mode=updinfo&song=${encodeURIComponent(song)}`;
  }

  try {
    const result = await fetchTextLimited(url, {
      headers,
      timeoutMs: 6000,
      discardBody: true,
    });
    if (result.status >= 200 && result.status < 300) {
      return jsonResponse({ ok: true, status: result.status });
    }
    return jsonResponse(
      { ok: false, status: result.status, error: `Server menolak pembaruan lagu (HTTP ${result.status}).` },
      502,
    );
  } catch (err) {
    return jsonResponse(
      { ok: false, error: safePublicErrorMessage(err, 'Gagal memperbarui metadata lagu.') },
      400,
    );
  }
}
