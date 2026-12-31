import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIcecastHandshake,
  buildShoutcastHeaders,
  buildShoutcastPasswordLine,
  clampEncoding,
  cleanHeaderValue,
  codecMimeType,
  explainShoutcastRejection,
  explainUpstreamError,
  extractFinalHttpStatusLine,
  isIcecastSuccessStatusLine,
  isRootMountpoint,
  normalizeMountpoint,
  parseListenerCount,
  shouldFallbackIcecastPutToSource,
} from '../src/server/icy.ts';

describe('src/server/icy helpers', () => {
  it('normalizes mountpoints safely', () => {
    assert.equal(normalizeMountpoint(''), '/stream');
    assert.equal(normalizeMountpoint('live'), '/live');
    assert.equal(normalizeMountpoint('//live'), '/live');
    assert.equal(normalizeMountpoint('/radio show\r\n'), '/radioshow');
  });

  it('strips control newlines from headers', () => {
    assert.equal(cleanHeaderValue('Station\r\nX-Inject: 1'), 'Station X-Inject: 1');
  });

  it('returns expected MIME types per codec', () => {
    assert.equal(codecMimeType('mp3'), 'audio/mpeg');
    assert.equal(codecMimeType('aac'), 'audio/aacp');
    assert.equal(codecMimeType('ogg'), 'application/ogg');
    assert.equal(codecMimeType('opus'), 'application/ogg');
    assert.equal(codecMimeType('flac'), 'application/ogg');
  });

  it('builds Icecast PUT and SOURCE handshakes with sanitized metadata', () => {
    const payload = {
      host: 'radio.example.com',
      port: 8000,
      protocol: 'icecast' as const,
      mountpoint: 'live',
      username: 'source',
      password: 'secret',
      streamInfo: {
        name: 'ShawtLive\r\nTest',
        genre: 'Pop',
        isPublic: true,
      },
      encoding: {
        mode: 'client-mp3' as const,
        codec: 'mp3' as const,
        sampleRate: 44100,
        channels: 1 as const,
        bitrate: 64,
      },
    };

    const put = buildIcecastHandshake(payload, 'PUT');
    assert.match(put, /^PUT \/live HTTP\/1\.1\r\n/);
    assert.match(put, /Expect: 100-continue\r\n/);
    assert.match(put, /ice-name: ShawtLive Test\r\n/);
    assert.match(put, /ice-public: 1\r\n/);
    assert.match(put, /ice-audio-info: bitrate=64;channels=1;samplerate=44100\r\n/);

    const src = buildIcecastHandshake(payload, 'SOURCE');
    assert.match(src, /^SOURCE \/live HTTP\/1\.0\r\n/);
    assert.match(src, /Host: radio\.example\.com:8000\r\n/);
    assert.doesNotMatch(src, /Expect: 100-continue/);

    const rootPut = buildIcecastHandshake({ ...payload, mountpoint: '/' }, 'PUT');
    assert.match(rootPut, /^PUT \/ HTTP\/1\.1\r\n/);
    const rootSrc = buildIcecastHandshake({ ...payload, mountpoint: '/' }, 'SOURCE');
    assert.match(rootSrc, /^SOURCE \/ HTTP\/1\.0\r\n/);

    const ice1 = buildIcecastHandshake(payload, 'ICE1');
    assert.match(ice1, /^SOURCE \/live ICE\/1\.0\r\n/);
    assert.match(ice1, /Host: radio\.example\.com:8000\r\n/);
    assert.doesNotMatch(ice1, /Expect: 100-continue/);
  });

  it('ignores "source" username and appends SID on SHOUTcast v2', () => {
    const base = {
      host: 'sc.example.com',
      port: 8000,
      protocol: 'shoutcast2' as const,
      username: 'source',
      password: 'pw',
      shoutcastSid: 2,
      encoding: {
        mode: 'client-mp3' as const,
        codec: 'mp3' as const,
        sampleRate: 44100,
        channels: 2 as const,
        bitrate: 128,
      },
    };

    assert.equal(buildShoutcastPasswordLine(base), 'pw:#2\r\n');
    assert.equal(buildShoutcastPasswordLine({ ...base, username: 'dj1' }), 'dj1:pw:#2\r\n');
    assert.equal(buildShoutcastPasswordLine({ ...base, protocol: 'shoutcast1', username: 'dj1' }), 'pw\r\n');
    const scHeaders = buildShoutcastHeaders(base);
    assert.doesNotMatch(scHeaders, /shawtlive\.local/i);
  });

  it('detects root mountpoint "/" and parses final HTTP/ICY status lines safely', () => {
    assert.equal(isRootMountpoint('/'), true);
    assert.equal(isRootMountpoint(' / '), true);
    assert.equal(isRootMountpoint('//'), true);
    assert.equal(isRootMountpoint('///'), true);
    assert.equal(isRootMountpoint(''), false);
    assert.equal(isRootMountpoint('/stream'), false);
    assert.equal(isRootMountpoint('live'), false);

    assert.equal(
      extractFinalHttpStatusLine('HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 401 Unauthorized\r\n\r\n'),
      'HTTP/1.1 401 Unauthorized',
    );
    assert.equal(
      extractFinalHttpStatusLine('ICY 200 OK\r\n\r\n'),
      'ICY 200 OK',
    );
    assert.equal(
      extractFinalHttpStatusLine('ICE/1.0 200 OK\r\n\r\n'),
      'ICE/1.0 200 OK',
    );
    assert.equal(isIcecastSuccessStatusLine('ICY 200 OK'), true);
    assert.equal(isIcecastSuccessStatusLine('ICE/1.0 200 OK'), true);
    assert.equal(isIcecastSuccessStatusLine('HTTP/1.1 100 Continue'), true);
    assert.equal(isIcecastSuccessStatusLine('HTTP/1.1 401 Unauthorized'), false);
    assert.equal(
      extractFinalHttpStatusLine('HTTP/1.1 100 Continue\r\n\r\n'),
      'HTTP/1.1 100 Continue',
    );
    assert.equal(extractFinalHttpStatusLine(''), '');
  });

  it('falls back from Icecast PUT to SOURCE on empty/non-HTTP/method/header errors only', () => {
    assert.equal(shouldFallbackIcecastPutToSource(''), true);
    assert.equal(shouldFallbackIcecastPutToSource('BADVERB'), true);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 400 Bad Request'), true);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 405 Method Not Allowed'), true);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 411 Length Required'), true);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 417 Expectation Failed'), true);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 501 Not Implemented'), true);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 401 Unauthorized'), false);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 403 Forbidden'), false);
    assert.equal(shouldFallbackIcecastPutToSource('HTTP/1.1 404 Not Found'), false);
  });

  it('explains common Icecast, Radio.co, and SHOUTcast rejection lines', () => {
    assert.match(explainUpstreamError('radioco', 'HTTP/1.1 401 Unauthorized'), /Live Event/i);
    assert.match(explainUpstreamError('icecast', 'HTTP/1.0 403 Forbidden'), /403/);
    assert.match(explainUpstreamError('icecast', 'HTTP/1.0 404 Not Found'), /404/);
    assert.match(
      explainUpstreamError('icecast', 'HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 401 Unauthorized', {
        method: 'PUT',
        tls: false,
      }),
      /401.*PUT.*non-TLS.*Unauthorized/i,
    );
    assert.match(
      explainUpstreamError('icecast', 'ICE/1.0 401 Unauthorized', {
        method: 'ICE1',
        tls: false,
      }),
      /401.*SOURCE ICE\/1\.0.*non-TLS/i,
    );
    assert.match(
      explainUpstreamError('icecast', '', { triedFallback: true, method: 'SOURCE', tls: false }),
      /PUT → SOURCE.*non-TLS.*SSL\/TLS.*mountpoint/i,
    );
    assert.match(
      explainUpstreamError('icecast', '', { triedFallback: true, method: 'PUT', tls: false }),
      /SOURCE → PUT.*non-TLS.*SHOUTcast/i,
    );
    assert.match(
      explainUpstreamError('icecast', '', {
        triedFallback: true,
        fallbackFrom: 'ICE1',
        method: 'PUT',
        tls: false,
      }),
      /SOURCE ICE\/1\.0 → PUT/i,
    );
    assert.match(
      explainUpstreamError('radioco', '', { triedFallback: true, method: 'SOURCE', tls: true }),
      /Radio\.co.*PUT → SOURCE.*TLS/i,
    );
    assert.match(explainShoutcastRejection('Stream already connected'), /dipakai penyiar lain/i);
    assert.match(explainShoutcastRejection('Server full'), /penuh/i);
    assert.match(explainShoutcastRejection('Invalid password'), /kredensial/i);
  });

  it('clamps encoding options and enforces Vorbis max >= min', () => {
    const enc = clampEncoding({
      codec: 'ogg',
      sampleRate: 99999,
      channels: 1,
      bitrate: 777,
      vorbisMinBitrate: 128,
      vorbisMaxBitrate: 64,
    });
    assert.equal(enc.codec, 'ogg');
    assert.equal(enc.sampleRate, 44100);
    assert.equal(enc.channels, 1);
    assert.equal(enc.bitrate, 128);
    assert.equal(enc.vorbisMinBitrate, 128);
    assert.equal(enc.vorbisMaxBitrate, 128);
  });

  it('matches exact mountpoint pathname and parses numeric string listener counts', () => {
    const json = JSON.stringify({
      icestats: {
        source: [
          { listenurl: 'http://host:8000/my/live', listeners: 99 },
          { listenurl: 'http://host:8000/live', listeners: '7' },
        ],
      },
    });
    assert.equal(parseListenerCount('icecast', json, '/live'), 7);
    assert.equal(parseListenerCount('icecast', json, '/missing'), null);
    assert.equal(parseListenerCount('shoutcast2', '<SHOUTCASTSERVER><CURRENTLISTENERS>18</CURRENTLISTENERS></SHOUTCASTSERVER>'), 18);
  });
});
