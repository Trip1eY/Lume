import type { LyricLine, LyricWord } from '../types';

const LINE_TIME_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TIME_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const OFFSET_RE = /\[offset:\s*([+-]?\d+)\s*\]/i;
const EXPLICIT_ECHO_RE = /\(\((.+?)\)\)/;
const ECHO_TIMED_RANGE_RE = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?(?:-(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?)?\|(.+)$/;
// Matches any trailing parenthesized backing vocal / repeated echo at the end of a lyric line
// (works for both CJK and multi-word English echoes like "(We can have it all)")
const TRAILING_PAREN_ECHO_RE = /^(.*?\S)\s*[（(]\s*([^（）()]{1,64}?)\s*[）)][\s.,!?~，。！？～…]*$/;
const NON_VOCAL_PAREN_RE =
  /^(?:live|remix|ver\.?|version|inst\.?|instrumental|acoustic|demo|edit|mix|cover|original|radio\s*edit|feat\.?.*|ft\.?.*|prod\.?.*|伴奏|纯音乐|合唱|和声|独白|念白|口白|间奏|前奏|尾奏|现场版?|翻唱|原唱|男|女|合|男合|女合|男女合)$/i;

function isVocalParenEcho(inner: string): boolean {
  const s = inner.trim();
  if (!s) return false;
  if (/[《》【】]/.test(s)) return false;
  if (/[:：]/.test(s)) return false;
  if (NON_VOCAL_PAREN_RE.test(s)) return false;
  // Require at least 2 alphanumeric/CJK chars OR an expressive vocal syllable
  const meaningful = s.replace(/[\s.,!?~'"，。！？～…\-]+/g, '');
  return meaningful.length >= 1;
}

function parseTimestamp(minStr: string, secStr: string, fracStr?: string): number {
  const min = parseInt(minStr, 10) || 0;
  const sec = parseInt(secStr, 10) || 0;
  let frac = 0;
  if (fracStr) {
    if (fracStr.length === 1) frac = parseInt(fracStr, 10) / 10;
    else if (fracStr.length === 2) frac = parseInt(fracStr, 10) / 100;
    else frac = parseInt(fracStr.slice(0, 3), 10) / 1000;
  }
  return min * 60 + sec + frac;
}

interface ParsedEcho {
  mainText: string;
  echoText?: string;
  echoStartTime?: number;
  echoEndTime?: number;
}

function extractExplicitEcho(rawText: string, globalOffsetSec: number): ParsedEcho {
  const explicit = rawText.match(EXPLICIT_ECHO_RE);
  if (explicit) {
    const inner = explicit[1].trim();
    const main = rawText.replace(EXPLICIT_ECHO_RE, '').trim();
    const timed = inner.match(ECHO_TIMED_RANGE_RE);
    if (timed) {
      const start = Math.max(0, parseTimestamp(timed[1], timed[2], timed[3]) - globalOffsetSec);
      const end = timed[4]
        ? Math.max(start + 0.4, parseTimestamp(timed[4], timed[5], timed[6]) - globalOffsetSec)
        : undefined;
      return {
        mainText: main,
        echoText: timed[7].trim() || undefined,
        echoStartTime: start,
        echoEndTime: end,
      };
    }
    return { mainText: main, echoText: inner || undefined };
  }

  return { mainText: rawText.trim() };
}

/**
 * Extracts trailing parenthesized backing-vocal / repeated phrases such as
 * `In the delicest of fabric, we can have it all (We can have it all)`
 * AFTER enhanced verbatim `<mm:ss.xxx>` tags are parsed into `words`.
 * Slices the parenthesized tokens out of `words` AND computes exact millisecond
 * `echoStartTime` / `echoEndTime` from those verbatim word timestamps!
 */
function splitTrailingParenEcho(
  cleanText: string,
  words?: LyricWord[]
): {
  mainText: string;
  words?: LyricWord[];
  echoText?: string;
  echoStartTime?: number;
  echoEndTime?: number;
} {
  const m = cleanText.match(TRAILING_PAREN_ECHO_RE);
  if (!m) {
    return { mainText: cleanText, words };
  }

  const mainCandidate = m[1].trim();
  const echoCandidate = m[2].trim();
  if (mainCandidate.length < 2 || !isVocalParenEcho(echoCandidate)) {
    return { mainText: cleanText, words };
  }

  if (!words || words.length === 0) {
    return { mainText: mainCandidate, words: undefined, echoText: echoCandidate };
  }

  // Reconstruct exact joined string from `words` to locate the opening parenthesis index
  const joined = words.map((w) => w.text).join('');
  const joinedMatch = joined.match(TRAILING_PAREN_ECHO_RE);
  if (!joinedMatch) {
    return { mainText: mainCandidate, words, echoText: echoCandidate };
  }

  // Opening paren starts right after the main phrase + optional whitespace
  const openParenIdx = joined.lastIndexOf(
    '(',
    joined.length - 1
  );
  const openFullIdx = joined.lastIndexOf('（', joined.length - 1);
  const parenStart = Math.max(openParenIdx, openFullIdx);
  if (parenStart < mainCandidate.length) {
    return { mainText: mainCandidate, words, echoText: echoCandidate };
  }

  const mainWords: LyricWord[] = [];
  const echoWords: LyricWord[] = [];
  let cursor = 0;

  for (const w of words) {
    const wStart = cursor;
    const wEnd = cursor + w.text.length;
    cursor = wEnd;

    if (wEnd <= parenStart) {
      mainWords.push(w);
    } else if (wStart >= parenStart) {
      echoWords.push(w);
    } else {
      // Token straddles the opening parenthesis (e.g. "all (" or "all (We")
      const splitOffset = parenStart - wStart;
      const ratio = splitOffset / Math.max(1, w.text.length);
      const midTime = w.startTime + (w.endTime - w.startTime) * ratio;
      const leftText = w.text.slice(0, splitOffset);
      const rightText = w.text.slice(splitOffset);
      if (leftText.trim().length > 0) {
        mainWords.push({
          text: leftText,
          startTime: w.startTime,
          endTime: Math.max(w.startTime + 0.05, midTime),
        });
      }
      if (rightText.length > 0) {
        echoWords.push({
          text: rightText,
          startTime: midTime,
          endTime: Math.max(midTime + 0.05, w.endTime),
        });
      }
    }
  }

  // Trim trailing whitespace-only tokens from mainWords so foreground typography stays centered
  while (mainWords.length > 0 && mainWords[mainWords.length - 1].text.trim() === '') {
    mainWords.pop();
  }
  if (mainWords.length > 0) {
    const last = mainWords[mainWords.length - 1];
    const trimmedRight = last.text.replace(/\s+$/, '');
    if (trimmedRight !== last.text) {
      mainWords[mainWords.length - 1] = { ...last, text: trimmedRight };
    }
  }

  // Compute exact backing-vocal start/end timestamps from the parenthesized words
  const meaningfulEchoWords = echoWords.filter(
    (w) => w.text.replace(/[（()\s.,!?~，。！？～…]+/g, '').length > 0
  );
  const timedEchoWords = meaningfulEchoWords.length > 0 ? meaningfulEchoWords : echoWords;
  const echoStartTime = timedEchoWords.length > 0 ? timedEchoWords[0].startTime : undefined;
  const rawEchoEnd =
    timedEchoWords.length > 0 ? timedEchoWords[timedEchoWords.length - 1].endTime : undefined;
  const echoEndTime =
    echoStartTime !== undefined && rawEchoEnd !== undefined
      ? Math.max(rawEchoEnd + 0.55, echoStartTime + 1.35)
      : undefined;

  const finalMainText =
    mainWords.length > 0 ? mainWords.map((w) => w.text).join('').trim() : mainCandidate;

  return {
    mainText: finalMainText || mainCandidate,
    words: mainWords.length > 0 ? mainWords : undefined,
    echoText: echoCandidate,
    echoStartTime,
    echoEndTime,
  };
}

/**
 * Parses enhanced LRC word tags `<mm:ss.xx>word<mm:ss.xx>` with exact start & end timestamps
 * (including trailing closing tags emitted by NetEase YRC verbatim lyrics!).
 */
function parseEnhancedWords(rawText: string, lineStart: number): { cleanText: string; words?: LyricWord[] } {
  const matches = [...rawText.matchAll(WORD_TIME_RE)];
  if (matches.length === 0) {
    return { cleanText: rawText.trim() };
  }

  const words: LyricWord[] = [];
  let cursor = 0;
  let currentStart = lineStart;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const idx = m.index ?? 0;
    const chunk = rawText.slice(cursor, idx);
    const nextTime = parseTimestamp(m[1], m[2], m[3]);
    if (chunk.length > 0) {
      words.push({
        text: chunk,
        startTime: currentStart,
        endTime: Math.max(currentStart + 0.06, nextTime),
      });
    }
    currentStart = nextTime;
    cursor = idx + m[0].length;
  }

  const tail = rawText.slice(cursor);
  if (tail.length > 0) {
    words.push({
      text: tail,
      startTime: currentStart,
      endTime: currentStart + 0.36,
    });
  }

  const cleanText = words.map((w) => w.text).join('').trim();
  return { cleanText, words: words.length > 0 ? words : undefined };
}

export function parseLrc(raw: string | undefined, trackDuration = 240): LyricLine[] {
  if (!raw || !raw.trim()) return [];

  let globalOffsetSec = 0;
  const offsetMatch = raw.match(OFFSET_RE);
  if (offsetMatch) {
    globalOffsetSec = parseInt(offsetMatch[1], 10) / 1000;
  }

  const entries: Array<{
    startTime: number;
    text: string;
    echoText?: string;
    echoStartTime?: number;
    echoEndTime?: number;
    words?: LyricWord[];
  }> = [];
  const lines = raw.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('{')) continue; // Skip NetEase JSON metadata lines in YRC

    const times: number[] = [];
    let match: RegExpExecArray | null;
    LINE_TIME_RE.lastIndex = 0;
    while ((match = LINE_TIME_RE.exec(line)) !== null) {
      const t = Math.max(0, parseTimestamp(match[1], match[2], match[3]) - globalOffsetSec);
      times.push(t);
    }

    if (times.length === 0) continue;

    const textPart = line.replace(LINE_TIME_RE, '').trim();
    if (!textPart) {
      for (const t of times) {
        entries.push({ startTime: t, text: '' });
      }
      continue;
    }

    const explicitEcho = extractExplicitEcho(textPart, globalOffsetSec);

    for (const t of times) {
      const parsed = parseEnhancedWords(explicitEcho.mainText, t);
      if (!parsed.cleanText) continue;

      if (explicitEcho.echoText) {
        entries.push({
          startTime: t,
          text: parsed.cleanText,
          echoText: explicitEcho.echoText,
          echoStartTime: explicitEcho.echoStartTime,
          echoEndTime: explicitEcho.echoEndTime,
          words: parsed.words,
        });
      } else {
        const split = splitTrailingParenEcho(parsed.cleanText, parsed.words);
        entries.push({
          startTime: t,
          text: split.mainText,
          echoText: split.echoText,
          echoStartTime: split.echoStartTime,
          echoEndTime: split.echoEndTime,
          words: split.words,
        });
      }
    }
  }

  entries.sort((a, b) => a.startTime - b.startTime);

  const result: LyricLine[] = [];
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    if (!cur.text) continue;

    const next = entries[i + 1];
    let endTime = next ? next.startTime : Math.max(cur.startTime + 4.5, trackDuration);
    const lastWordEnd = cur.words && cur.words.length > 0 ? cur.words[cur.words.length - 1].endTime : 0;
    const vocalEnd = Math.max(lastWordEnd, cur.echoEndTime ?? 0);
    const maxHold = Math.max(5.5, Math.min(12.0, cur.text.length * 0.65 + 2.8));
    if (!next || next.text !== '') {
      endTime = Math.min(endTime, Math.max(cur.startTime + maxHold, vocalEnd + 0.6));
    }

    result.push({
      id: `line-${i}-${cur.startTime.toFixed(2)}`,
      startTime: cur.startTime,
      endTime: Math.max(cur.startTime + 0.45, endTime),
      text: cur.text,
      echoText: cur.echoText,
      echoStartTime: cur.echoStartTime,
      echoEndTime: cur.echoEndTime,
      words: cur.words,
    });
  }

  return result;
}

