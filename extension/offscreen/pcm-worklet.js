class EchoBridgePcmWorklet extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetSampleRate = options.processorOptions?.targetSampleRate || 16000;
    this.frameSamples = options.processorOptions?.frameSamples || 3200;
    this.sourceSampleRate = sampleRate;
    this.ratio = this.sourceSampleRate / this.targetSampleRate;
    this.sourceCursor = 0;
    this.pending = [];
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || input.length === 0) {
      return true;
    }

    const downsampled = [];
    while (this.sourceCursor < input.length) {
      const index = Math.floor(this.sourceCursor);
      downsampled.push(input[index]);
      this.sourceCursor += this.ratio;
    }
    this.sourceCursor -= input.length;

    for (const sample of downsampled) {
      const clamped = Math.max(-1, Math.min(1, sample));
      this.pending.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
    }

    while (this.pending.length >= this.frameSamples) {
      const frame = this.pending.splice(0, this.frameSamples);
      const buffer = new ArrayBuffer(frame.length * 2);
      const view = new DataView(buffer);
      for (let i = 0; i < frame.length; i += 1) {
        view.setInt16(i * 2, frame[i], true);
      }
      this.port.postMessage(buffer, [buffer]);
    }

    return true;
  }
}

registerProcessor("echobridge-pcm-worklet", EchoBridgePcmWorklet);

