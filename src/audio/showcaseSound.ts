// Original, development-only score for the two visual studies. At 120 BPM each
// bar lasts two seconds. Both arrangements share the same four-bar motif.
const rate = 16000;
const frames = rate * 48;
const tau = Math.PI * 2;
const { sin, exp } = Math;
let score: Blob | undefined;

// MIDI bass plus four upper voices. Keep the centre clear for a singing line.
const chords = {
  B: [35, 54, 57, 61, 62], // Bm9
  G: [31, 50, 54, 57, 59], // Gmaj9
  A: [33, 52, 57, 59, 61], // Aadd9
  D: [38, 54, 57, 62, 64], // Dadd9
  F: [30, 52, 57, 61, 66], // F#m7
  E: [28, 50, 55, 59, 66], // Em9
};
const bars = [
  'B', 'G', 'A', 'D', 'F', 'B', 'G', 'A', 'D', 'G',
  'B', 'G', 'A', 'D', 'F', 'B', 'G', 'E', 'A', 'D', 'G', 'B', 'A', 'D',
] as const;
// Eighth-note offset, pitch, length in eighth notes.
const melody = [
  [[0, 69, 3], [3, 66, 1], [4, 64, 2], [7, 62, 1]],
  [[0, 61, 3], [4, 64, 1], [5, 66, 3]],
  [[0, 69, 2], [2, 71, 3], [5, 69, 1], [6, 66, 2]],
  [[0, 62, 4], [4, 59, 2], [6, 62, 2]],
  [[0, 64, 3], [3, 66, 1], [4, 64, 3]],
  [[0, 69, 3], [3, 71, 1], [4, 73, 3]],
];

function sample(seconds: number, oscillator: (t: number, phase: number) => number) {
  const data = new Float32Array(rate * seconds);
  for (let i = 0; i < data.length; i++) data[i] = oscillator(i / rate, tau * 220 * i / rate);
  return data;
}