export function findActiveLyricIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startTime <= currentTime) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate >= 0 && currentTime <= lines[candidate].endTime) {
    return candidate;
  }
  return -1;
}

export function deriveAutoTailEcho(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z0-9\s,'".!?-]+$/.test(trimmed)) {
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length >= 2) return words.slice(-2).join(' ');
    return trimmed;
  }
  const chars = Array.from(trimmed.replace(/[，。,.!?;:、\s]+$/g, ''));
  if (chars.length >= 2) return chars.slice(-2).join('');
  return trimmed;
}

export interface SmartEchoCue {
  text: string;
  startTime: number;
  endTime: number;
  kind: 'explicit' | 'reduplication' | 'sustained';
}

export interface TimedChar {
  text: string;
  startTime: number;
  endTime: number;
}

/**
 * Musically intelligent background echo detector:
 * 1. Explicit ad-lib / parenthesized echo ((start-end|text))
 * 2. Reduplicated words (叠词: 慢慢 / 轻轻 / 反反复复 / 一步一步 / baby baby) -> triggers RIGHT on those 2 chars!
 * 3. Sustained / drawn-out notes (拖音拉长: long YRC syllable duration or sustained tail hold) -> triggers RIGHT on the stretched 2 chars!
 * Returns null on brisk conversational lines so echoes NEVER feel random!
 */
