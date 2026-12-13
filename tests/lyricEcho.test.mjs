import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSmartEcho } from '../src/utils/lrcParser.ts';
import { groupEnglishWords } from '../src/utils/lyricWords.ts';

const unit = (text, startTime, length = 0.2) => ({ text, startTime, endTime: startTime + length });
const timed = words => ({ text: words.map(w => w.text).join(''), startTime: 11, endTime: 15, words });

test('the entire repeated phrase waits for its last character, including after a pause', () => {
  const line = timed([unit('轻', 11.2), unit('轻', 11.5), unit('松', 12.1), unit('松', 12.64)]);
  const cue = detectSmartEcho(line, line.words);
  assert.equal(cue.kind, 'reduplication');
  assert.equal(cue.text, '轻轻松松');
  assert.equal(cue.startTime, 12.64 + 0.12);
  assert.ok(cue.endTime - cue.startTime <= 1.61);
  assert.equal(detectSmartEcho(line, line.words, 'explicit'), null);
  assert.equal(detectSmartEcho({ ...line, endTime: 12.7 }, line.words), null);
});

test('repeat offsets follow grouped English words, whitespace and non-BMP symbols', () => {
  const line = timed([unit('🎵 ', 11), unit('say', 11.3), unit(' baby', 12), unit(' baby!', 13.1)]);
  const units = groupEnglishWords(Array.from(line.text, (c, i) => unit(c, 11 + i * 0.1)), line.words);
  const cue = detectSmartEcho(line, units);
  assert.equal(cue.text, 'baby baby');
  assert.equal(cue.startTime, 13.1 + 0.12);
});

test('sustained notes never borrow an upcoming syllable or the previous attack', () => {
  const first = timed([unit('云', 11, 1.6), unit('散', 13), unit('了', 13.5)]);
  assert.equal(detectSmartEcho(first, first.words).text, '云');
  const last = timed([unit('看', 11), unit('云', 11.4), unit('散', 12.7, 1.5)]);
  const cue = detectSmartEcho(last, last.words);
  assert.equal(cue.text, '云散');
  assert.equal(cue.startTime, 12.7 + 0.12);
});

test('a single timestamp spanning multiple foreground characters waits for the last reveal', () => {
  const line = timed([unit('看', 11), unit('那', 11.3), unit('星光', 12, 2)]);
  const units = [...line.words.slice(0, 2), unit('星', 12, 1), unit('光', 13, 1)];
  const cue = detectSmartEcho(line, units, 'smart', 0.3);
  assert.equal(cue.text, '星光');
  assert.equal(cue.startTime, 13.3);
});

test('untimed and forced tails wait through the phrase even if the display stagger is fast', () => {
  const units = [unit('星', 11), unit('光', 11.1), unit('。', 11.2)];
  const line = { text: '星光。', startTime: 11, endTime: 15 };
  assert.ok(detectSmartEcho(line, units).startTime >= 13.8);
  const brisk = { ...line, endTime: 13 };
  assert.equal(detectSmartEcho(brisk, units), null);
  assert.ok(detectSmartEcho(brisk, units, 'always').startTime >= 12.4);
});

test('independently timed backing vocals keep their precise bounds and respect off', () => {
  const units = [unit('星', 11), unit('光', 13)];
  const line = { ...timed(units), echoText: 'oh', echoStartTime: 11.8, echoEndTime: 12.25 };
  assert.deepEqual(detectSmartEcho(line, units, 'explicit'),
    { kind: 'explicit', text: 'oh', startTime: 11.8, endTime: 12.25 });
  assert.equal(detectSmartEcho(line, units, 'off'), null);
});
