// 10 seconds of mono PCM16 at 48 kHz stays below the bridge's 1.5 MB base64 limit.
export const alignmentRate = 48_000;

export function monoPcm16(channels: Float32Array[], start: number, length: number) {
  const samples = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels.length; ch++) sum += channels[ch][start + i];
    samples[i] = Math.max(-32768, Math.min(32767, Math.round(sum * 32768 / channels.length)));
  }
  return samples;
}
