// One half of the spectrum, reflected across the vertical diameter. The low
// bins sit at the crown, vocals wrap around the sides, treble closes the foot.
const segments = 160;
const tau = Math.PI * 2;
export const strandCount = 7;
const profile = Array.from({ length: segments + 1 }, (_, i) => {
  const u = i / segments;
  const angle = Math.PI * u;
  return {
    x: Math.sin(angle), y: -Math.cos(angle),
    bin: Math.round(1 + 17 * u + 180 * u * u),
    gain: 0.13 + 0.87 * Math.cos(angle / 2) ** 2,
    crown: Math.exp(-(((i - 8) / 1.85) ** 2)),
    wing: Math.exp(-(((i - 34) / 1.35) ** 2)),
  };
});

export class AcousticRing {
  readonly points = profile;
  readonly amplitude = new Float32Array(segments + 1);
  readonly trail = new Float32Array(segments + 1);
  // Scratch projection of one complete loop, shared by all seven strands.
  readonly x = new Float32Array(segments * 2);
  readonly y = new Float32Array(segments * 2);

  reset() {
    this.amplitude.fill(0);
    this.trail.fill(0);
  }

  update(bins: Uint8Array, dt: number, intensity: number, kick: number, opening: number,
    waveform: Float32Array) {
    const attack = 1 - Math.exp(-dt * 53);
    const decay = 1 - Math.exp(-dt * 15);
    const linger = 1 - Math.exp(-dt * 7);
    // Add brief, fine peaks between the broader FFT lobes. Use an actual
    // waveform slice for both sides and leave silence completely still.
    let peak = 0.018;
    for (let i = 0; i <= segments; i++) peak = Math.max(peak, Math.abs(waveform[i * 5]));
    for (let i = 0; i <= segments; i++) {
      const { bin, gain, crown, wing } = profile[i];
      const level = (bins[bin] ?? 0) / 255;
      const neighbors = ((bins[bin - 1] ?? 0) + (bins[bin + 1] ?? 0)) / 510;
      const spike = Math.max(0, level - neighbors);
      const sample = waveform[i * 5] / peak;
      const tooth = 0.13 * sample ** 4 * (0.36 + 0.64 * gain);
      const body = 0.028 * level ** 3 + spike * 0.46;
      const twin = crown * (0.14 * level ** 3 + 0.29 * kick + 0.12 * opening);
      const shoulder = wing * (0.09 * level ** 2 + 0.18 * kick + 0.07 * opening);
      const target = Math.min(0.50, intensity * (body * gain + twin + shoulder + tooth));
      const a = this.amplitude[i];
      this.amplitude[i] += (target - a) * (target > a ? attack : decay);
      this.trail[i] += (this.amplitude[i] - this.trail[i]) * linger;
    }
  }

  // Wind the strands around one slowly undulating loop. The transverse
  // displacement and the depth component are a quarter cycle apart, so the
  // threads pass in front of one another without falling into the lyric area.
  projectStrand(index: number, clock: number, depth: number, yaw: number, pitch: number,
    spread: number, opening: number, headroom: number) {
    const phase = tau * index / strandCount;
    const angle = phase + clock * 0.42;
    const twist = phase - clock * 0.59;
    const delayed = 0.5 - 0.5 * Math.cos(phase);
    const response = 0.35 + 0.62 * (1 - delayed);
    const tiltX = 0.19 * Math.cos(angle) * depth;
    const tiltY = 0.22 * Math.sin(angle) * depth;
    const width = 0.061 * spread;
    const shear = 0.025 * Math.sin(twist);
    for (let k = 0; k < segments * 2; k++) {
      const i = k <= segments ? k : segments * 2 - k;
      const p = profile[i];
      const x = k <= segments ? p.x : -p.x, y = p.y;
      const theta = k * Math.PI / segments;
      const coil = 3 * theta + twist + 0.52 * Math.sin(2 * theta + clock * 0.34);
      const wave = 0.024 * Math.sin(2 * theta - clock * 0.47) +
        0.016 * Math.cos(5 * theta + angle);
      const z = x * tiltX + y * tiltY + 0.12 * depth * spread * Math.sin(coil);
      const perspective = 1 / (1 + 0.24 * z);
      const signal = this.amplitude[i] * (1 - delayed) + this.trail[i] * delayed;
      const body = 1 + wave + width * Math.cos(coil) + opening * (0.055 + 0.055 * delayed);
      const lift = Math.max(0, headroom - (body * perspective - 1));
      const r = body + Math.min(lift, signal * response);
      this.x[k] = ((x - y * shear) * r - z * yaw) * perspective;
      this.y[k] = ((y + x * shear) * r - z * pitch) * perspective;
    }
  }
}
