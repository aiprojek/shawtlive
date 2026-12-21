import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isBlockedTarget,
  isValidPublicPort,
  normalizeMountpoint,
  normalizeWorkerHttpUrl,
  normalizeWorkerWsUrl,
  parseDevWorkers,
} from '../functions/api/_shared.js';
import {
  formatHostForUrl,
  isBlockedIp,
  publicError,
  safeServerErrorMessage,
  sanitizeHostname,
  sanitizePort,
} from '../src/server/ssrf.ts';

describe('host and port validation parity', () => {
  it('blocks private, loopback, metadata, and link-local IP addresses', () => {
    const blockedIps = [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.1.10',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      '::ffff:127.0.0.1',
      'fe80::1',
      'fc00::1',
    ];
    for (const ip of blockedIps) {
      assert.equal(isBlockedIp(ip), true, `Node guard should block ${ip}`);
      assert.equal(isBlockedTarget(ip), true, `Pages guard should block ${ip}`);
    }

    assert.equal(isBlockedIp('8.8.8.8'), false);
    assert.equal(isBlockedTarget('8.8.8.8'), false);
    assert.equal(isBlockedTarget('stream.example.com'), false);
  });

  it('rejects ambiguous hostnames and internal suffixes', () => {
    for (const host of ['localhost', 'metadata.google.internal', 'router.local', '2130706433', '127.1']) {
      assert.throws(() => sanitizeHostname(host));
      assert.equal(isBlockedTarget(host), true, `Pages guard should block ${host}`);
    }
    assert.equal(sanitizeHostname('Radio.Example.COM.'), 'radio.example.com');
  });

  it('blocks non-streaming service ports while allowing radio ports', () => {
    for (const port of [22, 25, 3306, 5432, 6379, 0, 70000]) {
      assert.throws(() => sanitizePort(port));
      assert.equal(isValidPublicPort(port), false);
    }
    assert.equal(sanitizePort(8000), 8000);
    assert.equal(isValidPublicPort(8000), true);
    assert.equal(isValidPublicPort(443), true);
  });

  it('formats IPv6 hosts and hides internal error details', () => {
    assert.equal(formatHostForUrl('2001:db8::1'), '[2001:db8::1]');
    assert.equal(formatHostForUrl('radio.example.com'), 'radio.example.com');
    assert.equal(safeServerErrorMessage(publicError('Pesan aman'), 'Fallback'), 'Pesan aman');
    assert.equal(safeServerErrorMessage(new Error('internal secret'), 'Fallback'), 'Fallback');
  });
});

describe('Cloudflare Pages worker URL helpers', () => {
  it('normalizes worker HTTP and WebSocket URLs consistently', () => {
    assert.equal(normalizeWorkerHttpUrl('wss://w.example.com/ws/'), 'https://w.example.com/ws');
    assert.equal(normalizeWorkerHttpUrl('w.example.com'), 'https://w.example.com');
    assert.equal(normalizeWorkerWsUrl('https://w.example.com/'), 'wss://w.example.com/ws');
    assert.equal(normalizeWorkerWsUrl('http://w.example.com/ws'), 'ws://w.example.com/ws');
    assert.equal(normalizeMountpoint('show'), '/show');
  });

  it('parses dual worker config from env', () => {
    const workers = parseDevWorkers({
      DEV_WORKER_URL: 'https://w1.example.com',
      DEV_WORKER_TOKEN: 't1',
      DEV_WORKER_LABEL: 'Utama 1',
      DEV_WORKER_2_URL: 'https://w2.example.com',
      DEV_WORKER_2_LABEL: 'Utama 2',
    });
    assert.equal(workers.length, 2);
    assert.deepEqual(workers.map((w) => w.index), [0, 1]);
    assert.equal(workers[0].label, 'Utama 1');
    assert.equal(workers[1].label, 'Utama 2');
  });
});