export function detectSmartEcho(line: LyricLine, chars: TimedChar[]): SmartEchoCue | null {
  const text = line.text.trim();
  if (!text || chars.length === 0) return null;
  const lineDur = Math.max(0.5, line.endTime - line.startTime);

  // 1. Explicit vocal ad-lib echo
  if (line.echoText) {
    const start =
      line.echoStartTime !== undefined
        ? line.echoStartTime - 0.05
        : Math.max(line.startTime + lineDur * 0.52, chars[chars.length - 1].startTime + 0.12);
    const end =
      line.echoEndTime !== undefined
        ? line.echoEndTime
        : Math.max(start + 1.15, line.endTime + 0.28);
    return { text: line.echoText, startTime: start, endTime: end, kind: 'explicit' };
  }

  // Helper: map character index range [startIdx, endIdx) in `line.text` to exact timestamps
  const rangeTiming = (startIdx: number, len: number): { s: number; e: number } => {
    const i0 = Math.max(0, Math.min(chars.length - 1, startIdx));
    const i1 = Math.max(i0, Math.min(chars.length - 1, startIdx + len - 1));
    const s = chars[i0].startTime;
    const rawEnd = chars[i1].endTime;
    const e = Math.min(line.endTime + 0.45, Math.max(rawEnd + 1.15, s + 1.55));
    return { s: Math.max(line.startTime, s - 0.04), e };
  };

  // 2. Reduplicated words (叠词): AABB, ABAB, AA (CJK), or repeated English words
  const aabb = text.match(/([\u4e00-\u9fa5])\1([\u4e00-\u9fa5])\2/);
  if (aabb && aabb.index !== undefined) {
    const idx = Array.from(text.slice(0, aabb.index)).length;
    const { s, e } = rangeTiming(idx, 4);
    return { text: aabb[0], startTime: s, endTime: e, kind: 'reduplication' };
  }

  const abab = text.match(/([\u4e00-\u9fa5]{2})\1/);
  if (abab && abab.index !== undefined) {
    const idx = Array.from(text.slice(0, abab.index)).length;
    const { s, e } = rangeTiming(idx, 4);
    return { text: abab[1], startTime: s, endTime: e, kind: 'reduplication' };
  }

  const aa = text.match(/([\u4e00-\u9fa5])\1+/);
  if (aa && aa.index !== undefined) {
    const idx = Array.from(text.slice(0, aa.index)).length;
    const pair = aa[1] + aa[1]; // Exact 2 reduplicated characters (e.g. "慢慢", "轻轻")
    const { s, e } = rangeTiming(idx, 2);
    return { text: pair, startTime: s, endTime: e, kind: 'reduplication' };
  }

  const enRep = text.match(/\b([a-zA-Z]{2,})\s+\1\b/i);
  if (enRep && enRep.index !== undefined) {
    const idx = Array.from(text.slice(0, enRep.index)).length;
    const { s, e } = rangeTiming(idx, Array.from(enRep[0]).length);
    return { text: enRep[0], startTime: s, endTime: e, kind: 'reduplication' };
  }

  // 3A. Sustained syllable detection from exact per-word timestamps (YRC / enhanced LRC!)
  if (line.words && line.words.length >= 2) {
    const durs = line.words.map((w) => Math.max(0.05, w.endTime - w.startTime));
    const sorted = [...durs].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length * 0.5)] || 0.24;

    let bestIdx = -1;
    let bestDur = 0;
    for (let i = 0; i < line.words.length; i++) {
      const w = line.words[i];
      const clean = w.text.trim();
      if (!clean || /^[，。,.!?;:、]+$/.test(clean)) continue;
      const d = durs[i];
      const isLatinWord = /^[a-zA-Z']+$/.test(clean);
      const minAbs = isLatinWord ? 0.68 : 0.56;
      if (d >= minAbs && d >= median * 1.85 && d > bestDur) {
        bestDur = d;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const w = line.words[bestIdx];
      const cleanW = w.text.trim();
      let echoStr = cleanW;
      let startT = w.startTime;
      // Pair single CJK char with its preceding/following neighbor to form a graceful 2-char phrase
      if (/^[\u4e00-\u9fa5]$/.test(cleanW)) {
        if (bestIdx > 0 && /^[\u4e00-\u9fa5]$/.test(line.words[bestIdx - 1].text.trim())) {
          echoStr = line.words[bestIdx - 1].text.trim() + cleanW;
          startT = line.words[bestIdx - 1].startTime;
        } else if (
          bestIdx + 1 < line.words.length &&
          /^[\u4e00-\u9fa5]$/.test(line.words[bestIdx + 1].text.trim())
        ) {
          echoStr = cleanW + line.words[bestIdx + 1].text.trim();
        }
      }
      const endT = Math.min(line.endTime + 0.45, Math.max(w.endTime + 0.9, startT + 1.55));
      return { text: echoStr, startTime: Math.max(line.startTime, startT - 0.04), endTime: endT, kind: 'sustained' };
    }
  }

  // 3B. Sustained phrase tail hold (e.g. singer holds the final 2 characters cleanly into a musical breath!)
  const nonPunctChars = chars
    .map((c, idx) => ({ c, idx }))
    .filter(({ c }) => !/[，。,.!?;:、\s]/.test(c.text));

  if (nonPunctChars.length >= 2) {
    const lastEntry = nonPunctChars[nonPunctChars.length - 1];
    const prevEntry = nonPunctChars[nonPunctChars.length - 2];
    const tailRingOut = line.endTime - lastEntry.c.startTime;
    const isLatin = /^[a-zA-Z0-9\s,'".!?()-]+$/.test(text);
    const avgPerChar = lineDur / Math.max(1, nonPunctChars.length);

    // Trigger ONLY when the final note is genuinely stretched/held (not brisk lines!)
    const hasLongTailHold = line.words && line.words.length > 0
      ? tailRingOut >= 1.25
      : lineDur >= 3.3 && avgPerChar >= (isLatin ? 0.22 : 0.48);

    if (hasLongTailHold) {
      const echoText = deriveAutoTailEcho(text);
      const anchorStart = isLatin
        ? Math.max(line.startTime + lineDur * 0.55, lastEntry.c.startTime - 0.35)
        : prevEntry.c.startTime;
      const endT = Math.min(line.endTime + 0.38, Math.max(anchorStart + 1.45, line.endTime + 0.18));
      return {
        text: echoText,
        startTime: Math.max(line.startTime, anchorStart - 0.04),
        endTime: endT,
        kind: 'sustained',
      };
    }
  }

  return null;
}
