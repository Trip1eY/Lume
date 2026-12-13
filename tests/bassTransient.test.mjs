import test from 'node:test';
import assert from 'node:assert/strict';
import { BassTransient, lowBandLevel } from '../src/audio/bassTransient.ts';
import { AcousticRing, strandCount } from '../src/utils/acousticRing.ts';

test('low band ignores DC, upper bins and digital silence at different sample rates', () => {
  for (const rate of [44100, 48000, 96000]) {
    const db = new Float32Array(8).fill(-Infinity);
    db[0] = db[6] = -3;
    assert.equal(lowBandLevel(db, rate / 1024), 0);
    db[1] = -20;
    assert.ok(Math.abs(lowBandLevel(db, rate / 1024) - 0.1) < 1e-6);
  }
});

test('a kick fires once, decays in wall time and cannot retrigger on a hold or transport jump', () => {
  for (const fps of [24, 60, 80]) {
    const p = new BassTransient();
    const step = (level, time) => {
      for (let i = 0; i < Math.round(time * fps); i++) p.update(level, 0.12, 1 / fps);
    };
    step(0.005, 0.4);
    p.update(0.07, 0.12, 1 / fps);
    const peak = p.pulse;
    assert.ok(peak > 0.7 && peak <= 1);
    step(0.07, 0.2);
    assert.ok(p.pulse < peak / 2 && p.pulse > 0);
    step(0.07, 0.6);
    assert.equal(p.pulse, 0);
    assert.equal(p.serial, 1);
    step(0.004, 0.4);
    p.update(0.07, 0.12, 0.5);
    assert.equal(p.serial, 1);
    p.reset();
    step(0.08, 0.5);
    assert.equal(p.serial, 1);
    step(0.005, 0.4);
    step(0.07, 0.1);
    assert.equal(p.serial, 2);
  }
});

test('short repeated hits and a treble-dominated transient are rejected', () => {
  const p = new BassTransient();
  for (let i = 0; i < 20; i++) p.update(0, 0, 0.02);
  p.update(0.012, 0.25, 0.02);
  assert.equal(p.serial, 0);
  p.update(0.08, 0.25, 0.02);
  p.update(0.01, 0.25, 0.02);
  p.update(0.09, 0.25, 0.02);
  assert.equal(p.serial, 1);
});

test('ring has a closed mirror axis, bounded twin peaks and clears history on seek', () => {
  const ring = new AcousticRing();
  const bins = new Uint8Array(512).fill(180);
  const waveform = new Float32Array(1024);
  waveform[240] = 0.5;
  ring.update(bins, 1 / 60, 1, 0.95, 1, waveform);
  assert.ok(ring.amplitude[48] > ring.amplitude[49] + 0.025);
  assert.ok(ring.amplitude[8] > ring.amplitude[0] + 0.15);
  assert.ok(ring.amplitude[8] > ring.trail[8]);
  assert.ok(Math.abs(ring.points[0].x) < 1e-6 && Math.abs(ring.points.at(-1).x) < 1e-6);
  for (let n = 0; n < 100; n++) ring.update(bins, 1 / 60, 2, 1, 1, waveform);
  assert.ok(ring.amplitude.every(a => a >= 0 && a <= 0.5));
  ring.reset();
  ring.update(bins, 1 / 60, 0, 0.9, 1, waveform);
  assert.ok(ring.trail.every(a => a === 0) && ring.amplitude.every(a => a === 0));
});

test('the orbit threads cross without leaving the shared band or cutting through its center', () => {
  const ring = new AcousticRing();
  for (const t of [0, 1.8, 8, 16, 49]) {
    for (const spread of [0.52, 1, 1.69]) {
      let previous;
      for (let strand = 0; strand < strandCount; strand++) {
        ring.projectStrand(strand, t, 1, 0.16, -0.12, spread, 0, 0.55);
        const radius = Array.from(ring.x, (x, i) => Math.hypot(x, ring.y[i]));
        assert.ok(radius.every(r => r > 0.72 && r < 1.32));
        if (previous) {
          const diff = radius.map((r, i) => r - previous[i]);
          assert.ok(Math.min(...diff) < 0 && Math.max(...diff) > 0);
        }
        previous = radius;
      }
    }
  }
});
