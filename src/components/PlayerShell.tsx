import { useCallback, useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import type { PaletteColors } from '../types';
import { SplashStartContext } from '../utils/splashTiming';
import { BrandHero } from './BrandHero';

interface PlayerShellProps extends Omit<ComponentPropsWithoutRef<'main'>, 'onMouseDown'> {
  palette: PaletteColors;
  canHideControls: boolean;
  skipIntro?: boolean;
  onPlayerKeyDown: (event: KeyboardEvent) => void;
}

export function PlayerShell({
  palette,
  canHideControls,
  skipIntro = false,
  onPlayerKeyDown,
  onMouseMove,
  children,
  ...mainProps
}: PlayerShellProps) {
  const [phase, setPhase] = useState<'showing' | 'exiting' | 'done'>(skipIntro ? 'done' : 'showing');
  const [uiActive, setUiActive] = useState(true);
  const idleTimer = useRef<number | undefined>(undefined);
  const splashStart = useRef<number | null>(skipIntro ? -Infinity : null);

  const enter = useCallback(() => {
    if (splashStart.current !== null) return;
    splashStart.current = performance.now();
    setPhase('exiting');
  }, []);
  const finish = useCallback(() => setPhase('done'), []);
  const pokeUi = useCallback(() => {
    setUiActive(true);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setUiActive(false), 3200);
  }, []);

  useEffect(() => {
    pokeUi();
    return () => window.clearTimeout(idleTimer.current);
  }, [pokeUi]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (!event.defaultPrevented && event.key === 'Escape') {
        onPlayerKeyDown(event);
        return;
      }
      // After scrubbing, E still cycles the scene. Leave range navigation
      // (arrows/Home/End) and all text inputs to the browser.
      const cycleFromScrubber = event.target instanceof HTMLInputElement &&
        event.target.classList.contains('dock-scrubber-input') && event.key.toLowerCase() === 'e' &&
        !event.ctrlKey && !event.altKey && !event.metaKey;
      if (event.defaultPrevented || (tag === 'INPUT' && !cycleFromScrubber) || tag === 'TEXTAREA') return;
      if (phase === 'showing') {
        if (event.code === 'Space' || event.code === 'Enter') {
          event.preventDefault();
          enter();
        }
        return;
      }
      onPlayerKeyDown(event);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, enter, onPlayerKeyDown]);

  return (
    <main
      {...mainProps}
      data-welcome={phase}
      data-controls-visible={phase === 'done' && (!canHideControls || uiActive) ? '' : undefined}
      onMouseMove={(event) => {
        pokeUi();
        onMouseMove?.(event);
      }}
      onMouseDown={pokeUi}
    >
      {phase !== 'done' && (
        <BrandHero
          variant="splash"
          isDark={palette.isDark}
          palette={palette}
          exiting={phase === 'exiting'}
          onEnter={enter}
          onTransitionComplete={finish}
        />
      )}
      <SplashStartContext.Provider value={splashStart}>{children}</SplashStartContext.Provider>
    </main>
  );
}
