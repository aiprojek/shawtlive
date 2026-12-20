import { Mp3Encoder } from '@breezystack/lamejs';

interface InitMsg {
  type: 'init';
  format: 'mp3' | 'pcm-s16le';
  inputSampleRate: number;
  targetSampleRate: number;
  channels: 1 | 2;
  bitrate: number;
  batchMs?: number;
  pingIntervalMs?: number;
}

interface PcmMsg {
  type: 'pcm';
  left: Float32Array;
  right: Float32Array;
}

interface FlushMsg {
  type: 'flush';
}

type WorkerInput = InitMsg | PcmMsg | FlushMsg;

/**
 * Stateful phase-continuous cubic Hermite (Catmull-Rom) resampler with a
 * 2nd-order Butterworth anti-aliasing low-pass filter when downsampling.
 */
class ChannelResampler {
  private fromRate = 48000;
  private toRate = 48000;
  private ratio = 1;
  private phase = 1;
  private h0 = 0;
  private h1 = 0;
  private h2 = 0;

  private useLowpass = false;
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;
  private scratch = new Float32Array(0);

  reset(fromRate: number, toRate: number): void {
    this.fromRate = fromRate;
    this.toRate = toRate;
    this.ratio = fromRate / toRate;
    this.phase = 1;
    this.h0 = 0;
    this.h1 = 0;
    this.h2 = 0;
    this.z1 = 0;
    this.z2 = 0;

    if (fromRate > toRate * 1.001) {
      this.useLowpass = true;
      const fc = Math.min(0.45 * toRate, 0.48 * fromRate);
      const w0 = (2 * Math.PI * fc) / fromRate;
      const cosW = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
      const a0 = 1 + alpha;
      this.b0 = ((1 - cosW) * 0.5) / a0;
      this.b1 = (1 - cosW) / a0;
      this.b2 = this.b0;
      this.a1 = (-2 * cosW) / a0;
      this.a2 = (1 - alpha) / a0;
    } else {
      this.useLowpass = false;
    }
  }

  process(src: Float32Array): Float32Array {
    const n = src.length;
    if (n === 0 || this.fromRate === this.toRate) return src;

    const extLen = n + 3;
    if (this.scratch.length < extLen) {
      this.scratch = new Float32Array(extLen);
    }
    const ext = this.scratch;
    ext[0] = this.h0;
    ext[1] = this.h1;
    ext[2] = this.h2;

    if (this.useLowpass) {
      const { b0, b1, b2, a1, a2 } = this;
      let z1 = this.z1;
      let z2 = this.z2;
      for (let i = 0; i < n; i++) {
        const x = src[i];
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        ext[i + 3] = y;
      }
      this.z1 = z1;
      this.z2 = z2;
    } else {
      ext.set(src, 3);
    }

    const ratio = this.ratio;
    const limit = n + 1;
    let p = this.phase;
    const maxOut = p < limit ? Math.ceil((limit - p) / ratio) + 1 : 0;
    const out = new Float32Array(maxOut);
    let outIdx = 0;

    while (p < limit && outIdx < maxOut) {
      const idx = Math.floor(p);
      const t = p - idx;
      const y0 = ext[idx - 1];
      const y1 = ext[idx];
      const y2 = ext[idx + 1];
      const y3 = ext[idx + 2];
      const c1 = 0.5 * (y2 - y0);
      const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
      const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
      out[outIdx++] = ((c3 * t + c2) * t + c1) * t + y1;
      p += ratio;
    }

    this.phase = p - n;
    this.h0 = ext[extLen - 3];
    this.h1 = ext[extLen - 2];
    this.h2 = ext[extLen - 1];

    return outIdx === maxOut ? out : out.subarray(0, outIdx);
  }
}

