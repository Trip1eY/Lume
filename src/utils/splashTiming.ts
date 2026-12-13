import { createContext, useCallback, useContext, type RefObject } from 'react';
import { audioEngine } from '../audio/audioEngine';

export const SPLASH_DURATION_MS = 3020;
export const SplashStartContext = createContext<RefObject<number | null> | null>(null);

// Stagger the background layers so one refresh doesn't have to paint all three.
const FRAME_OFFSET = { atmosphere: 0, spatial: 1 / 3, waveform: 2 / 3 };

export function useStageFrameDue(layer: keyof typeof FRAME_OFFSET) {
  const start = useContext(SplashStartContext);
  return useCallback((now: number, lastDraw: number) => {
    if (!start) return true;
    const elapsed = start.current === null ? 0 : now - start.current;
    // Only the spatial canvas is inside the hidden viewport. Warm it just
    // before the 1940 ms reveal, leaving the visible atmosphere running.
    if (layer === 'spatial' && elapsed < 1840) return false;
    const settled = elapsed >= SPLASH_DURATION_MS + 420;
    if (settled && !audioEngine.element.paused) return true;

    // The curtain obscures the stage during the push. Raise its cadence as it
    // comes into view, then release the cap when the dock finishes sliding in.
    const interval = 1000 / (settled || elapsed < 2500 ? 30 : 60);
    const offset = FRAME_OFFSET[layer];
    return Math.floor(now / interval + offset) !== Math.floor(lastDraw / interval + offset);
  }, [layer, start]);
}
