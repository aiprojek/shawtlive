import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIcecastHandshake,
  buildShoutcastPasswordLine,
  clampEncoding,
  cleanHeaderValue,
  codecMimeType,
  explainUpstreamError,
  normalizeMountpoint,
} from '../src/server/icy.ts';

describe('src/server/icy helpers', () => {
  it('normalizes mountpoints safely', () => {
    assert.equal(normalizeMountpoint(''), '/stream');
    assert.equal(normalizeMountpoint('live'), '/live');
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
    assert.doesNotMatch(src, /Expect: 100-continue/);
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
  });

  it('explains common upstream rejection lines', () => {
    assert.match(explainUpstreamError('radioco', 'HTTP/1.1 401 Unauthorized'), /Live Event/i);
    assert.match(explainUpstreamError('icecast', 'HTTP/1.0 403 Forbidden'), /403/);
    assert.match(explainUpstreamError('icecast', 'HTTP/1.0 404 Not Found'), /404/);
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
});
