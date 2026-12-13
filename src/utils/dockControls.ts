import type { ClimaxMode, TweakSettings } from '../types';

export function climaxControls({ climaxMode, showClimaxMarkers }: Pick<TweakSettings, 'climaxMode' | 'showClimaxMarkers'>) {
  const enabled = climaxMode !== 'off';
  return { enabled, showMarkers: enabled && showClimaxMarkers };
}

// Map to the painted rail, including its two ends. Native range controls inset
// their usable area by half of the (invisible) slider thumb on both sides.
export function timeAtPointer(clientX: number, rail: { left: number; width: number }, duration: number) {
  if (rail.width <= 0 || !Number.isFinite(duration) || duration <= 0) return 0;
  // Divide last so an exact whole-second hit stays on that second when formatted.
  const x = clientX - rail.left;
  if (x <= 0) return 0;
  if (x >= rail.width) return duration;
  return x * duration / rail.width;
}

export function toggleClimaxMode(mode: ClimaxMode, previous?: Exclude<ClimaxMode, 'off'>): ClimaxMode {
  if (mode !== 'off') return 'off';
  return previous === 'cinematic' ? 'cinematic' : 'subtle';
}