let encoder: Mp3Encoder | null = null;
let format: 'mp3' | 'pcm-s16le' = 'mp3';
let inputRate = 48000;
let targetRate = 44100;
let channels: 1 | 2 = 2;
const resamplerL = new ChannelResampler();
const resamplerR = new ChannelResampler();
let monoScratch = new Float32Array(0);
let flushTickTimer: ReturnType<typeof setInterval> | null = null;
let pingTickTimer: ReturnType<typeof setInterval> | null = null;

function clearWorkerTimers(): void {
  if (flushTickTimer !== null) {
    clearInterval(flushTickTimer);
    flushTickTimer = null;
  }
  if (pingTickTimer !== null) {
    clearInterval(pingTickTimer);
    pingTickTimer = null;
  }
}

function floatToInt16(src: Float32Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const s = Math.max(-1, Math.min(1, src[i]));
    out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
  return out;
}

const workerScope = self as unknown as {
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<WorkerInput>) => void) | null;
};

const MP3_BLOCK_SIZE = 576;
const VALID_MP3_SAMPLE_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000] as const;

function normalizeMp3SampleRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 44100;
  if (rate === 88200 || rate === 176400) return 44100;
  if (rate >= 48000) return 48000;
  let best: number = VALID_MP3_SAMPLE_RATES[0];
  let bestDiff = Math.abs(rate - best);
  for (const r of VALID_MP3_SAMPLE_RATES) {
    const diff = Math.abs(rate - r);
    if (diff < bestDiff) {
      best = r;
      bestDiff = diff;
    }
  }
  return best;
}

function normalizeMp3Bitrate(bitrate: number): number {
  if (!Number.isFinite(bitrate) || bitrate < 8) return 128;
  return Math.min(320, Math.round(bitrate));
}

function postChunk(data: Int8Array | Uint8Array): void {
  if (data.byteLength === 0) return;
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const copy = new Uint8Array(data.byteLength);
  copy.set(bytes);
  workerScope.postMessage({ type: 'chunk', data: copy.buffer }, [copy.buffer]);
}

/**
 * Feed @breezystack/lamejs in <= 576-sample chunks (the MPEG-2/2.5 frame size).
 * Larger chunks (e.g. 2048/4096) trigger an internal resample offset bug in lamejs
 * whenever it auto-downsamples (e.g. 44.1 kHz stereo at 64/96 kbps or 48 kHz at
 * 96/112 kbps), producing valid MP3 frames containing pure silence.
 */
