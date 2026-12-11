import React, { useEffect, useRef, useState } from 'react';
import { APP_VERSION } from '../utils/changelog';
import { SPLASH_DURATION_MS } from '../utils/splashTiming';
import { PaletteColors } from '../types';

interface BrandHeroProps {
  variant: 'splash' | 'idle';
  isDark: boolean;
  palette?: PaletteColors;
  exiting?: boolean;
  visible?: boolean;
  onEnter?: () => void;
  onTransitionComplete?: () => void;
}

interface AnchoredStrand {
  i: number;
  side: number;
  phase: number;
  freq: number;
  speed: number;
  amp: number;
  offset: number;
  depth: number;
  delay: number;
  alpha: number;
}

const TOTAL_SEC = SPLASH_DURATION_MS / 1000;
const TAU = Math.PI * 2;
const SEGMENTS = 88;
const LIGHT_LINE_START = [34, 40, 50];
const DARK_LINE_START = [248, 250, 255];

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function smoothstep(a: number, b: number, x: number): number {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// All 89 strands share their endpoints.
function buildAnchoredStrands(): AnchoredStrand[] {
  let seed = 733;
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const lines: AnchoredStrand[] = Array.from({ length: 89 }, (_, i) => {
    const side = i === 0 ? 0 : Math.ceil(i / 2) * (i % 2 ? 1 : -1);
    return {
      i,
      side,
      phase: (rand() - 0.5) * 4,
      freq: 1.15 + rand() * 0.95,
      speed: 0.44 + rand() * 0.48,
      amp: 0.72 + rand() * 0.46,
      offset: (side / 44) * 0.165 + (rand() - 0.5) * 0.008,
      depth: (rand() - 0.33) * 1.4,
      delay: 0.72 + Math.abs(side) * 0.026 + rand() * 0.1,
      alpha: 0.26 + rand() * 0.38,
    };
  });

  lines[0] = {
    i: 0,
    side: 0,
    phase: 0,
    freq: 1.5,
    speed: 0.7,
    amp: 1,
    offset: 0,
    depth: 0,
    delay: 0,
    alpha: 1,
  };

  return [...lines.slice(1).sort((a, b) => b.depth - a.depth), lines[0]];
}

const ORDERED_STRANDS = buildAnchoredStrands();

const U_TABLE = new Float32Array(SEGMENTS + 1);
const ENV_TABLE = new Float32Array(SEGMENTS + 1);
for (let j = 0; j <= SEGMENTS; j++) {
  const u = j / SEGMENTS;
  U_TABLE[j] = u;
  ENV_TABLE[j] = j === 0 || j === SEGMENTS ? 0 : Math.pow(Math.sin(Math.PI * u), 0.86);
}

const SIN_SAMPLES = 8192;
const SIN_TABLE = Float32Array.from({ length: SIN_SAMPLES }, (_, i) => Math.sin(TAU * i / SIN_SAMPLES));
const PHASE_SCALE = SIN_TABLE.length / TAU;
function waveSin(angle: number): number {
  return SIN_TABLE[Math.round(angle * PHASE_SCALE) & (SIN_TABLE.length - 1)];
}

export const BrandHero: React.FC<BrandHeroProps> = ({
  variant,
  isDark,
  palette,
  exiting = false,
  visible = true,
  onEnter,
  onTransitionComplete,
}) => {
  const [rippleOrigin, setRippleOrigin] = useState<Pick<React.CSSProperties, 'left' | 'top'> | null>({
    left: '50%', top: '50%',
  });
  const rippleRef = useRef<SVGCircleElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const doneCalledRef = useRef(false);
  const paletteRef = useRef(palette);
  const darkRef = useRef(isDark);
  const onCompleteRef = useRef(onTransitionComplete);

  paletteRef.current = palette;
  darkRef.current = isDark;
  onCompleteRef.current = onTransitionComplete;

  useEffect(() => {
    if (variant !== 'splash' || !exiting) return;
    const canvas = canvasRef.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) {
      const timer = window.setTimeout(() => onCompleteRef.current?.(), TOTAL_SEC * 1000);
      return () => window.clearTimeout(timer);
    }

    let w = window.innerWidth || 1280;
    let h = window.innerHeight || 800;
    const calcDpr = () => (window.innerWidth >= 900 ? 1 : Math.min(window.devicePixelRatio || 1, 1.25));
    let dpr = calcDpr();

    const resize = () => {
      w = Math.max(1, window.innerWidth);
      h = Math.max(1, window.innerHeight);
      dpr = calcDpr();
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    };
    resize();
    window.addEventListener('resize', resize);

    doneCalledRef.current = false;
    const startMs = performance.now();
    let rafId = 0;
    let lastRippleStroke = '';

    const baseWave = new Float32Array(SEGMENTS + 1);

    const frame = (now: number) => {
      const t = Math.min(TOTAL_SEC, (now - startMs) / 1000);
      const dark = darkRef.current;
      const [br, bg, bb] = paletteRef.current?.beatAccent ?? [126, 212, 232];

      // Target Lume theme accent (boosted for jewel radiance on dark, deepened for crisp contrast on light)
      const themeR = dark ? Math.min(255, Math.round(br + (255 - br) * 0.24)) : Math.max(18, Math.round(br * 0.56));
      const themeG = dark ? Math.min(255, Math.round(bg + (255 - bg) * 0.24)) : Math.max(24, Math.round(bg * 0.56));
      const themeB = dark ? Math.min(255, Math.round(bb + (255 - bb) * 0.24)) : Math.max(32, Math.round(bb * 0.56));

      // Smooth color morph: starts pure crisp white -> blooms into Lume theme color before & during rush
      const colorShift = smoothstep(0.45, 2.0, t);
      const [startR, startG, startB] = dark ? DARK_LINE_START : LIGHT_LINE_START;

      const primR = Math.round(lerp(startR, lerp(startR, themeR, 0.72), colorShift));
      const primG = Math.round(lerp(startG, lerp(startG, themeG, 0.72), colorShift));
      const primB = Math.round(lerp(startB, lerp(startB, themeB, 0.72), colorShift));

      const secR = Math.round(lerp(dark ? 236 : 72, themeR, colorShift));
      const secG = Math.round(lerp(dark ? 242 : 82, themeG, colorShift));
      const secB = Math.round(lerp(dark ? 252 : 96, themeB, colorShift));

      const reach = 1 - Math.pow(1 - clamp01(t / 0.44), 3);
      const wake = smoothstep(0.42, 0.94, t);
      const rush = smoothstep(1.56, 2.86, t);
      const travel = 3.8 * Math.pow(rush, 1.25);
      // Ease the last part of the push so the nearest strands stay in view for the fade.
      const cam = travel - 0.94 * smoothstep(2.1, 3.8, travel);
      const fade = 1 - smoothstep(2.58, 2.96, t);

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      if (fade > 0.004) {
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.lineWidth = 1.15 + rush * 0.45;
        g.strokeStyle = `rgb(${secR}, ${secG}, ${secB})`;
        const halfW = w * 0.5;
        const halfH = h * 0.5;
        const spanW = w * 0.985;
        const yRushOffset = h * 0.018 * rush;
        const boundX = w * 1.45;
        const boundY = h * 1.45;
        for (let j = 0; j <= SEGMENTS; j++) {
          const u = Math.min(U_TABLE[j], reach);
          const phase = TAU * (1.5 * u - 0.7 * t);
          baseWave[j] = Math.sin(phase) + 0.12 * Math.sin(2 * phase + 0.8);
        }

        for (let idx = 0; idx < ORDERED_STRANDS.length; idx++) {
          const l = ORDERED_STRANDS[idx];
          const isPrimary = l.i === 0;
          const split = isPrimary ? 0 : smoothstep(l.delay, l.delay + 0.64, t);
          const alpha = (isPrimary ? 1 : l.alpha * split) * fade;
          if (alpha < 0.012) continue;

          // Early cull: skip secondary strands whose center has already flown well behind/outside camera
          if (!isPrimary && rush > 0.45) {
            const midZ = 2.2 - cam + split * l.depth;
            if (midZ <= 0.08) continue;
            const midPy = halfH + (h * l.offset * split - yRushOffset) * (2.2 / midZ);
            if (Math.abs(midPy - halfH) > h * 1.18) continue;
          }

          g.beginPath();
          let active = false;
          let tipX = 0;
          let tipY = 0;
          let pointCount = 0;
          const phaseOffset = l.phase - TAU * l.speed * t;
          const frequency = TAU * l.freq;
          const swayPhase = t * 1.6 + l.phase;
          // Use the full curve for the lead and for strands passing close to the camera.
          const step = isPrimary || cam > 2.1 ? 1 : 2;

          for (let j = 0; j <= SEGMENTS; j += step) {
            const uRaw = U_TABLE[j];
            const clamped = uRaw >= reach;
            const u = clamped ? reach : uRaw;
            const env = clamped
              ? u === 0 || u === 1
                ? 0
                : Math.pow(Math.sin(Math.PI * u), 0.86)
              : ENV_TABLE[j];

            const f2 = frequency * u + phaseOffset;
            const z = 2.2 - cam + env * split * (l.depth + 0.1 * waveSin(f2 * 0.65));
            const k = 2.2 / z;
            const offsetX = (u - 0.5) * spanW * k;
            if (z <= 0.12 || Math.abs(offsetX) > boundX) {
              active = false;
              if (clamped) break;
              continue;
            }

            const px = halfW + offsetX;
            const ind = waveSin(f2) + 0.15 * waveSin(f2 * 1.73 + 1.2);
            const wave = (baseWave[j] * (1 - split) + ind * l.amp * split) * wake;
            const y = h * env * (0.026 * wave + split * (l.offset + 0.007 * waveSin(9 * u + swayPhase)));
            const py = halfH + (y - yRushOffset) * k;

            // Tight viewport margin clipping avoids slow offscreen Skia line rasterization stalls
            if (!Number.isFinite(px + py) || Math.abs(py - halfH) > boundY) {
              active = false;
              if (clamped) break;
              continue;
            }

            if (active) {
              g.lineTo(px, py);
            } else {
              g.moveTo(px, py);
              active = true;
            }
            pointCount++;
            tipX = px;
            tipY = py;
            if (clamped) break;
          }

          if (isPrimary) {
            g.globalAlpha = 1;
            if (pointCount > 1) {
              g.strokeStyle = `rgba(${themeR}, ${themeG}, ${themeB}, ${(alpha * (dark ? 0.3 : 0.2)).toFixed(3)})`;
              g.lineWidth = 6.4;
              g.stroke();
            }
            const primaryStroke = `rgba(${primR}, ${primG}, ${primB}, ${alpha.toFixed(3)})`;
            g.strokeStyle = primaryStroke;
            g.lineWidth = 2.25;
            g.stroke();
            if (rippleRef.current && primaryStroke !== lastRippleStroke) {
              rippleRef.current.style.stroke = primaryStroke;
              lastRippleStroke = primaryStroke;
            }

            if (pointCount > 0 && t < 0.44) {
              g.beginPath();
              g.arc(tipX, tipY, 2.2, 0, TAU);
              g.fillStyle = dark ? '#ffffff' : '#161e2c';
              g.fill();
            }
          } else if (pointCount > 1) {
            g.globalAlpha = alpha;
            g.stroke();
          }
        }
      }

      if (t < TOTAL_SEC) {
        rafId = requestAnimationFrame(frame);
      } else if (!doneCalledRef.current) {
        doneCalledRef.current = true;
        onCompleteRef.current?.();
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [variant, exiting]);

  if (variant === 'splash') {
    return (
      <div
        className={`lume-splash-screen ${isDark ? 'is-dark' : 'is-light'} ${
          exiting ? 'is-exiting' : ''
        }`}
        onClick={(event) => {
          if (exiting) return;
          if (event.detail > 0) {
            const bounds = event.currentTarget.getBoundingClientRect();
            setRippleOrigin({ left: event.clientX - bounds.left, top: event.clientY - bounds.top });
          }
          onEnter?.();
        }}
        role="button"
        tabIndex={0}
        aria-label="点击进入 Lume"
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      >
        <canvas ref={canvasRef} className="lume-rift-canvas" aria-hidden="true" />
        {exiting && rippleOrigin && (
          <svg
            className="lume-splash-ripple"
            style={rippleOrigin}
            viewBox="0 0 88 88"
            aria-hidden="true"
            focusable="false"
          >
            <circle
              ref={rippleRef}
              cx="44"
              cy="44"
              fill="none"
              stroke={`rgb(${(isDark ? DARK_LINE_START : LIGHT_LINE_START).join(',')})`}
              onAnimationEnd={() => setRippleOrigin(null)}
            />
          </svg>
        )}
        <div className="lume-splash-content">
          <div className="lume-brand-lockup">
            <img
              src="/lume-icon.png"
              alt="Lume"
              className="lume-brand-icon"
              draggable={false}
            />
            <span className="lume-brand-wordmark">Lume</span>
          </div>
          <div className="lume-brand-version">v{APP_VERSION}</div>
          <div className="lume-splash-hint">点击屏幕进入</div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`lume-idle-brand ${isDark ? 'is-dark' : 'is-light'} ${
        visible ? 'is-visible' : 'is-hidden'
      }`}
      aria-hidden={!visible}
    >
      <div className="lume-brand-lockup lume-brand-lockup-idle">
        <img
          src="/lume-icon.png"
          alt="Lume"
          className="lume-brand-icon lume-brand-icon-idle"
          draggable={false}
        />
        <span className="lume-brand-wordmark lume-brand-wordmark-idle">Lume</span>
      </div>
      <div className="lume-brand-version lume-brand-version-idle">v{APP_VERSION}</div>
    </div>
  );
};
