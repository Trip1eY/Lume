import test from 'node:test';
import assert from 'node:assert/strict';
import { ClimaxEnvelope, matchesFullDuration, repeatedChorusRanges, usableDuration, validatedIntelligence } from '../src/audio/trackIntelligence.ts';

const section = { startTime: 12, endTime: 25, confidence: 0.9, peakEnergy: 0.82 };
const result = { source: 'rule', mood: {label:'energetic', warmth:0.3, intensity:0.8}, climaxes:[section] };
const tick = 1 / 60;
function envelope() {
  const env = new ClimaxEnvelope();
  env.mode = 'cinematic';
  env.setResult(result);
  return env;
}

test('only full-length, confident, sufficiently long intervals survive', () => {
  assert.deepEqual([30, 45, 720, 721, NaN].map(usableDuration), [false,true,true,false,false]);
  const variants = [section,{...section,confidence:0.79},{...section,endTime:19.99},{...section,endTime:Infinity}];
  assert.deepEqual(validatedIntelligence({...result,climaxes:variants},60).climaxes,[section]);
  assert.equal(validatedIntelligence(result,30),null);
});

test('a long preview cannot replace the catalog duration on replay', () => {
  assert.equal(matchesFullDuration(60, 235), false);
  assert.equal(matchesFullDuration(235.55, 235), true);
  assert.equal(matchesFullDuration(719.9, 721), false);
  assert.equal(matchesFullDuration(235), true);
  const shortAfterClamp = { ...section, startTime: 52.1, endTime: 60.2 };
  assert.deepEqual(validatedIntelligence({ ...result, climaxes: [shortAfterClamp] }, 60).climaxes, []);
});

test('pre-roll precedes a single natural onset; decay uses elapsed seconds', () => {
  const e = envelope();
  const hits = [];
  for (let i=660;i<840;i++) {
    e.step(i / 60,tick,false);
    if (i===714) { assert.ok(e.weight>0); assert.equal(e.onset,0); }
    if (e.onset===1) hits.push(i / 60);
  }
  assert.deepEqual(hits, [section.startTime]);
  assert.ok(e.onset<0.06 && e.weight>0.99);
  assert.deepEqual([e.buildup, e.releasePower, e.afterglow], [0, 0, 0]);
});

test('staging builds for three seconds, releases once on time, and fades over four seconds', () => {
  const e = envelope();
  e.setStaged(true);
  const entries = [];
  let frame = 8 * 60;
  function playTo(seconds) {
    while (frame <= seconds * 60) {
      const time = frame++ / 60;
      e.step(time, tick, false);
      if (e.releaseAge === 0) entries.push(time);
    }
  }
  playTo(9);
  assert.equal(e.buildup, 0);
  playTo(10.5);
  assert.equal(e.buildup, 0.5);
  playTo(11.9);
  assert.ok(e.buildup > 0.99);
  assert.deepEqual([e.weight, e.onset, e.releasePower], [0, 0, 0]);
  playTo(12);
  assert.deepEqual([e.releaseAge, e.releasePower, e.onset], [0, 1, 1]);
  playTo(13);
  assert.equal(e.releaseAge, 1);
  assert.ok(e.weight > 0.99);
  playTo(25.5);
  assert.equal(e.releasePower, 0);
  assert.ok(e.afterglow > 0.9);
  playTo(27);
  assert.ok(Math.abs(e.afterglow - 0.5) < 0.01);
  playTo(29);
  assert.deepEqual([e.afterglow, e.weight], [0, 0]);
  assert.deepEqual(entries, [section.startTime]);
});

test('staging reserves full power for the strongest peak, even in the middle', () => {
  const e = envelope();
  e.setStaged(true);
  const climaxes = [0.72, 0.95, 0.81].map((peakEnergy, i) => ({
    ...section, peakEnergy, startTime: 12 + 20 * i, endTime: 25 + 20 * i,
  }));
  e.setResult({ ...result, climaxes });
  const powers = climaxes.map(({ startTime }) => {
    e.step(startTime - tick, tick, false);
    e.step(startTime, tick, false);
    return e.releasePower;
  });
  assert.deepEqual(powers, [0.6, 1, 0.8]);
});

test('late analysis, seeking, crossfade and disabling never replay a staged release', () => {
  for (const interruption of ['late', 'seek', 'crossfade', 'off']) {
    const e = envelope();
    e.setStaged(true);
    if (interruption === 'late') e.setResult(null);
    e.step(12 - tick, tick, false);
    e.step(12, tick, false);
    assert.equal(e.releasePower, interruption === 'late' ? 0 : 1);
    if (interruption === 'late') e.setResult(result);
    if (interruption === 'seek') e.reset();
    if (interruption === 'crossfade') e.step(12 + tick, tick, true);
    if (interruption === 'off') {
      e.mode = 'off';
      e.step(12 + tick, tick, false);
      assert.equal(e.weight, 0);
      e.mode = 'cinematic';
    }
    e.step(12 + 2 * tick, tick, false);
    assert.equal(e.onset, 0, interruption);
    e.step(12 + 3 * tick, tick, false);
    assert.deepEqual([e.onset, e.releasePower, e.releaseAge, e.afterglow], [0, 0, Infinity, 0], interruption);
  }
});

test('late result, seek into a section and overlap handoff cannot burst', () => {
  const e = envelope();
  for(let i=0;i<65;i++) {
    e.step(14+i*tick,tick,false);
    assert.equal(e.onset,0);
  }
  const before=e.weight;
  for(let i=0;i<30;i++) e.step(15.1+i*tick,tick,true);
  assert.ok(e.weight>0 && e.weight<before);
  e.reset(true);
  e.step(17,tick,false);
  assert.equal(e.onset,0);
  e.reset();
  e.step(20,tick,false);
  assert.ok(e.weight>0 && e.weight<0.1);
  assert.equal(e.onset,0);
  e.step(4,tick,false);
  e.step(12.5,tick,false);
  assert.equal(e.onset,0);
  e.mode='off'; e.step(13,tick,false);
  assert.equal(e.weight,0);
});

test('isolated repeated lyrics do not qualify as chorus evidence', () => {
  function line(text,startTime) { return {text,startTime,endTime:startTime+4}; }
  const a='我听见海浪', b='你看星光落下来';
  assert.deepEqual(repeatedChorusRanges([line(a,1),line(b,5),line(a,24),line(b,28)]),[[1,9],[24,32]]);
  assert.deepEqual(repeatedChorusRanges([line(a,1),line(a,24)]),[]);
});
