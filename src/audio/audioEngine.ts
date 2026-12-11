import { CrossfadePlayer } from './crossfadePlayer';

export interface AudioAnalysisFrame {
  timeDomain: Float32Array;
  frequency: Uint8Array;
  energy: number;
  bass: number;
  mid: number;
  vocalLevel: number;
  beatPulse: number;
  beatPhase: number;
  isPlaying: boolean;
}

function bandPower(spectrum: Uint8Array, binHz: number, lowHz: number, highHz: number): number {
  const start = Math.max(1, Math.ceil(lowHz / binHz));
  const end = Math.min(spectrum.length, Math.ceil(highHz / binHz));
  let sum = 0;
  for (let i = start; i < end; i++) {
    const level = spectrum[i] / 255;
    sum += level * level;
  }
  return sum / Math.max(1, end - start);
}

// Estimate the vocal envelope in the mix from energy in both vowel resonance bands.
function estimateVocalLevel(spectrum: Uint8Array, binHz: number, rms: number): number {
  if (rms < 0.0015) return 0;
  const body = bandPower(spectrum, binHz, 300, 950);
  const presence = bandPower(spectrum, binHz, 950, 3200);
  const bass = bandPower(spectrum, binHz, 45, 180);
  const hiss = bandPower(spectrum, binHz, 5200, 9000);
  const contrast = Math.sqrt(body * presence) - 0.18 * bass - 0.72 * hiss - 0.055;
  return Math.min(1, Math.max(0, contrast) * 2.15) * Math.min(1, rms * 42);
}

class LumeAudioEngine extends CrossfadePlayer {
  private timeDomain = new Float32Array(1024);
  private frequency = new Uint8Array(512);

  private smoothedEnergy = 0;
  private smoothedBass = 0;
  private smoothedMid = 0;
  private vocalLevel = 0;

  private rollingKick = 0.08;
  private prevKick = 0;
  private beatPulse = 0;
  private beatPhase = 0;
  private lastBeatMs = 0;
  private lastSampleFrameMs = -1;

  // External companion mode (SMTC sync with NetEase Cloud Music / QQ Music desktop clients)
  private companionActive = false;
  private companionPlaying = false;

  constructor() {
    super();
    this.addEventListener('sourcechange', () => {
      this.vocalLevel = 0;
      this.rollingKick = 0.08;
      this.prevKick = 0;
      this.beatPulse = 0;
    });
    this.addEventListener('seeking', () => { this.vocalLevel = 0; });
  }

  setCompanionState(active: boolean, isPlaying: boolean): void {
    if (active !== this.companionActive) this.vocalLevel = 0;
    this.companionActive = active;
    this.companionPlaying = isPlaying;
    if (active) {
      this.pause();
    }
  }

  private synthesizeCompanionFrame(nowMs: number): void {
    const t = nowMs / 1000;
    // Organic musical tempo (~108 BPM half-time sway) so companion visualizer breathes gracefully
    const beatCycle = (t * 1.8) % 1;
    const kickEnv = Math.exp(-beatCycle * 5.8);
    const subPulse = 0.25 + 0.52 * kickEnv + 0.14 * Math.sin(t * 2.7);
    const midSwirl = 0.28 + 0.26 * Math.sin(t * 3.6 + 0.9) + 0.18 * Math.cos(t * 5.2);

    this.smoothedEnergy += (Math.min(0.82, subPulse * 0.65 + midSwirl * 0.35) - this.smoothedEnergy) * 0.16;
    this.smoothedBass += (Math.min(0.9, subPulse) - this.smoothedBass) * 0.2;
    this.smoothedMid += (Math.min(0.85, midSwirl) - this.smoothedMid) * 0.18;
    this.beatPulse = Math.max(this.beatPulse * 0.9, kickEnv * 0.86);
    this.beatPhase += 0.025 + kickEnv * 0.035;

    for (let i = 0; i < this.timeDomain.length; i++) {
      const u = i / this.timeDomain.length;
      const burst =
        Math.sin(u * 42 + t * 14) * kickEnv * 0.28 +
        Math.sin(u * 96 - t * 23) * midSwirl * 0.14 +
        Math.sin(u * 168 + t * 31) * 0.06 * Math.sin(t * 7 + u * 18);
      this.timeDomain[i] = burst;
    }

    for (let i = 0; i < this.frequency.length; i++) {
      const u = i / this.frequency.length;
      const spec =
        Math.exp(-u * 6.0) * subPulse * 195 +
        Math.exp(-Math.pow((u - 0.22) / 0.14, 2)) * midSwirl * 145 +
        Math.sin(i * 0.4 + t * 8) * 16;
      this.frequency[i] = Math.max(0, Math.min(255, Math.floor(spec)));
    }
  }

