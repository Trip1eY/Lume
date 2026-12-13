import test from 'node:test';
import assert from 'node:assert/strict';
import { groupEnglishWords } from '../src/utils/lyricWords.ts';
import { parseLrc, detectSmartEcho } from '../src/utils/lrcParser.ts';

function letters(text) {
  return Array.from(text, (text, i) => ({ text, startTime: i / 10, endTime: (i + 1) / 10 }));
}

test('word reveal uses the first timestamp of a split word and the last syllable end', () => {
  const [line] = parseLrc("[00:01]<00:01>I <00:01.4>lo<00:01.6>ve <00:02>you!<00:02.5>");
  assert.deepEqual(groupEnglishWords(letters(line.text), line.words), [
    { text: 'I ', startTime: 1, endTime: 1.4 },
    { text: 'love ', startTime: 1.4, endTime: 2 },
    { text: 'you!', startTime: 2, endTime: 2.5 },
  ]);
});

test('spaces before timed words do not delay the attack or shift repeated-word echoes', () => {
  const [line] = parseLrc('[00:01]<00:01>say<00:02> baby<00:03> baby<00:04>');
  const chars = letters(line.text);
  const echo = detectSmartEcho(line, chars);
  const words = groupEnglishWords(chars, line.words);
  assert.deepEqual(words.map(w => w.text), ['say ', 'baby ', 'baby']);
  assert.deepEqual(words.map(w => w.startTime), [1, 2, 3]);
  assert.deepEqual(words.map(w => w.endTime), [2, 3, 4]);
  assert.deepEqual(detectSmartEcho(line, chars), echo);
  assert.equal(echo.kind, 'reduplication');
});

test('untimed contractions and hyphenated words enter together with punctuation', () => {
  const text = "I’m wide-awake, don't go!";
  const words = groupEnglishWords(letters(text));
  assert.deepEqual(words.map(w => w.text), ['I’m ', 'wide-awake, ', "don't ", 'go!']);
  assert.equal(words[1].startTime, 0.4);
  assert.equal(words[2].startTime, text.indexOf("don't") / 10);
  assert.equal(words.map(w => w.text).join(''), text);
});

test('mixed lines keep non-Latin characters separate, even after a surrogate pair', () => {
  const chars = letters('你好🎵Café tonight,再见');
  const words = groupEnglishWords(chars);
  assert.deepEqual(words.map(w => w.text), ['你', '好', '🎵', 'Café ', 'tonight,', '再', '见']);
  assert.equal(words[3].startTime, chars[3].startTime);
  assert.equal(words.at(-1), chars.at(-1));
  const han = letters('慢慢靠近');
  assert.equal(groupEnglishWords(han), han);
});
