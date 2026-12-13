import type { ClimaxSection, LyricLine, Track, TrackIntelligence } from '../types';
import { lyricKey, matchesFullDuration, neutralMood, validatedIntelligence } from './trackIntelligence.ts';

export interface Recording {
  platform: 'netease' | 'kugou' | 'qq';
  id: string;
  audioId?: number;
  previewMs?: [number, number];
}

export interface Marker {
  rangeMs: [number, number];
  audioId?: number | null;
}

export function recordingOf(track: Track): Recording | undefined {
  if (track.neteaseId) return { platform: 'netease', id: track.neteaseId };
  if (track.kugouHash) return { platform: 'kugou', id: track.kugouHash.toLowerCase(), audioId: track.kugouAudioId };
  if (track.qqMid) return { platform: 'qq', id: track.qqMid, previewMs: track.qqPreviewMs };
}

// Share requests between preloading and handoff. Cache only the provider's
// answer, never the lyrics, computed matches, credentials or signed media URL.
export function markerCache(fetchMarker: (source: Recording) => Promise<Marker | null>) {
  const records = new Map<string, { expires: number; result: Promise<Marker | null> }>();
  return (source: Recording) => {
    if (source.platform === 'qq' && source.previewMs) return Promise.resolve({ rangeMs: source.previewMs });
    const key = source.platform + ':' + source.id;
    const existing = records.get(key);
    if (existing && existing.expires > Date.now()) return existing.result;
    const result = fetchMarker(source).catch(() => null);
    const entry = { result, expires: Date.now() + 30_000 };
    result.then(value => { if (value) entry.expires = Date.now() + 30 * 60_000; });
    records.delete(key);
    records.set(key, entry);
    if (records.size > 64) records.delete(records.keys().next().value!);
    return result;
  };
}

// Only project text actually sung inside the provider interval. A repeated
// verse elsewhere in the song is not evidence for another chorus.
function repeats(lines: LyricLine[], start: number, end: number, duration: number) {
  const copies: ClimaxSection[] = [];
  if (lines.length < 4 || lines.length > 1500) return { copies, confirmsStart: false };
  const words = lines.map(line => lyricKey(line.text));
  const positions = new Map<string, number[]>();
  for (let i = 0; i < words.length; i++) {
    if (words[i].length < 3) continue;
    const list = positions.get(words[i]) ?? [];
    if (list.length < 12) list.push(i);
    positions.set(words[i], list);
  }

  const matches: ClimaxSection[] = [];
  let confirmsStart = false;
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i].startTime;
    if (first < start - 1 || first >= end - 1) continue;
    for (const j of positions.get(words[i]) ?? []) {
      const offset = lines[j].startTime - first;
      if (Math.abs(offset) < 15 || (lines[j].startTime >= start && lines[j].startTime < end)) continue;
      let k = 0, letters = 0, distinct = false;
      while (k < 32 && i + k < lines.length && j + k < lines.length) {
        const a = lines[i + k], b = lines[j + k];
        if (a.startTime >= end - 0.5 || words[i + k] !== words[j + k] || words[i + k].length < 2 ||
            Math.abs(b.startTime - a.startTime - offset) > 1.25) break;
        if (k && (a.startTime - lines[i + k - 1].endTime > 3 || b.startTime - lines[j + k - 1].endTime > 3)) break;
        letters += words[i + k].length;
        distinct ||= words[i + k] !== words[i];
        k++;
      }
      if (!distinct || letters < 12 || (k < 3 && letters < 16)) continue;
      const last = lines[j + k - 1];
      const from = Math.max(0, first - start <= 1 ? start + offset : lines[j].startTime);
      const to = Math.min(duration, end + offset, last.endTime, last.startTime + 7);
      if (to - from < 8 || (from < end + 3 && to > start - 3)) continue;
      if (first <= start + 2.5) confirmsStart = true;
      matches.push({ startTime: from, endTime: to, origin: 'lyrics' });
    }
  }
  // A longer run also contains many shorter suffix matches.
  matches.sort((a, b) => (b.endTime - b.startTime) - (a.endTime - a.startTime));
  for (const hit of matches) {
    if (copies.some(s => hit.startTime < s.endTime + 3 && hit.endTime > s.startTime - 3)) continue;
    copies.push(hit);
    if (copies.length === 4) break;
  }
  return { copies, confirmsStart };
}

export function platformIntelligence(
  recording: Recording, marker: Marker | null, lines: LyricLine[], duration: number, catalogDuration?: number,
): TrackIntelligence | null {
  if (!Array.isArray(marker?.rangeMs) || marker.rangeMs.length !== 2 || !matchesFullDuration(duration, catalogDuration)) return null;
  if (recording.platform === 'kugou' && recording.audioId && marker.audioId !== recording.audioId) return null;
  const [a, b] = marker.rangeMs;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
  const start = a / 1000, end = b / 1000;
  if (start < 0 || end > duration + 0.25 || end - start < 8 || end - start > Math.min(75, duration * 0.65)) return null;
  // QQ exposes a preview, not an official chorus. Do not perform on a
  // generic first-minute preview, a long excerpt or unsupported lyrics.
  if (recording.platform === 'qq' && (start === 0 || end - start > 60)) return null;
  const { copies, confirmsStart } = repeats(lines, start, end, duration);
  if (recording.platform === 'qq' && !confirmsStart) return null;
  return validatedIntelligence({
    source: 'platform', mood: neutralMood,
    climaxes: [{ startTime: start, endTime: end, origin: recording.platform }, ...copies],
  }, duration);
}