export function createShowcaseSound(): Blob {
  // Reuse the immutable audio across effect changes and React's dev remount.
  if (score) return score;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  // Render each instrument once at A3, then resample it for individual notes.
  const felt = sample(4, (t, p) => Math.min(1, t * 140) * exp(-1.8 * t) *
    (0.64 * sin(p) + 0.36 * sin(p * 1.002) + exp(-3 * t) *
      (0.48 * sin(p * 2.001) + 0.27 * sin(p * 3.005) + 0.14 * sin(p * 5.02))));
  const pad = sample(4, (t, p) => Math.min(1, t * 3.6) *
    (0.55 * sin(p) + 0.45 * sin(p * 0.997) + 0.19 * sin(p * 2.003)));
  const voice = sample(2.25, (t, p) => {
    const v = p + 0.22 * sin(t * tau * 2.6) - 0.53 * (1 - exp(-26 * t));
    return Math.min(1, t * 12) * exp(-0.44 * t) *
      (0.72 * sin(v) + 0.36 * sin(2 * v) + 0.28 * sin(3 * v) + 0.16 * sin(5 * v) + 0.08 * sin(6 * v));
  });
  const bass = sample(1, (t, p) => Math.min(1, t * 120) * (sin(p) + 0.26 * sin(2 * p)));
  const drum = sample(0.5, (t) => Math.min(1, t * 500) * exp(-10 * t) *
    sin(tau * (53 * t + 2.2 * (1 - exp(-50 * t)))));
  let seed = 37;
  const brush = sample(0.25, (t) => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    return (seed / 2147483648) * Math.min(1, t * 200) * exp(-28 * t);
  });

  function play(sound: Float32Array, at: number, pitch: number, length: number, gain: number, pan = 0) {
    const step = 2 ** ((pitch - 57) / 12);
    const start = Math.round(at * rate);
    const n = Math.min(frames - start, Math.round(length * rate), Math.floor((sound.length - 1) / step));
    const fade = 1 / Math.min(n * 0.44, rate * (sound === pad ? 0.65 : 0.16));
    const levelL = gain * (1 - pan), levelR = gain * (1 + pan);
    for (let i = 0, pos = 0; i < n; i++, pos += step) {
      const k = pos | 0;
      const value = sound[k] + (sound[k + 1] - sound[k]) * (pos - k);
      const y = value * Math.min(1, (n - i) * fade);
      left[start + i] += y * levelL;
      right[start + i] += y * levelR;
    }
  }

  for (let bar = 0; bar < bars.length; bar++) {
    const at = bar * 2;
    const chord = chords[bars[bar]];
    const second = bar >= 13;
    const phrase = bar - (second ? 13 : 3);
    const soaring = phrase >= 0 && phrase < (second ? 6 : 5);
    const lift = bar === 2 || bar === 12;
    const level = soaring ? (second ? 1 : 0.8) : 0.46;
    for (let i = 1; i <= 4; i++) {
      const pan = i % 2 ? -0.49 : 0.49;
      play(pad, at, chord[i], lift ? 1.86 : 2.38, level * 0.078, pan);
      play(felt, at + i * 0.012, chord[i], 1.95, level * 0.11, -pan);
    }
    if (soaring) {
      for (const [offset, pitch, duration] of melody[phrase]) {
        const time = at + offset / 4;
        play(voice, time, pitch, duration / 4 + 0.08, level * 0.27, 0.06);
        play(felt, time, pitch, 1.22, level * 0.18, -0.1);
      }
      for (const beat of [0, 1, 2, 3]) {
        const time = at + beat / 2;
        play(drum, time, 57, 0.44, level * (beat % 2 ? 0.24 : 0.48));
        play(bass, time + 0.055, chord[0] + (beat === 3 ? 12 : 0), 0.42, level * 0.21);
        play(brush, time + 0.25, 57, 0.16, 0.034 * level, 0.4);
        if (beat === 2) play(brush, time, 50, 0.28, 0.095 * level, -0.18);
        if (second) play(felt, time + 0.25, chord[beat + 1] + 12, 0.8, 0.081, beat % 2 ? 0.6 : -0.6);
      }
    } else {
      play(bass, at, chord[0], lift ? 1.55 : 1.92, 0.076);
      const pattern = lift ? [1, 2, 3, 4, 2, 3, 4] : [3, 1, 2, 4];
      pattern.forEach((idx, i) => {
        const time = at + i * (lift ? 0.25 : 0.5);
        play(felt, time, chord[idx] + (lift && i >= 4 ? 12 : 0), lift ? 0.38 : 1.4,
          lift ? 0.086 + 0.017 * i : 0.117, i % 2 ? 0.36 : -0.36);
      });
      if (bar === 8 || bar === 19) play(felt, at, 74, 1.9, 0.19);
    }
  }

  // Cross-feed a quiet dotted-eighth echo, then fade into silence.
  let peak = 0;
  for (let i = 0; i < frames; i++) {
    if (i >= 0.375 * rate) left[i] += 0.21 * right[i - 0.375 * rate];
    if (i >= 0.391 * rate) right[i] += 0.2 * left[i - 0.391 * rate];
    const fade = Math.min(1, (frames - i) / (rate * 1.75));
    left[i] *= fade;
    right[i] *= fade;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const wav = new ArrayBuffer(44 + frames * 4);
  const data = new DataView(wav);
  const text = (at: number, s: string) => [...s].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); data.setUint32(4, wav.byteLength - 8, true); text(8, 'WAVEfmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 2, true);
  data.setUint32(24, rate, true); data.setUint32(28, rate * 4, true);
  data.setUint16(32, 4, true); data.setUint16(34, 16, true);
  text(36, 'data'); data.setUint32(40, frames * 4, true);
  const scale = 24000 / Math.max(peak, 0.1);
  for (let i = 0; i < frames; i++) {
    data.setInt16(44 + i * 4, left[i] * scale, true);
    data.setInt16(46 + i * 4, right[i] * scale, true);
  }
  score = new Blob([wav], { type: 'audio/wav' });
  return score;
}
