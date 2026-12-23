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

function inspectMetadataResponse(protocol, status, bodyText) {
  if (status < 200 || status >= 300) {
    if (status === 401 || status === 403) {
      return {
        ok: false,
        fatal: true,
        reason: `Otentikasi pembaruan judul ditolak server (HTTP ${status}). Periksa password/username admin atau source.`,
      };
    }
    return { ok: false, fatal: false, reason: `Server menolak pembaruan judul siaran (HTTP ${status}).` };
  }
  if (protocol === 'shoutcast1' || protocol === 'shoutcast2') {
    const text = String(bodyText || '');
    if (
      /\b(invalid password|invalid administrator password|wrong password|unauthorized|not authorized|access denied)\b/i.test(text)
    ) {
      return { ok: false, fatal: true, reason: 'Password admin/source SHOUTcast ditolak saat memperbarui judul siaran.' };
    }
    if (/\b(stream not found|no such stream|invalid sid|unknown stream)\b/i.test(text)) {
      return { ok: false, fatal: true, reason: 'Stream ID (SID) SHOUTcast tidak ditemukan atau belum aktif.' };
    }
    if (/<form\b/i.test(text) && /type\s*=\s*["']?password["']?/i.test(text)) {
      return { ok: false, fatal: true, reason: 'SHOUTcast meminta login admin (password ditolak untuk pembaruan judul).' };
    }
  }
  return { ok: true, fatal: false };
}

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
  const ua = 'Mozilla/5.0 (ShawtLive; BUTT-compatible)';
  const candidates = [];

  if (body.protocol === 'icecast' || body.protocol === 'radioco') {
    const mount = normalizeMountpoint(body.mountpoint);
    const user = cleanHeaderValue(String(body.username || 'source'), 128) || 'source';
    const pass = cleanSecretValue(String(body.password ?? ''), 256);
    candidates.push({
      url: `${scheme}://${safeHost}:${port}/admin/metadata?mode=updinfo&mount=${encodeURIComponent(mount)}&song=${encodeURIComponent(song)}`,
      headers: { Authorization: `Basic ${toBase64(`${user}:${pass}`)}`, 'User-Agent': ua },
    });
  } else {
    const pass = cleanSecretValue(String(body.password ?? ''), 256);
    const rawUser = cleanHeaderValue(String(body.username || ''), 128);
    const user = rawUser && rawUser.toLowerCase() !== 'source' ? rawUser : '';
    const rawSid = Number(body.shoutcastSid ?? 1);
    const sid = Number.isInteger(rawSid) && rawSid >= 1 ? rawSid : 1;
    const encSong = encodeURIComponent(song);
    const encPass = encodeURIComponent(pass);
    if (body.protocol === 'shoutcast2' && user) {
      const combined = `${user}:${pass}`;
      candidates.push({
        url: `${scheme}://${safeHost}:${port}/admin.cgi?pass=${encodeURIComponent(combined)}&sid=${sid}&mode=updinfo&song=${encSong}`,
        headers: { 'User-Agent': ua },
      });
      candidates.push({
        url: `${scheme}://${safeHost}:${port}/admin.cgi?pass=${encPass}&sid=${sid}&mode=updinfo&song=${encSong}`,
        headers: { Authorization: `Basic ${toBase64(combined)}`, 'User-Agent': ua },
      });
    }
    candidates.push({
      url: `${scheme}://${safeHost}:${port}/admin.cgi?pass=${encPass}&sid=${sid}&mode=updinfo&song=${encSong}`,
      headers: { 'User-Agent': ua },
    });
    candidates.push({
      url: `${scheme}://${safeHost}:${port}/admin.cgi?pass=${encPass}&sid=${sid}&mode=updinfo&song=${encSong}`,
      headers: { Authorization: `Basic ${toBase64(`admin:${pass}`)}`, 'User-Agent': ua },
    });
    if (body.protocol === 'shoutcast1' || sid === 1) {
      candidates.push({
        url: `${scheme}://${safeHost}:${port}/admin.cgi?mode=updinfo&pass=${encPass}&song=${encSong}`,
        headers: { 'User-Agent': ua },
      });
    }
  }

  let lastStatus = 502;
  let lastError = 'Gagal memperbarui metadata judul siaran.';
  let allNetworkFailed = true;

  for (const cand of candidates) {
    try {
      const result = await fetchTextLimited(cand.url, {
        headers: cand.headers,
        timeoutMs: 6000,
        maxBytes: 16 * 1024,
        discardBody: false,
      });
      allNetworkFailed = false;
      const check = inspectMetadataResponse(body.protocol, result.status, result.text);
      if (check.ok) {
        return jsonResponse({ ok: true, status: result.status });
      }
      lastStatus = result.status;
      lastError = check.reason || `Server menolak pembaruan judul siaran (HTTP ${result.status}).`;
      if (check.fatal || result.status === 401 || result.status === 403 || (result.status >= 200 && result.status < 300)) {
        break;
      }
    } catch (err) {
      lastError = safePublicErrorMessage(err, 'Gagal memperbarui metadata judul siaran.');
    }
  }

  return jsonResponse(
    { ok: false, status: allNetworkFailed ? 502 : lastStatus, error: lastError },
    502,
  );
}
