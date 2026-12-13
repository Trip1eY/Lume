import test from 'node:test';
import assert from 'node:assert/strict';
import { needsAlignment, untimedCharStep, withLyricTimings } from '../src/audio/lyricTiming.ts';
import { parseLrc } from '../src/utils/lrcParser.ts';

test('partial local alignment paces a missing Chinese line without inventing word timestamps', () => {
  const [line] = parseLrc('[01:24.66]一二三四五六七八九十\n[01:27.55]');
  const step = untimedCharStep(line, 10, 0.095, true);
  assert.ok(step * 9 > 2.1 && step * 9 < 2.4);
  assert.equal(line.words, undefined);
  assert.equal(untimedCharStep(line, 10, 0.095, false), 0.095);
  assert.equal(untimedCharStep({ ...line, text: 'Count with me' }, 10, 0.095, true), 0.095);
  assert.equal(untimedCharStep({ ...line, endTime: 102 }, 10, 0.095, true), 0.36);
});

test('ordinary Chinese and English line-timed LRC can be aligned', () => {
  for (const raw of ['[00:01.2]星光', '[00:02:50]We sing', '[00:00]作词：甲\n[00:03]星光']) {
    const lines = parseLrc(raw);
    assert.equal(needsAlignment(lines, raw), true, raw);
    assert.equal(needsAlignment(lines, undefined), false);
  }
});

test('skip missing lyrics, unsynced text, credits and instrumental placeholders', () => {
  for (const raw of [
    undefined, '', '星光', '[00:00]…', '[00:00]Instrumental', '[00:00]纯音乐，请欣赏',
    '[00:00]作词：甲乙\n[00:01]作曲: Alice\n[00:02]纯伴奏',
  ]) {
    assert.equal(needsAlignment(parseLrc(raw), raw), false, raw);
  }
});

test('keep original enhanced LRC timings when native word tags are available', () => {
  const raw = '[00:01]<00:01.05>星<00:01.500>光<00:02.25>';
  const lines = parseLrc(raw);
  assert.equal(needsAlignment(lines, raw), false);
  const result = withLyricTimings(lines, [[[1, 1, 2], [1, 2, 3]]]);
  assert.deepEqual(result[0].words, [
    { text: '星', startTime: 1.05, endTime: 1.5 },
    { text: '光', startTime: 1.5, endTime: 2.25 },
  ]);
});

test('a single native word protects the whole song, even from a late model result', () => {
  const raw = '[00:01]星光\n[00:03]<00:03.2>微风<00:04.1>';
  const lines = parseLrc(raw);
  assert.equal(lines[0].words, undefined);
  assert.deepEqual(lines[1].words, [{ text: '微风', startTime: 3.2, endTime: 4.1 }]);
  assert.equal(needsAlignment(lines, raw), false);
  assert.equal(needsAlignment(lines, '[00:01]星光\n[00:03]微风'), false);
  const timings = [[[1, 1, 2], [1, 2, 3]], [[1, 3, 4], [1, 4, 5]]];
  assert.equal(withLyricTimings(lines, timings), lines);
  assert.equal(lines[0].words, undefined);
});

test('word timestamps inside a backing vocal still veto alignment', () => {
  const raw = '[00:01]星光 ((<00:01:500>轻唱<00:02>))';
  const lines = parseLrc(raw);
  assert.equal(lines[0].words, undefined);
  assert.equal(lines[0].text, '星光');
  assert.equal(needsAlignment(lines, raw), false);
});

test('apply absolute seconds once after LRC offset and preserve text, spacing and echoes', () => {
  const raw = '[offset:+250]\n[00:01.250]星🌙光 ((00:02.25-00:03.25|回声))\n[00:04.25]We sing!\n[00:06.25]';
  const lines = parseLrc(raw);
  assert.deepEqual(lines.map(l => [l.startTime, l.endTime]), [[1, 4], [4, 6]]);
  const result = withLyricTimings(lines, [
    [[3, 1.1, 2], [1, 2.25, 3.5]],
    [[3, 4, 4.6], [5, 4.6, 6]],
  ]);
  assert.deepEqual(result, [
    { ...lines[0], words: [
      { text: '星🌙', startTime: 1.1, endTime: 2 },
      { text: '光', startTime: 2.25, endTime: 3.5 },
    ] },
    { ...lines[1], words: [
      { text: 'We ', startTime: 4, endTime: 4.6 },
      { text: 'sing!', startTime: 4.6, endTime: 6 },
    ] },
  ]);
  assert.ok(lines.every(line => !line.words));
});

test('ignore invalid results, timestamps and lengths without inventing word timings', () => {
  const lines = parseLrc('[00:01]看星光\n[00:03]');
  const first = [1, 1, 2];
  const last = [2, 2, 3];
  for (const invalid of [null, {}, [], [[first, last], []]]) {
    assert.equal(withLyricTimings(lines, invalid), lines);
  }
  for (const row of [
    null, [], [[3, 1, 3]], [first, [2, 2]], [first, ['2', 2, 3]],
    [first, [1, 2, 3]], [first, [3, 2, 3]], [[0, 1, 2], [3, 2, 3]],
    [[1, 0.99, 2], last], [first, [2, 2, 3.01]], [first, [2, 1.9, 3]],
    [first, [2, 2, 2]], [first, [2, 2.9, 2.8]], [first, [2, NaN, 3]],
    [first, [2, 2, Infinity]], [first, [2, '2', 3]],
  ]) {
    assert.equal(withLyricTimings(lines, [row]), lines, JSON.stringify(row));
  }
});

test('an invalid row falls back locally without shifting a valid neighboring line', () => {
  const lines = parseLrc('[00:01]星光\n[00:03]微风');
  const result = withLyricTimings(lines, [
    [[1, 1, 2], [1, 2, 3.5]],
    [[1, 3, 3.5], [1, 4, 5]],
  ]);
  assert.equal(result[0], lines[0]);
  assert.deepEqual(result[1].words, [
    { text: '微', startTime: 3, endTime: 3.5 },
    { text: '风', startTime: 4, endTime: 5 },
  ]);
});
