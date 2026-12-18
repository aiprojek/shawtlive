import { jsonResponse } from './_shared.js';

export function onRequest() {
  return jsonResponse({ error: 'Endpoint API tidak ditemukan.' }, 404);
}
