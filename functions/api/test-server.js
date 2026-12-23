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

function classifyTestServerError(err, { basePort, tlsEnabled }) {
  if (err && typeof err === 'object') {
    if (err.isPublic === true && typeof err.message === 'string' && err.message.trim()) {
      return err.message;
    }
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return `Waktu tunggu ke port ${basePort} habis (5 detik). Pastikan port aktif dan tidak diblokir firewall, atau coba Simpan Server lalu Mulai Siaran melalui Worker.`;
    }
    const rawMsg = typeof err.message === 'string' ? err.message : '';
    if (/ssl|tls|cert|certificate|handshake|wrong version|protocol version/i.test(rawMsg)) {
      return tlsEnabled
        ? `Koneksi SSL/TLS ke port ${basePort} gagal. Coba matikan opsi "Gunakan enkripsi SSL/TLS" jika port ini memakai koneksi biasa.`
        : `Koneksi SSL/TLS ke port ${basePort} gagal. Coba aktifkan opsi "Gunakan enkripsi SSL/TLS" jika port ini terenkripsi.`;
    }
    if (/enotfound|dns|getaddrinfo|resolve|no such host|name not resolved/i.test(rawMsg)) {
      return 'Nama host/domain server tidak ditemukan (DNS gagal). Periksa ejaan alamat host.';
    }
    if (/refused|econnrefused|reset|econnreset|network connection lost|connection closed|broken pipe/i.test(rawMsg)) {
      return `Koneksi ke port ${basePort} ditolak atau diputus server. Periksa kecocokan SSL/TLS, port source/DJ, atau coba langsung Mulai Siaran lewat Worker.`;
    }
    if (/redirect/i.test(rawMsg)) {
      return `Port ${basePort} membalas pengalihan (redirect) yang tidak diikuti oleh Uji Koneksi.`;
    }
  }
  return safePublicErrorMessage(
    err,
    `Port ${basePort} tidak dapat dijangkau melalui uji HTTP dari web. Pastikan host, port, dan SSL/TLS benar, atau coba Simpan Server lalu langsung Mulai Siaran agar diuji lewat Worker TCP/TLS.`,
  );
}

function getSafeServerLabel(resHeaders) {
  const raw = resHeaders?.get?.('server') || '';
  if (!raw) return '';
  const cleaned = raw.replace(/[^a-zA-Z0-9 ._\-/()]/g, '').trim().slice(0, 40);
  if (!cleaned) return '';
  if (!/(icecast|shoutcast|liquidsoap|azuracast|centova|nginx|apache|caddy|cloudflare|litespeed|openresty|haproxy|tomcat|jetty|cowboy|dnasp)/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function getRedirectHint(resHeaders, tlsEnabled) {
  const statusHint = [];
  const location = resHeaders?.get?.('location') || '';
  if (location) {
    const trimmed = location.trim().toLowerCase();
    if (!tlsEnabled && trimmed.startsWith('https://')) {
      statusHint.push('Server mengarahkan ke HTTPS — coba aktifkan opsi SSL/TLS.');
    } else if (tlsEnabled && trimmed.startsWith('http://')) {
      statusHint.push('Server mengarahkan ke HTTP biasa — coba matikan opsi SSL/TLS.');
    }
  }
  return statusHint.join(' ');
}

export async function onRequestPost({ request, env }) {
  const blocked = guardApiRequest(request, env, { rateKey: 'test', rateLimit: 30 });
  if (blocked) return blocked;

  const parsed = await readJsonLimited(request, 64 * 1024);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  }

  const start = Date.now();
  let basePort = 0;
  let tlsEnabled = false;
  try {
    const host = parsed.body?.host;
    const protocol = parsed.body?.protocol;
    basePort = Number(parsed.body?.port);
    tlsEnabled = Boolean(parsed.body?.tls);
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
      redirect: 'manual',
      discardBody: true,
    });
    const latencyMs = Date.now() - start;
    const isRedirect = res.status >= 300 && res.status < 400;
    const redirectHint = isRedirect ? getRedirectHint(res.headers, tlsEnabled) : '';
    const serverLabel = getSafeServerLabel(res.headers);
    const statusParts = [`${tlsEnabled ? 'HTTPS' : 'HTTP'} ${res.status}${isRedirect ? ' redirect' : ''}`];
    if (serverLabel) statusParts.push(`Server: ${serverLabel}`);
    const statusLabel = statusParts.join(' · ');

    const baseMessage = isShoutcast
      ? `Port ${basePort} (${statusLabel}) dapat dijangkau. Port source ${sourcePort} diverifikasi saat siaran dimulai melalui Worker.`
      : `Port ${basePort} (${statusLabel}) dapat dijangkau. Username, password, mountpoint & metode PUT/SOURCE diverifikasi saat siaran dimulai.`;

    return jsonResponse({
      ok: true,
      latencyMs,
      testedPort: basePort,
      redirected: isRedirect,
      message: redirectHint ? `${baseMessage} ${redirectHint}` : baseMessage,
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: classifyTestServerError(err, { basePort, tlsEnabled }) },
      400,
    );
  }
}
