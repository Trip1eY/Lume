import type { AudioAnalysisFrame } from '../audio/audioEngine';
import type { TweakSettings } from '../types';

export const WATER_SWEEP_SECONDS = 3.2;

export function waterEase(value: number) {
  const u = Math.max(0, Math.min(1, value));
  return u * u * (3 - 2 * u);
}

// Quiet the secondary ripples, sky rings and oscilloscope on the same beat.
// Bring them back as the main crest reaches the edges of the viewport.
export function waterStillness(audio: AudioAnalysisFrame, settings: TweakSettings, reduced: boolean, dim = 1) {
  if (reduced || !settings.showRibbons || settings.spatialEffect !== 'water_ripples' || settings.climaxMode === 'off') return 0;
  const { buildup, buildupPower, releaseAge, releasePower } = audio;
  const sweep = releaseAge / WATER_SWEEP_SECONDS;
  return Math.max(buildup * buildup * waterEase(buildupPower * 2 * dim),
    (1 - waterEase((sweep - 0.20) / 0.37)) * waterEase(releasePower * 2 * dim));
}
