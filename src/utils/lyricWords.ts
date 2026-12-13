import type { LyricWord } from '../types';

// Keep contractions, hyphenated words and their punctuation on one animated span.
// The final alternative keeps every other code point (including Han) independent.
const latin = /\p{Script=Latin}/u;
const displayUnit = /["“‘'(]*[\p{Script=Latin}\d][\p{Script=Latin}\p{M}\d]*(?:['’‘\-‐‑][\p{Script=Latin}\p{M}\d]+)*[.,!?;:…'"’”)]*[ \t]*|./gsu;

export function groupEnglishWords(chars: LyricWord[], timings?: LyricWord[]): LyricWord[] {
  const text = chars.map(c => c.text).join('');
  if (!latin.test(text)) return chars;

  // Sources can put the separating space on either side of a timestamp.
  // Restore the original bounds at those edges, even for very short words.
  const starts = new Map<number, number>();
  const ends = new Map<number, number>();
  let offset = 0;
  for (const word of timings ?? []) {
    if (word.text.trim()) {
      starts.set(offset + word.text.length - word.text.trimStart().length, word.startTime);
      ends.set(offset + word.text.trimEnd().length, word.endTime);
    }
    offset += word.text.length;
  }

  const result: LyricWord[] = [];
  let cursor = 0;
  for (const match of text.matchAll(displayUnit)) {
    const part = match[0];
    const start = cursor;
    cursor += Array.from(part).length;
    if (!latin.test(part)) {
      for (let i = start; i < cursor; i++) result.push(chars[i]);
      continue;
    }
    result.push({
      text: part,
      startTime: starts.get(match.index) ?? chars[start].startTime,
      endTime: ends.get(match.index + part.trimEnd().length) ?? chars[cursor - 1].endTime,
    });
  }
  return result;
}
