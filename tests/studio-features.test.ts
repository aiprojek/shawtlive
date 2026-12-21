import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BroadcastSessionRecord } from '../src/types/broadcast.ts';
import {
  csvCell,
  exportBroadcastSessionsCsv,
  exportBroadcastSessionsTxt,
  formatCountdown,
  stopReasonLabel,
} from '../src/utils/broadcastHistory.ts';
import {
  estimateLufsFromStereoRms,
  evaluateMicCheck,
  formatLufs,
  lufsToMeterNorm,
} from '../src/utils/loudness.ts';

describe('src/utils/loudness helpers', () => {
  it('estimates stereo LUFS accurately from dBFS RMS levels', () => {
    assert.equal(estimateLufsFromStereoRms(-96, -96), -70);
    const lufs = estimateLufsFromStereoRms(-14, -14);
    assert.ok(lufs > -15.2 && lufs < -14.2, `Expected ~-14.7 LUFS, got ${lufs}`);
    assert.equal(formatLufs(-70), '—');
    assert.equal(formatLufs(-15.2), '-15.2');
    assert.equal(lufsToMeterNorm(-42), 0);
    assert.equal(lufsToMeterNorm(0), 1);
  });

  it('evaluates mic check states with actionable gain deltas', () => {
    const noSig = evaluateMicCheck(
      { avgLufs: -70, peakDb: -90, clipCount: 0, noiseFloorDb: -70, sampleCount: 0 },
      'radio',
    );
    assert.equal(noSig.status, 'no-signal');

    const ideal = evaluateMicCheck(
      { avgLufs: -14.5, peakDb: -3, clipCount: 0, noiseFloorDb: -60, sampleCount: 40 },
      'radio',
    );
    assert.equal(ideal.status, 'ideal');
    assert.equal(ideal.suggestedGainDeltaDb, 0);

    const quiet = evaluateMicCheck(
      { avgLufs: -24, peakDb: -12, clipCount: 0, noiseFloorDb: -44, sampleCount: 40 },
      'podcast',
    );
    assert.equal(quiet.status, 'too-quiet');
    assert.ok(quiet.suggestedGainDeltaDb > 0);
    assert.match(quiet.advice, /Noise Gate/i);

    const loud = evaluateMicCheck(
      { avgLufs: -11, peakDb: -0.2, clipCount: 2, noiseFloorDb: -55, sampleCount: 40 },
      'radio',
    );
    assert.equal(loud.status, 'too-loud');
    assert.ok(loud.suggestedGainDeltaDb < 0);
  });
});

describe('src/utils/broadcastHistory helpers', () => {
  const sample: BroadcastSessionRecord = {
    id: 'sess-1',
    startedAt: Date.UTC(2026, 11, 21, 10, 0, 0),
    endedAt: Date.UTC(2026, 11, 21, 10, 30, 0),
    durationSec: 1800,
    serverName: 'Radio, "Utama"',
    protocol: 'icecast',
    bitrate: 64,
    peakListeners: 42,
    avgListeners: 28.5,
    listenerSamples: 10,
    songChanges: [
      { at: Date.UTC(2026, 11, 21, 10, 5, 0), title: '=SUM(1,2) Lagu Uji' },
    ],
    reconnectCount: 1,
    bytesSent: 14_400_000,
    stopReason: 'timer',
  };

  it('formats countdown timers concisely', () => {
    assert.equal(formatCountdown(0), '00:00');
    assert.equal(formatCountdown(75), '01:15');
    assert.equal(formatCountdown(3661), '01:01:01');
  });

  it('escapes CSV cells and prevents spreadsheet formula injection', () => {
    assert.equal(csvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(csvCell('Radio, "Utama"'), '"Radio, ""Utama"""');
    assert.equal(stopReasonLabel('timer'), 'Timer selesai');
  });

  it('exports UTF-8 CSV and readable TXT summaries', () => {
    const csv = exportBroadcastSessionsCsv([sample]);
    assert.ok(csv.startsWith('\uFEFFID,'));
    assert.match(csv, /"Radio, ""Utama"""/);
    assert.match(csv, /'=SUM\(1,2\) Lagu Uji/);
    assert.match(csv, /Timer selesai/);

    const txt = exportBroadcastSessionsTxt([sample]);
    assert.match(txt, /RIWAYAT LOG SIARAN SHAWTLIVE/);
    assert.match(txt, /42/);
    assert.match(txt, /Timer selesai/);
    assert.match(txt, /Lagu Uji/);
  });
});