  private analysisFrame(isPlaying: boolean): AudioAnalysisFrame {
    return {
      timeDomain: this.timeDomain,
      frequency: this.frequency,
      energy: this.smoothedEnergy,
      bass: this.smoothedBass,
      mid: this.smoothedMid,
      vocalLevel: isPlaying && !this.companionActive && !this.element.seeking ? this.vocalLevel : 0,
      beatPulse: this.beatPulse,
      beatPhase: this.beatPhase,
      isPlaying,
    };
  }

  sample(): AudioAnalysisFrame {
    const now = performance.now();
    const isPlaying = this.companionActive
      ? this.companionPlaying
      : !this.element.paused && !this.element.ended;

    if (now - this.lastSampleFrameMs < 12) {
      return this.analysisFrame(isPlaying);
    }
    this.lastSampleFrameMs = now;

    if (this.companionActive) {
      if (this.companionPlaying) {
        this.synthesizeCompanionFrame(now);
      } else {
        this.smoothedEnergy *= 0.88;
        this.smoothedBass *= 0.88;
        this.smoothedMid *= 0.88;
        this.beatPulse *= 0.88;
        for (let i = 0; i < this.timeDomain.length; i++) this.timeDomain[i] *= 0.82;
        for (let i = 0; i < this.frequency.length; i++) {
          this.frequency[i] = Math.floor(this.frequency[i] * 0.82);
        }
      }
      return this.analysisFrame(isPlaying);
    }

    if (this.analyser && isPlaying) {
      this.analyser.getFloatTimeDomainData(this.timeDomain);
      this.analyser.getByteFrequencyData(this.frequency);

      let sumSq = 0;
      for (let i = 0; i < this.timeDomain.length; i++) {
        const v = this.timeDomain[i];
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / this.timeDomain.length);
      const targetEnergy = Math.min(1, rms * 3.6);
      this.vocalLevel = estimateVocalLevel(this.frequency, this.analyser.context.sampleRate / this.analyser.fftSize, rms);

      let bassSum = 0;
      const bassEnd = Math.min(8, this.frequency.length);
      for (let i = 1; i < bassEnd; i++) bassSum += this.frequency[i];
      const instantBass = bassSum / (Math.max(1, bassEnd - 1) * 255);

      let midSum = 0;
      const midEnd = Math.min(38, this.frequency.length);
      for (let i = 8; i < midEnd; i++) midSum += this.frequency[i];
      const instantMid = midSum / (Math.max(1, midEnd - 8) * 255);

      this.smoothedEnergy += (targetEnergy - this.smoothedEnergy) * 0.16;
      this.smoothedBass += (instantBass - this.smoothedBass) * 0.22;
      this.smoothedMid += (instantMid - this.smoothedMid) * 0.2;

      const kickSignal = instantBass * 0.68 + instantMid * 0.32;
      const positiveFlux = Math.max(0, kickSignal - this.prevKick);
      this.prevKick = kickSignal;
      this.rollingKick = this.rollingKick * 0.94 + kickSignal * 0.06;

      const isBeatHit =
        now - this.lastBeatMs > 190 &&
        kickSignal > Math.max(0.14, this.rollingKick * 1.14) &&
        positiveFlux > 0.018;

      if (isBeatHit) {
        const strength = Math.min(
          1.0,
          0.52 + (kickSignal - this.rollingKick) * 2.6 + positiveFlux * 2.8
        );
        this.beatPulse = Math.max(this.beatPulse, strength);
        this.beatPhase += 0.65 + strength * 0.55;
        this.lastBeatMs = now;
      } else {
        this.beatPulse = Math.max(this.beatPulse * 0.905, instantBass * 0.32);
        this.beatPhase += 0.012 + this.smoothedEnergy * 0.028;
      }
    } else {
      this.vocalLevel = 0;
      this.smoothedEnergy *= 0.88;
      this.smoothedBass *= 0.88;
      this.smoothedMid *= 0.88;
      this.beatPulse *= 0.88;
      for (let i = 0; i < this.timeDomain.length; i++) this.timeDomain[i] *= 0.82;
      for (let i = 0; i < this.frequency.length; i++) {
        this.frequency[i] = Math.floor(this.frequency[i] * 0.82);
      }
    }

    return this.analysisFrame(isPlaying);
  }
}

export const audioEngine = new LumeAudioEngine();