function encodeMp3Blocks(enc: Mp3Encoder, left: Int16Array, right?: Int16Array): void {
  const len = left.length;
  if (len <= MP3_BLOCK_SIZE) {
    postChunk(right ? enc.encodeBuffer(left, right) : enc.encodeBuffer(left));
    return;
  }

  const parts: Uint8Array[] = [];
  let totalBytes = 0;
  for (let offset = 0; offset < len; offset += MP3_BLOCK_SIZE) {
    const end = Math.min(offset + MP3_BLOCK_SIZE, len);
    const lSlice = left.subarray(offset, end);
    const raw = right
      ? enc.encodeBuffer(lSlice, right.subarray(offset, end))
      : enc.encodeBuffer(lSlice);
    if (raw.byteLength > 0) {
      parts.push(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
      totalBytes += raw.byteLength;
    }
  }

  if (totalBytes === 0) return;
  if (parts.length === 1) {
    postChunk(parts[0]);
    return;
  }

  const merged = new Uint8Array(totalBytes);
  let pos = 0;
  for (const part of parts) {
    merged.set(part, pos);
    pos += part.byteLength;
  }
  workerScope.postMessage({ type: 'chunk', data: merged.buffer }, [merged.buffer]);
}

function recycleBuffers(left: Float32Array, right: Float32Array): void {
  const transfers: Transferable[] = [];
  if (left.buffer && left.byteLength > 0) transfers.push(left.buffer);
  if (right.buffer && right.byteLength > 0 && right.buffer !== left.buffer) {
    transfers.push(right.buffer);
  }
  if (transfers.length > 0) {
    workerScope.postMessage({ type: 'recycle', left, right }, transfers);
  }
}

workerScope.onmessage = (event: MessageEvent<WorkerInput>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'init') {
    clearWorkerTimers();
    format = msg.format;
    inputRate = Number.isFinite(msg.inputSampleRate) && msg.inputSampleRate > 0 ? msg.inputSampleRate : 44100;
    const requestedTarget = Number.isFinite(msg.targetSampleRate) && msg.targetSampleRate > 0 ? msg.targetSampleRate : inputRate;
    targetRate = format === 'mp3' ? normalizeMp3SampleRate(requestedTarget) : requestedTarget;
    channels = msg.channels === 1 ? 1 : 2;
    resamplerL.reset(inputRate, targetRate);
    resamplerR.reset(inputRate, targetRate);
    encoder = null;
    if (format === 'mp3') {
      try {
        encoder = new Mp3Encoder(channels, targetRate, normalizeMp3Bitrate(msg.bitrate));
      } catch (err) {
        workerScope.postMessage({
          type: 'error',
          message: err instanceof Error ? err.message : 'Gagal menginisialisasi encoder MP3.',
        });
        return;
      }
    }
    if (typeof msg.batchMs === 'number' && msg.batchMs > 0) {
      flushTickTimer = setInterval(() => {
        workerScope.postMessage({ type: 'flushTick' });
      }, Math.max(40, Math.min(2000, msg.batchMs)));
    }
    if (typeof msg.pingIntervalMs === 'number' && msg.pingIntervalMs > 0) {
      pingTickTimer = setInterval(() => {
        workerScope.postMessage({ type: 'pingTick' });
      }, Math.max(2000, Math.min(30_000, msg.pingIntervalMs)));
    }
    workerScope.postMessage({ type: 'ready' });
    return;
  }

  if (msg.type === 'pcm') {
    try {
      let resL: Float32Array;
      let resR: Float32Array;

      if (channels === 1) {
        let monoIn: Float32Array;
        if (msg.right && msg.right !== msg.left) {
          const len = msg.left.length;
          if (monoScratch.length < len) monoScratch = new Float32Array(len);
          const mix = monoScratch.subarray(0, len);
          for (let i = 0; i < len; i++) {
            mix[i] = 0.5 * (msg.left[i] + (msg.right[i] ?? 0));
          }
          monoIn = mix;
        } else {
          monoIn = msg.left;
        }
        resL = resamplerL.process(monoIn);
        resR = resL;
      } else {
        resL = resamplerL.process(msg.left);
        resR = resamplerR.process(msg.right);
      }

      if (resL.length > 0) {
        const i16L = floatToInt16(resL);

        if (format === 'mp3' && encoder) {
          if (channels === 1) {
            encodeMp3Blocks(encoder, i16L);
          } else {
            const i16R = floatToInt16(resR);
            encodeMp3Blocks(encoder, i16L, i16R);
          }
        } else if (format === 'pcm-s16le') {
          if (channels === 1) {
            workerScope.postMessage({ type: 'chunk', data: i16L.buffer }, [i16L.buffer]);
          } else {
            const i16R = floatToInt16(resR);
            const interleaved = new Int16Array(i16L.length * 2);
            for (let i = 0; i < i16L.length; i++) {
              interleaved[i * 2] = i16L[i];
              interleaved[i * 2 + 1] = i16R[i] ?? 0;
            }
            workerScope.postMessage({ type: 'chunk', data: interleaved.buffer }, [interleaved.buffer]);
          }
        }
      }
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal mengodekan audio MP3.',
      });
    } finally {
      recycleBuffers(msg.left, msg.right);
    }
    return;
  }

  if (msg.type === 'flush') {
    clearWorkerTimers();
    try {
      if (format === 'mp3' && encoder) {
        postChunk(encoder.flush());
      }
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menyelesaikan buffer MP3.',
      });
    } finally {
      workerScope.postMessage({ type: 'flushed' });
    }
  }
};
