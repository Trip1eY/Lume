// The visualizer's byte spectrum clips loud kicks at -30 dB. Use only the
// first few float bins from the same analyser, preserving the attack shape.
export function lowBandLevel(db: Float32Array, binHz: number) {
  let power = 0;
  const end = Math.min(db.length, Math.floor(160 / binHz) + 1);
  for (let k = Math.max(1, Math.ceil(32 / binHz)); k < end; k++) {
    power += 10 ** (db[k] / 10);
  }
  return Math.sqrt(power);
}

// A brief one-shot accent independent of the song's climax markers. A serial
// lets canvases running at different frame rates consume the same attack once.
export class BassTransient {
  serial = 0;
  pulse = 0;
  private floor = 0;
  private previous = 0;
  private elapsed = 0;
  private age = 0;
  private peak = 0;

  reset() {
    this.elapsed = this.age = this.peak = this.pulse = 0;
    this.floor = this.previous = 0;
  }

  update(level: number, rms: number, dt: number) {
    if (dt > 0.2) this.reset();
    if (!this.elapsed) this.previous = this.floor = level;
    this.elapsed += Math.min(dt, 0.05);
    this.age += dt;
    const rise = level - this.previous;
    this.previous = level;
    const above = level - this.floor;
    this.floor += above * (1 - Math.exp(-dt / (above > 0 ? 0.22 : 0.095)));
    if (this.elapsed > 0.15 && this.age > 0.205 &&
        level > Math.max(0.002, rms * 0.13) &&
        above > Math.max(0.001, level * 0.30) && rise > level * 0.145) {
      this.age = 0;
      this.peak = Math.min(1, 0.16 + above / level * 0.55 + rise / level * 0.57);
      this.serial++;
    }
    this.pulse = this.peak * Math.max(0, 1 - this.age / 0.42) ** 2;
  }
}
