import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onRequestPost as metadataPost } from '../functions/api/metadata.js';
import { probePath1Workers } from '../src/utils/relayProbe.ts';

async function withMockFetch(
  impl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<void>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = impl as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = original;
  }
}

describe('functions/api/metadata SHOUTcast protection', () => {
  it('stops immediately on fatal invalid password without retrying extra auth variants', async () => {
    const calls: string[] = [];
    await withMockFetch(
      async (input) => {
        calls.push(String(input));
        return new Response('Invalid password', { status: 200 });
      },
      async () => {
        const req = new Request('http://localhost/api/metadata', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'http://localhost',
          },
          body: JSON.stringify({
            protocol: 'shoutcast2',
            host: 'radio.example.com',
            port: 8000,
            tls: false,
            username: 'source',
            password: 'wrong',
            shoutcastSid: 1,
            song: 'Artist - Track',
          }),
        });
        const res = await metadataPost({ request: req, env: {} });
        const json = (await res.json()) as { ok: boolean; error?: string };
        assert.equal(json.ok, false);
        assert.match(json.error || '', /password/i);
        assert.equal(calls.length, 1);
        assert.doesNotMatch(calls[0], /source%3Awrong/i);
      },
    );
  });

  it('stops immediately on HTTP 401 rejection', async () => {
    let calls = 0;
    await withMockFetch(
      async () => {
        calls += 1;
        return new Response('Unauthorized', { status: 401 });
      },
      async () => {
        const req = new Request('http://localhost/api/metadata', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'http://localhost',
          },
          body: JSON.stringify({
            protocol: 'shoutcast2',
            host: 'radio.example.com',
            port: 8000,
            tls: false,
            username: 'admin',
            password: 'wrong',
            shoutcastSid: 2,
            song: 'Artist - Track',
          }),
        });
        const res = await metadataPost({ request: req, env: {} });
        const json = (await res.json()) as { ok: boolean };
        assert.equal(json.ok, false);
        assert.equal(calls, 1);
      },
    );
  });
});

describe('probePath1Workers fallback and cache', () => {
  const cfg = {
    devWorkerConfigured: true,
    devWorkerWsUrl: 'wss://w1.example.com/ws',
    devWorkerLabel: 'Utama 1',
    devWorkerRequiresAuth: false,
    devWorkers: [
      { index: 0, label: 'Utama 1', wsUrl: 'wss://w1.example.com/ws', requiresAuth: false },
      { index: 1, label: 'Utama 2', wsUrl: 'wss://w2.example.com/ws', requiresAuth: false },
    ],
  };

  it('falls back to browser-direct /health, aggregates slots, caches, and respects force', async () => {
    let backendCalls = 0;
    let directCalls = 0;

    await withMockFetch(
      async (input) => {
        const url = String(input);
        if (url === '/api/relay/probe') {
          backendCalls += 1;
          return new Response(
            JSON.stringify({
              ok: false,
              error: 'HTTP 502',
              workers: [
                { index: 0, ok: false, error: 'Error 1042' },
                { index: 1, ok: false, error: 'Error 1042' },
              ],
            }),
            { status: 502, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://w1.example.com/health') {
          directCalls += 1;
          return new Response(JSON.stringify({ ok: true, label: 'W1', active: 2, max: 20 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://w2.example.com/health') {
          directCalls += 1;
          return new Response(JSON.stringify({ ok: true, label: 'W2', active: 1, max: 20 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
      async () => {
        const [first, concurrent] = await Promise.all([
          probePath1Workers(cfg, { force: true }),
          probePath1Workers(cfg),
        ]);
        assert.equal(first.ok, true);
        assert.equal(first.active, 3);
        assert.equal(first.max, 40);
        assert.equal(concurrent.max, 40);
        assert.equal(backendCalls, 1);
        assert.equal(directCalls, 2);

        const cached = await probePath1Workers(cfg);
        assert.equal(cached.max, 40);
        assert.equal(backendCalls, 1);
        assert.equal(directCalls, 2);

        await probePath1Workers(cfg, { force: true });
        assert.equal(backendCalls, 2);
        assert.equal(directCalls, 4);
      },
    );
  });
});
