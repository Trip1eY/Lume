import test from 'node:test';
import assert from 'node:assert/strict';
import { ClimaxEnvelope } from '../src/audio/trackIntelligence.ts';
import { crestAt, extendProjectedStrip, gratingEntrance, matrixFront, quietAperture, ringOpening } from '../src/utils/climaxStage.ts';

test('only the glass shifts buildup and release by half a playback second', () => {
  for (const rate of [0.75, 1, 1.5]) {
    const env = new ClimaxEnvelope();
    env.setStaged(true);
    env.mode = 'cinematic';
    env.setResult({source:'platform', climaxes:[{startTime: 10, endTime: 30}]});
    const entries = [];
    let previous = Infinity;
    for (let tick = 660; tick <= 1230; tick++) {
      const t = tick / 100;
      env.step(t, 0.01 / rate, false, rate);
      const glass = gratingEntrance(env.buildupRemaining, env.buildup, env.buildupPower,
        env.releaseAge, env.releasePower, previous);
      previous = glass.age;
      if (glass.entry) entries.push(t);
      if (t <= 7.5) assert.equal(glass.gather, 0);
      if (t === 9) assert.equal(glass.gather, 0.5);
      if (t === 10) assert.equal(env.onset, 1);
      if (t < 10.5) assert.equal(glass.burst, 0);
      if (t === 10.5) assert.deepEqual([glass.burst, glass.front, env.releaseAge], [1, 0, 0.5]);
      if (t >= 12.15) assert.equal(glass.burst, 0);
    }
    assert.deepEqual(entries, [10.5]);
  }
});

test('a seek or pause during the glass delay cancels the pending entrance', () => {
  const env = new ClimaxEnvelope();
  env.setStaged(true);
  env.setResult({source:'platform', climaxes:[{startTime: 10, endTime: 30}]});
  for (const seek of [true, false]) {
    env.reset();
    env.step(9.95, 0.05, false);
    env.step(10, 0.05, false);
    assert.ok(env.releasePower);
    if (seek) env.reset();
    else env.step(10.05, 0.05, true);
    env.step(10.5, 0.05, false);
    const glass = gratingEntrance(env.buildupRemaining, env.buildup, env.buildupPower,
      env.releaseAge, env.releasePower, -0.45);
    assert.deepEqual([glass.entry, glass.gather, glass.burst], [false, 0, 0]);
  }
});

test('aurora and sea cover both edges while preserving the central point and unused buffer', () => {
  for (const width of [480, 1280, 3440]) {
    for (const shift of [-600, 0, 600]) {
      const line = Array.from({length: 46}, (_, i) => ({x: width / 2 + shift + (i - 22) * 18}));
      const { x: center } = line[22], { x: unused } = line[45];
      extendProjectedStrip(line, width, 45);
      assert.ok(line[0].x <= -64 && line[44].x >= width + 64);
      assert.equal(line[22].x, center);
      assert.equal(line[45].x, unused);
      for (let j = 1; j < 45; j++) assert.ok(line[j - 1].x < line[j].x);
    }
  }
});

test('the matrix front gathers, meets at the downbeat, and runs outward only once', () => {
  const lead = matrixFront(0.55, 1, Infinity, 0);
  const center = matrixFront(1, 1, 0, 1);
  const out = matrixFront(0, 0, 0.8, 1);
  assert.ok(lead.radius > center.radius && out.radius > lead.radius);
  assert.equal(center.radius, 0);
  assert.equal(center.gain, 1);
  assert.equal(matrixFront(0, 0, 2, 1).gain, 0);
  assert.equal(crestAt(out.radius, out.radius, 100), 1);
  assert.equal(crestAt(out.radius - 110, out.radius, 100), 0);
  assert.equal(crestAt(out.radius + 110, out.radius, 100), 0);
});

test('rings fan out in sequence and rest when playback starts inside a chorus', () => {
  for (let ring = 0; ring < 10; ring++) {
    const delay = ring * 0.075;
    assert.equal(ringOpening(delay, ring), 0);
    assert.ok(ringOpening(delay + 0.6, ring) > 0.999);
    assert.equal(ringOpening(delay + 1.3, ring), 0);
    assert.equal(ringOpening(Infinity, ring), 0);
  }
  assert.ok(ringOpening(0.4, 0) > ringOpening(0.4, 8));
});

test('pure zen opens the mist away from center and returns to neutral in both modes', () => {
  for (const power of [0.45, 1]) {
    const gathered = quietAperture(power, Infinity, 0, 0, 0);
    const open = quietAperture(0, 1.15, power, power, 0);
    const tail = quietAperture(0, Infinity, 0, power / 2, power / 2);
    const rest = quietAperture(0, Infinity, 0, 0, 0);
    assert.ok(gathered.offset < rest.offset && open.offset > rest.offset);
    assert.ok(open.light > tail.light && tail.light > 0);
    assert.equal(rest.light, 0);
    assert.equal(rest.hush, 0);
  }
});

test('scene changes preserve sustained light without replaying the release', () => {
  const e = new ClimaxEnvelope();
  e.setStaged(true);
  e.setResult({ source: 'platform', climaxes: [{startTime: 10, endTime: 35, origin: 'netease'}] });
  const dt = 1 / 60;
  for (let n = 480; n < 632; n++) e.step(n / 60, dt, false);
  assert.ok(e.releasePower > 0 && e.weight > 0);
  const before = e.weight;
  e.reset(true);
  assert.equal(e.weight, before);
  e.step(632 / 60, dt, false);
  assert.deepEqual([e.onset, e.releasePower, e.releaseAge], [0, 0, Infinity]);
  assert.equal(matrixFront(e.buildup, e.buildupPower, e.releaseAge, e.releasePower).gain, 0);
});
