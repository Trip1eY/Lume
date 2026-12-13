import type { LyricLine, LyricWord } from '../types';

// Display pacing only. Never give an unmatched line synthetic word timestamps
// that could be interpreted as a vocal cue by echo or camera effects.
export function untimedCharStep(line: LyricLine, weight: number, stagger: number, hasLocalTiming: boolean) {
  const duration = Math.max(0.65, line.endTime - line.startTime);
  const original = Math.min(stagger, duration * 0.78 / weight, Math.max(0.45, duration - 0.35) / weight);
  if (!hasLocalTiming || !/^[\p{Script=Han}\s\p{P}]+$/u.test(line.text) ||
      !/\p{Script=Han}/u.test(line.text)) return original;
  // Leave room for the last note without stretching a short line over an instrumental break.
  return Math.max(original, Math.min(0.36, duration * 0.86 / weight));
}

// A single real timestamp is enough to protect the entire track, including mixed
// timed/untimed lyrics, secondary voices and partially tagged imports.
export function needsAlignment(lines: LyricLine[], raw?: string) {
  if (!raw || /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/.test(raw)
    || !lines.length || lines.length > 1500 || lines.some(line => line.words?.length)) return false;
  return lines.some(({ text }) => !/纯音乐|请[您你]?欣赏|纯伴奏|^\s*instrumental\s*$|^(?:作词|作曲|编曲|词|曲|制作人)\s*[:：]/i.test(text)
    && /[\u4e00-\u9fffA-Za-z].*[\u4e00-\u9fffA-Za-z]/.test(text));
}

// Only numeric UTF-16 lengths and timestamps cross back from the local analysis cache.
// Rebuild words from the currently displayed text, with a line-by-line fallback.
export function withLyricTimings(lines: LyricLine[], timings: unknown): LyricLine[] {
  if (!Array.isArray(timings) || timings.length !== lines.length || lines.some(l => l.words?.length)) return lines;
  let applied = false;
  const result = lines.map((line, i) => {
    const row: unknown = timings[i];
    if (!Array.isArray(row) || row.length < 2 || row.length > line.text.length) return line;
    const words: LyricWord[] = [];
    let offset = 0;
    let previous = line.startTime;
    for (const item of row) {
      if (!Array.isArray(item) || item.length !== 3) return line;
      const [length, startTime, endTime] = item;
      if (!Number.isInteger(length) || length <= 0 || offset + length > line.text.length ||
        !Number.isFinite(startTime) || !Number.isFinite(endTime) ||
        startTime < previous - 0.001 || endTime <= startTime || endTime > line.endTime + 0.001) return line;
      words.push({ text: line.text.slice(offset, offset + length), startTime, endTime });
      previous = endTime;
      offset += length;
    }
    if (offset !== line.text.length) return line;
    applied = true;
    return { ...line, words };
  });
  return applied ? result : lines;
}
