class ShawtAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 1024;
    this.routing = 'stereo';
    this.captureEnabled = false;
    this.meterEnabled = true;

    // Manual Noise Gate + Soft Noise-Floor Expander (hysteresis + hold + smooth attack/release)
    this.gateEnabled = false;
    this.softExpanderEnabled = false;
    this.gateThresholdLin = Math.pow(10, -48 / 20);
    this.softThresholdLin = Math.pow(10, -54 / 20);
    this.hysteresisRatio = Math.pow(10, -4.5 / 20); // -4.5 dB hysteresis prevents chatter
    this.softFloorGain = 0.18; // -15 dB gentle attenuation when idle
    this.hardFloorGain = 0.002; // -54 dB attenuation for manual gate

    this.detEnv = 0;
    this.detAttackCoeff = Math.exp(-1 / (sampleRate * 0.002)); // 2 ms fast peak catch
    this.detDecayCoeff = Math.exp(-1 / (sampleRate * 0.045)); // 45 ms smooth detector decay

    this.gateOpen = true;
    this.gateHoldRemaining = 0;
    this.gateEnv = 1;
    this.gateHoldSamples = Math.round(sampleRate * 0.18); // 180 ms hold
    this.softHoldSamples = Math.round(sampleRate * 0.22); // 220 ms hold
    this.gateAttackCoeff = Math.exp(-1 / (sampleRate * 0.006)); // 6 ms attack
    this.gateReleaseCoeff = Math.exp(-1 / (sampleRate * 0.16)); // 160 ms release
    this.softAttackCoeff = Math.exp(-1 / (sampleRate * 0.004)); // 4 ms attack
    this.softReleaseCoeff = Math.exp(-1 / (sampleRate * 0.24)); // 240 ms release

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
        if (typeof msg.softExpanderEnabled === 'boolean') {
          this.softExpanderEnabled = msg.softExpanderEnabled;
        }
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

    const routing = this.routing;
    const gateEnabled = this.gateEnabled;
    const softExpanderEnabled = !gateEnabled && this.softExpanderEnabled;
    const activeDynamics = gateEnabled || softExpanderEnabled;
    const meterEnabled = this.meterEnabled;
    const captureEnabled = this.captureEnabled;

    const detAttack = this.detAttackCoeff;
    const detDecay = this.detDecayCoeff;
    const openThr = gateEnabled ? this.gateThresholdLin : this.softThresholdLin;
    const closeThr = openThr * this.hysteresisRatio;
    const holdSamples = gateEnabled ? this.gateHoldSamples : this.softHoldSamples;
    const floorGain = gateEnabled ? this.hardFloorGain : this.softFloorGain;
    const attackCoeff = gateEnabled ? this.gateAttackCoeff : this.softAttackCoeff;
    const releaseCoeff = gateEnabled ? this.gateReleaseCoeff : this.softReleaseCoeff;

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

      if (activeDynamics) {
        const mag = Math.max(Math.abs(l), Math.abs(r));
        const detCoeff = mag > this.detEnv ? detAttack : detDecay;
        this.detEnv = mag + detCoeff * (this.detEnv - mag);

        if (this.detEnv >= openThr) {
          this.gateOpen = true;
          this.gateHoldRemaining = holdSamples;
        } else if (this.gateOpen) {
          if (this.detEnv >= closeThr) {
            this.gateHoldRemaining = holdSamples;
          } else if (this.gateHoldRemaining > 0) {
            this.gateHoldRemaining -= 1;
          } else {
            this.gateOpen = false;
          }
        }

        const target = this.gateOpen ? 1 : floorGain;
        const envCoeff = target > this.gateEnv ? attackCoeff : releaseCoeff;
        this.gateEnv = target + envCoeff * (this.gateEnv - target);
        l *= this.gateEnv;
        r *= this.gateEnv;
      } else if (this.gateEnv < 0.9999) {
        this.gateOpen = true;
        this.gateEnv = 1 + this.softAttackCoeff * (this.gateEnv - 1);
        l *= this.gateEnv;
        r *= this.gateEnv;
      } else {
        this.gateOpen = true;
        this.gateEnv = 1;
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
