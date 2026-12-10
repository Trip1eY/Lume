export interface AudioAnalysisFrame {
  timeDomain: Float32Array;
  frequency: Uint8Array;
  energy: number;
  bass: number;
  mid: number;
  beatPulse: number;
  beatPhase: number;
  isPlaying: boolean;
}

class LumeAudioEngine {
  private audio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private timeDomain = new Float32Array(1024);
  private frequency = new Uint8Array(512);

  private smoothedEnergy = 0;
  private smoothedBass = 0;
  private smoothedMid = 0;

  private rollingKick = 0.08;
  private prevKick = 0;
  private beatPulse = 0;
  private beatPhase = 0;
  private lastBeatMs = 0;
  private lastSampleFrameMs = -1;
  private currentSrc = '';

  // External companion mode (SMTC sync with NetEase Cloud Music / QQ Music desktop clients)
  private companionActive = false;
  private companionPlaying = false;

  constructor() {
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
  }

  get element(): HTMLAudioElement {
    return this.audio;
  }

  setCompanionState(active: boolean, isPlaying: boolean): void {
    this.companionActive = active;
    this.companionPlaying = isPlaying;
    if (active && !this.audio.paused) {
      this.audio.pause();
    }
  }

  private ensureGraph(): void {
    if (this.ctx) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.66;
      this.timeDomain = new Float32Array(this.analyser.fftSize);
      this.frequency = new Uint8Array(this.analyser.frequencyBinCount);

      this.sourceNode = this.ctx.createMediaElementSource(this.audio);
      this.sourceNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    } catch (err) {
      console.warn('[LumeAudioEngine] Web Audio graph init warning:', err);
    }
  }

  load(src: string): void {
    if (this.currentSrc === src) return;
    this.currentSrc = src;
    if (!src) {
      this.audio.removeAttribute('src');
      return;
    }
    this.audio.src = src;
    this.audio.load();
    this.rollingKick = 0.08;
    this.prevKick = 0;
    this.beatPulse = 0;
  }

  async play(): Promise<void> {
    this.ensureGraph();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    await this.audio.play();
  }

  pause(): void {
    this.audio.pause();
  }

  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    const max = Number.isFinite(this.audio.duration) ? this.audio.duration : seconds;
    this.audio.currentTime = Math.max(0, Math.min(seconds, max));
  }

  setVolume(volume: number): void {
    this.audio.volume = Math.max(0, Math.min(1, volume));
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

  sample(): AudioAnalysisFrame {
    const now = performance.now();
    const isPlaying = this.companionActive
      ? this.companionPlaying
      : !this.audio.paused && !this.audio.ended;

    if (now - this.lastSampleFrameMs < 12) {
      return {
        timeDomain: this.timeDomain,
        frequency: this.frequency,
        energy: this.smoothedEnergy,
        bass: this.smoothedBass,
        mid: this.smoothedMid,
        beatPulse: this.beatPulse,
        beatPhase: this.beatPhase,
        isPlaying,
      };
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
      return {
        timeDomain: this.timeDomain,
        frequency: this.frequency,
        energy: this.smoothedEnergy,
        bass: this.smoothedBass,
        mid: this.smoothedMid,
        beatPulse: this.beatPulse,
        beatPhase: this.beatPhase,
        isPlaying,
      };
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
      this.smoothedEnergy *= 0.88;
      this.smoothedBass *= 0.88;
      this.smoothedMid *= 0.88;
      this.beatPulse *= 0.88;
      for (let i = 0; i < this.timeDomain.length; i++) this.timeDomain[i] *= 0.82;
      for (let i = 0; i < this.frequency.length; i++) {
        this.frequency[i] = Math.floor(this.frequency[i] * 0.82);
      }
    }

    return {
      timeDomain: this.timeDomain,
      frequency: this.frequency,
      energy: this.smoothedEnergy,
      bass: this.smoothedBass,
      mid: this.smoothedMid,
      beatPulse: this.beatPulse,
      beatPhase: this.beatPhase,
      isPlaying,
    };
  }
}

export const audioEngine = new LumeAudioEngine();
