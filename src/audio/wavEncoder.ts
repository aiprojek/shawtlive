export function buildWavBlob(
  pcmChunks: Array<Uint8Array<ArrayBuffer> | Blob>,
  sampleRate: number,
  channels: 1 | 2,
): Blob {
  const maxDataBytes = 0xffffffff - 36;
  const clampedChunks: Array<Uint8Array<ArrayBuffer> | Blob> = [];
  let dataBytes = 0;
  for (const chunk of pcmChunks) {
    if (dataBytes >= maxDataBytes) break;
    const len = chunk instanceof Blob ? chunk.size : chunk.byteLength;
    const remaining = maxDataBytes - dataBytes;
    if (len <= remaining) {
      clampedChunks.push(chunk);
      dataBytes += len;
    } else {
      clampedChunks.push(chunk instanceof Blob ? chunk.slice(0, remaining) : chunk.subarray(0, remaining));
      dataBytes += remaining;
    }
  }

  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  const bitsPerSample = 16;
  const blockAlign = channels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  return new Blob([header, ...clampedChunks], { type: 'audio/wav' });
}
