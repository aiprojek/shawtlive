class ShawtAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 1024;
    this.routing = 'stereo';
    this.captureEnabled = false;
    this.meterEnabled = true;
    this.gateEnabled = false;
    this.gateThresholdLin = Math.pow(10, -48 / 20);
    this.gateEnv = 1;
    this.attackCoeff = Math.exp(-1 / (sampleRate * 0.005));
    this.releaseCoeff = Math.exp(-1 / (sampleRate * 0.14));

    this.pool = [];
    this.bufL = new Float32Array(this.bufferSize);
    this.bufR = new Float32Array(this.bufferSize);
    this.writeOffset = 0;

    this.meterFrames = 0;
    this.meterIntervalFrames = Math.max(128, Math.round(sampleRate / 30));
    this.peakL = 0;
    this.peakR = 0;
    this.sumSqL = 0;
    this.sumSqR = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'recycle') {
        if (
          this.pool.length < 8 &&
          msg.left instanceof Float32Array &&
          msg.right instanceof Float32Array &&
          msg.left.length === this.bufferSize &&
          msg.right.length === this.bufferSize &&
          msg.left.buffer !== msg.right.buffer &&
          msg.left.byteLength > 0 &&
          msg.right.byteLength > 0
        ) {
          this.pool.push([msg.left, msg.right]);
        }
        return;
      }

      if (msg.type === 'flush') {
        this.flushPartial();
        this.port.postMessage({ type: 'flushed' });
        return;
      }

      if (msg.type === 'config') {
        if (typeof msg.bufferSize === 'number' && Number.isFinite(msg.bufferSize)) {
          const nextSize = Math.max(256, Math.min(4096, Math.round(msg.bufferSize)));
          if (nextSize !== this.bufferSize) {
            if (this.captureEnabled && this.writeOffset > 0) this.flushPartial();
            this.bufferSize = nextSize;
            this.pool = [];
            this.bufL = new Float32Array(nextSize);
            this.bufR = new Float32Array(nextSize);
            this.writeOffset = 0;
          }
        }
        if (typeof msg.routing === 'string') this.routing = msg.routing;
        if (typeof msg.captureEnabled === 'boolean') {
          const wasEnabled = this.captureEnabled;
          if (wasEnabled && !msg.captureEnabled && this.writeOffset > 0) {
            this.flushPartial();
          }
          this.captureEnabled = msg.captureEnabled;
          if (!this.captureEnabled) {
            this.writeOffset = 0;
            if (msg.ackFlush) this.port.postMessage({ type: 'flushed' });
          }
        }
        if (typeof msg.meterEnabled === 'boolean') {
          this.meterEnabled = msg.meterEnabled;
          if (!this.meterEnabled) {
            this.peakL = 0;
            this.peakR = 0;
            this.sumSqL = 0;
            this.sumSqR = 0;
            this.meterFrames = 0;
          }
        }
        if (typeof msg.gateEnabled === 'boolean') this.gateEnabled = msg.gateEnabled;
        if (typeof msg.gateThresholdDb === 'number' && Number.isFinite(msg.gateThresholdDb)) {
          this.gateThresholdLin = Math.pow(10, msg.gateThresholdDb / 20);
        }
      }
    };
  }

  flushPartial() {
    if (this.writeOffset <= 0) return;
    const leftCopy = this.bufL.slice(0, this.writeOffset);
    const rightCopy = this.bufR.slice(0, this.writeOffset);
    this.writeOffset = 0;
    this.port.postMessage(
      { type: 'pcm', left: leftCopy, right: rightCopy },
      [leftCopy.buffer, rightCopy.buffer],
    );
  }

  acquirePair() {
    while (this.pool.length > 0) {
      const pair = this.pool.pop();
      if (pair[0].length === this.bufferSize && pair[1].length === this.bufferSize) {
        return pair;
      }
    }
    return [new Float32Array(this.bufferSize), new Float32Array(this.bufferSize)];
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    const frameCount = output && output[0] ? output[0].length : 128;

    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;
    const outL = output && output[0] ? output[0] : null;
    const outR = output && output[1] ? output[1] : null;

    const attackCoeff = this.attackCoeff;
    const releaseCoeff = this.releaseCoeff;
    const routing = this.routing;
    const gateEnabled = this.gateEnabled;
    const meterEnabled = this.meterEnabled;
    const captureEnabled = this.captureEnabled;

    if (captureEnabled && (this.bufL.length !== this.bufferSize || this.bufR.length !== this.bufferSize)) {
      const pair = this.acquirePair();
      this.bufL = pair[0];
      this.bufR = pair[1];
      this.writeOffset = 0;
    }

    for (let i = 0; i < frameCount; i++) {
      const rawL = inL ? inL[i] : 0;
      const rawR = inR ? inR[i] : 0;

      let l = rawL;
      let r = rawR;
      if (routing === 'mono') {
        const m = 0.5 * (rawL + rawR);
        l = m;
        r = m;
      } else if (routing === 'left') {
        l = rawL;
        r = rawL;
      } else if (routing === 'right') {
        l = rawR;
        r = rawR;
      } else if (routing === 'swap') {
        l = rawR;
        r = rawL;
      }

      if (gateEnabled) {
        const mag = Math.max(Math.abs(l), Math.abs(r));
        const target = mag >= this.gateThresholdLin ? 1 : 0.015;
        const coeff = target > this.gateEnv ? attackCoeff : releaseCoeff;
        this.gateEnv = target + coeff * (this.gateEnv - target);
        l *= this.gateEnv;
        r *= this.gateEnv;
      }

      if (outL) outL[i] = l;
      if (outR) outR[i] = r;

      if (meterEnabled) {
        const absL = Math.abs(l);
        const absR = Math.abs(r);
        if (absL > this.peakL) this.peakL = absL;
        if (absR > this.peakR) this.peakR = absR;
        this.sumSqL += l * l;
        this.sumSqR += r * r;
        this.meterFrames += 1;
      }

      if (captureEnabled) {
        this.bufL[this.writeOffset] = l;
        this.bufR[this.writeOffset] = r;
        this.writeOffset += 1;
        if (this.writeOffset >= this.bufferSize) {
          const leftCopy = this.bufL;
          const rightCopy = this.bufR;
          this.port.postMessage(
            { type: 'pcm', left: leftCopy, right: rightCopy },
            [leftCopy.buffer, rightCopy.buffer],
          );
          const nextPair = this.acquirePair();
          this.bufL = nextPair[0];
          this.bufR = nextPair[1];
          this.writeOffset = 0;
        }
      }
    }

    if (meterEnabled && this.meterFrames >= this.meterIntervalFrames) {
      const rmsL = Math.sqrt(this.sumSqL / this.meterFrames);
      const rmsR = Math.sqrt(this.sumSqR / this.meterFrames);
      this.port.postMessage({
        type: 'meter',
        peakL: this.peakL,
        peakR: this.peakR,
        rmsL,
        rmsR,
      });
      this.peakL = 0;
      this.peakR = 0;
      this.sumSqL = 0;
      this.sumSqR = 0;
      this.meterFrames = 0;
    }

    return true;
  }
}

registerProcessor('shawt-audio-processor', ShawtAudioProcessor);
