import { CrossfadePlayer } from './crossfadePlayer';
import { BassTransient, lowBandLevel } from './bassTransient';
import { ClimaxEnvelope, neutralMood } from './trackIntelligence';
import type { ClimaxMood } from '../types';

export interface AudioAnalysisFrame {
  timeDomain: Float32Array;
  frequency: Uint8Array;
  energy: number;
  bass: number;
  bassPulse: number;
  bassSerial: number;
  mid: number;
  vocalLevel: number;
  beatPulse: number;
  beatPhase: number;
  isPlaying: boolean;
  climaxWeight: number;
  climaxOnset: number;
  buildup: number;
  buildupPower: number;
  buildupRemaining: number;
  releaseAge: number;
  releasePower: number;
  afterglow: number;
  climaxConfidence: number;
  moodProfile: ClimaxMood;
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
  private bassBins = new Float32Array(8);
  private transient = new BassTransient();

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

  readonly climax = new ClimaxEnvelope();

  constructor() {
    super();
    // All nine backdrops share the same playback clock, including Pure Zen.
    this.climax.setStaged(true);
    for (const event of ['sourcechange', 'seeking', 'seeked', 'pause', 'play', 'crossfadechange']) {
      this.addEventListener(event, () => this.transient.reset());
    }
    this.addEventListener('sourcechange', () => {
      this.climax.setResult(null);
      this.climax.reset(this.mixing);
      this.vocalLevel = 0;
      this.rollingKick = 0.08;
      this.prevKick = 0;
      this.beatPulse = 0;
    });
    this.addEventListener('seeking', () => { this.vocalLevel = 0; this.climax.reset(); });
    this.addEventListener('seeked', () => this.climax.reset());
    this.addEventListener('crossfadechange', () => this.climax.reset(true));
  }


  private analysisFrame(isPlaying: boolean): AudioAnalysisFrame {
    return {
      timeDomain: this.timeDomain,
      frequency: this.frequency,
      energy: this.smoothedEnergy,
      bass: this.smoothedBass,
      bassPulse: this.transient.pulse,
      bassSerial: this.transient.serial,
      mid: this.smoothedMid,
      vocalLevel: isPlaying && !this.element.seeking ? this.vocalLevel : 0,
      beatPulse: this.beatPulse,
      beatPhase: this.beatPhase,
      climaxWeight: this.climax.weight,
      climaxOnset: this.climax.onset,
      buildup: this.climax.buildup,
      buildupPower: this.climax.buildupPower,
      buildupRemaining: this.climax.buildupRemaining,
      releaseAge: this.climax.releaseAge,
      releasePower: this.climax.releasePower,
      afterglow: this.climax.afterglow,
      climaxConfidence: this.climax.confidence,
      moodProfile: this.climax.info?.mood ?? neutralMood,
      isPlaying,
    };
  }

  sample(): AudioAnalysisFrame {
    const now = performance.now();
    const media = this.element;
    const isPlaying = !media.paused && !media.ended;

    if (now - this.lastSampleFrameMs < 12) {
      return this.analysisFrame(isPlaying);
    }
    const dt = this.lastSampleFrameMs < 0 ? 0 : Math.max(0, (now - this.lastSampleFrameMs) / 1000);
    this.lastSampleFrameMs = now;
    this.climax.step(media.currentTime, dt, !isPlaying || media.seeking || this.mixing, media.playbackRate);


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
      const binHz = this.analyser.context.sampleRate / this.analyser.fftSize;
      this.vocalLevel = estimateVocalLevel(this.frequency, binHz, rms);
      if (!media.seeking && !this.mixing) {
        this.analyser.getFloatFrequencyData(this.bassBins);
        this.transient.update(lowBandLevel(this.bassBins, binHz), rms, dt);
      } else {
        this.transient.reset();
      }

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
      this.transient.reset();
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
