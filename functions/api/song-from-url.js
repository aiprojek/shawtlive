import {
  cleanHeaderValue,
  extractJsonPath,
  fetchTextLimited,
  guardApiRequest,
  jsonResponse,
  readJsonLimited,
  safePublicErrorMessage,
} from './_shared.js';

export async function onRequestPost({ request, env }) {
  const blocked = guardApiRequest(request, env, { rateKey: 'songurl', rateLimit: 60 });
  if (blocked) return blocked;

  const parsed = await readJsonLimited(request, 16 * 1024);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  }

  try {
    const url = String(parsed.body?.url ?? '').trim();
    const jsonPath = String(parsed.body?.jsonPath ?? '').trim();
    const result = await fetchTextLimited(url, {
      timeoutMs: 5000,
      maxBytes: 128 * 1024,
    });
    if (result.status < 200 || result.status >= 300) {
      return jsonResponse({ ok: false, error: `HTTP ${result.status}` }, 502);
    }
    let song = '';
    if (jsonPath) {
      song = extractJsonPath(JSON.parse(result.text), jsonPath);
    } else {
      song = result.text.split(/\r?\n/)[0] ?? '';
    }
    return jsonResponse({ ok: true, song: cleanHeaderValue(song, 250) });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: safePublicErrorMessage(err, 'Gagal membaca judul lagu dari URL.') },
      400,
    );
  }
}
