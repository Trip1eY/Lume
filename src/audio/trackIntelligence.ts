import type { ClimaxMode, ClimaxMood, ClimaxSection, LyricLine, TrackIntelligence } from '../types';

export const neutralMood: ClimaxMood = { label: 'calm', warmth: 0, intensity: 0 };

export function usableDuration(duration: number) {
  return Number.isFinite(duration) && duration >= 45 && duration <= 720;
}

export function matchesFullDuration(duration: number, catalogDuration?: number) {
  if (!usableDuration(duration)) return false;
  return !catalogDuration || (usableDuration(catalogDuration) && Math.abs(duration - catalogDuration) <= 1);
}

export function lyricKey(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Treat the same pair of nontrivial, neighboring lyric lines in separate passages as supporting evidence. */
export function repeatedChorusRanges(lines: LyricLine[]): Array<[number, number]> {
  const text = lines.map(line => lyricKey(line.text));
  const seen = new Map<string, number>();
  const repeated = new Set<number>();
  for (let i = 1; i < lines.length; i++) {
    const a = text[i - 1], b = text[i];
    if (a.length < 3 || b.length < 3 || a === b || lines[i].startTime - lines[i-1].endTime > 3) continue;
    const key = a + '/' + b;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, i);
    else if (lines[i].startTime - lines[first].startTime >= 15) {
      repeated.add(first);
      repeated.add(i);
    }
  }
  const ranges: Array<[number, number]> = [];
  for (const i of [...repeated].sort((a, b) => a - b)) {
    const start = lines[i-1].startTime, end = lines[i].endTime;
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 0.5) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }
  return ranges;
}

const markerOrigins = new Set(['netease', 'kugou', 'qq', 'lyrics']);

export function usableSection(s: ClimaxSection, duration: number) {
  return Number.isFinite(s.startTime) && Number.isFinite(s.endTime) &&
    s.startTime >= 0 && s.endTime <= duration + 0.25 && Math.min(duration, s.endTime) - s.startTime >= 8 &&
    (s.origin !== undefined ? markerOrigins.has(s.origin) :
      Number.isFinite(s.peakEnergy) && s.confidence >= 0.80 && s.confidence <= 1);
}

export function validatedIntelligence(info: TrackIntelligence | null, duration: number): TrackIntelligence | null {
  if (!info || !usableDuration(duration) || !Array.isArray(info.climaxes) || !info.mood) return null;
  const climaxes = info.climaxes.filter(s => (info.source === 'platform') === !!s.origin && usableSection(s, duration))
    .map(s => ({...s, endTime: Math.min(s.endTime, duration)})).sort((a, b) => a.startTime - b.startTime);
  return { ...info, climaxes };
}

function smooth(value: number) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}

// Use relative peak energy within one recording. Confidence controls eligibility
// only. Equally strong passages should receive the same staging.
function sectionStrengths(info: TrackIntelligence | null) {
  if (!info) return [];
  if (info.source === 'platform') return info.climaxes.map(() => 1);
  const peaks = [...new Set(info.climaxes.map(s => s.peakEnergy ?? 0))].sort((a, b) => a - b);
  const floor = peaks.length === 2 ? 0.72 : 0.6;
  return info.climaxes.map(s => peaks.length <= 1 ? 1 :
    floor + (1 - floor) * peaks.indexOf(s.peakEnergy ?? 0) / (peaks.length - 1));
}

export class ClimaxEnvelope {
  info: TrackIntelligence | null = null;
  mode: ClimaxMode = 'subtle';
  weight = 0;
  onset = 0;
  confidence = 0;
  buildup = 0;
  buildupPower = 0;
  buildupRemaining = Infinity;
  releaseAge = Infinity;
  releasePower = 0;
  afterglow = 0;
  private staged = false;
  private strengths: number[] = [];
  private previousSection = -1;
  private tailStart = -Infinity;
  private tailPower = 0;
  private previousTime: number | null = null;

  setStaged(enabled: boolean) {
    if (this.staged === enabled) return;
    this.staged = enabled;
    this.reset(true);
  }

  private clearPhases() {
    this.previousSection = -1;
    this.buildup = this.buildupPower = this.releasePower = this.afterglow = this.tailPower = 0;
    this.buildupRemaining = Infinity;
    this.releaseAge = Infinity;
    this.tailStart = -Infinity;
  }

  reset(keepWeight = false) {
    this.clearPhases();
    this.previousTime = null;
    this.onset = this.confidence = 0;
    if (!keepWeight) this.weight = 0;
  }

  setResult(info: TrackIntelligence | null) {
    if (this.info === info) return;
    this.info = info;
    this.strengths = sectionStrengths(info);
    this.reset(true);
  }

  step(time: number, dt: number, blocked: boolean, rate = 1) {
    const previous = this.previousTime;
    const info = !blocked && this.mode !== 'off' ? this.info : null;
    const natural = info && dt < 1 && previous !== null && time >= previous &&
      time - previous <= Math.max(0.16, dt * rate + 0.09);
    this.previousTime = info ? time : null;
    let target = 0;
    this.confidence = 0;
    this.onset *= Math.exp(-dt / 0.4);
    if (!natural) {
      this.onset = 0;
      this.clearPhases();
    }
    const gain = this.mode === 'cinematic' ? 1 : 0.45;
    let active = -1;
    let approaching = -1;
    if (info) {
      for (let i = 0; i < info.climaxes.length; i++) {
        const s = info.climaxes[i];
        if (time < s.startTime - (this.staged ? 0 : 0.2)) {
          if (this.staged && time >= s.startTime - 3) approaching = i;
          break;
        }
        if (time >= s.endTime) continue;
        active = i;
        const power = this.staged ? this.strengths[i] : 1;
        target = gain * power;
        this.confidence = s.confidence ?? 0;
        if (natural && previous < s.startTime && time >= s.startTime) {
          this.onset = power;
          if (this.staged) this.releasePower = target;
        }
        break;
      }
    }
    if (this.staged && info && natural) {
      if (approaching >= 0) {
        const until = info.climaxes[approaching].startTime - time;
        this.buildupRemaining = until;
        // Limit the initial rise if analysis arrived midway through a lead-in.
        this.buildup = Math.min(smooth(1 - until / 3), this.buildup + dt * 2.5);
        this.buildupPower = this.strengths[approaching] * gain;
      } else {
        this.buildupRemaining = Infinity;
        this.buildup *= Math.exp(-dt * 13);
        if (this.buildup < 0.001) this.buildup = this.buildupPower = 0;
      }
      if (active >= 0) {
        this.tailPower = this.afterglow = 0;
        if (this.releasePower) {
          this.releaseAge = time - info.climaxes[active].startTime;
          this.releasePower = target;
        }
      } else {
        this.releaseAge = Infinity;
        this.releasePower = 0;
        if (this.previousSection >= 0) {
          this.tailStart = info.climaxes[this.previousSection].endTime;
          this.tailPower = this.weight;
        }
        const age = time - this.tailStart;
        const tail = this.tailPower * (1 - smooth(age / 4)) * (1 - this.buildup);
        this.afterglow = tail * smooth(age / 0.35);
        if (this.tailPower) {
          this.weight = tail;
          if (age >= 4) this.tailPower = 0;
        }
      }
    }
    this.previousSection = active;
    if (this.mode === 'off') this.weight = 0;
    else if (!this.tailPower) {
      const attack = this.staged && this.releasePower ? 0.46 : 0.8;
      this.weight += (target - this.weight) * (1 - Math.exp(-3 * dt / (target > this.weight ? attack : 1.8)));
    }
    if (!target && this.weight < 0.001) this.weight = 0;
  }
}
