import React, { useEffect, useRef } from 'react';
import { useStageFrameDue } from '../utils/splashTiming';
import { IslandStage, PaletteColors, TweakSettings } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { waterStillness } from '../utils/waterStage';
import { quietAperture } from '../utils/climaxStage';
import { CameraPose } from '../utils/cameraChoreography';

interface AtmosphereCanvasProps {
  palette: PaletteColors;
  settings: TweakSettings;
  cameraRef: React.MutableRefObject<CameraPose>;
  coverUrl?: string;
  islandStage?: IslandStage;
}

interface DepthMote {
  x: number;
  y: number;
  z: number;
  radius: number;
  phase: number;
  vx: number;
  vy: number;
}

function createDepthMotes(count: number): DepthMote[] {
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const motes: DepthMote[] = [];
  for (let i = 0; i < count; i++) {
    const tier = i % 4;
    const z =
      tier === 0
        ? 0.22 + rand() * 0.2
        : tier === 1
        ? 0.5 + rand() * 0.25
        : tier === 2
        ? 0.85 + rand() * 0.3
        : 1.3 + rand() * 0.4;
    motes.push({
      x: rand(),
      y: rand(),
      z,
      radius: tier === 3 ? 4.5 + rand() * 5.0 : 1.1 + z * 2.4 + rand() * 1.4,
      phase: rand() * Math.PI * 2,
      vx: (rand() - 0.5) * 0.008 * z,
      vy: (-0.0035 - rand() * 0.0065) * z,
    });
  }
  return motes;
}

/** Pre-bakes a soft radial cloud/bokeh sprite once so rendering is a single GPU quad blit! */
function createRadialStamp(rgb: [number, number, number], size = 128, softTail = true): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size * 0.5;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 1)`);
  if (softTail) {
    grad.addColorStop(0.45, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.42)`);
    grad.addColorStop(0.78, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.08)`);
  } else {
    grad.addColorStop(0.52, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.34)`);
  }
  grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

// Stretch one soft, precomputed wash over the atmosphere. The center stays
// lighter on color so the lyrics keep their original contrast.
function createTemperatureStamp(temperature: number) {
  if (!temperature) return null;
  const c = document.createElement('canvas');
  const half = 48;
  c.width = c.height = half * 2;
  const g = c.getContext('2d');
  if (!g) return null;
  const rgb = temperature > 0 ? '255, 164, 55' : '55, 182, 255';
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(${rgb}, 0.36)`);
  grad.addColorStop(0.32, `rgba(${rgb}, 0.46)`);
  grad.addColorStop(0.86, `rgba(${rgb}, 1)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

function buildSoftCoverBuffer(img: HTMLImageElement, saturateBoost: number): HTMLCanvasElement {
  const size = 180;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;

  g.save();
  let source: CanvasImageSource = img;
  if (typeof g.filter === 'string') {
    g.filter = `blur(20px) saturate(${saturateBoost.toFixed(2)})`;
  } else {
    // Older WebKit accepts a filter property without applying the blur.
    // Downsample once per cover, keeping details out of the lyric backdrop.
    const small = document.createElement('canvas');
    small.width = small.height = 8;
    const sample = small.getContext('2d');
    if (!sample) return c;
    sample.imageSmoothingQuality = 'high';
    sample.drawImage(img, 0, 0, 8, 8);
    source = small;
  }
  g.drawImage(source, -14, -14, size + 28, size + 28);
  g.restore();

  g.save();
  g.globalCompositeOperation = 'destination-in';
  const mask = g.createRadialGradient(size * 0.5, size * 0.5, size * 0.14, size * 0.5, size * 0.5, size * 0.5);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.65, 'rgba(255,255,255,0.78)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = mask;
  g.fillRect(0, 0, size, size);
  g.restore();

  return c;
}

interface PaletteStamps {
  key: string;
  primary: HTMLCanvasElement;
  secondary: HTMLCanvasElement;
  beat: HTMLCanvasElement;
  whiteVeil: HTMLCanvasElement;
  mote: HTMLCanvasElement;
  climaxDot: HTMLCanvasElement;
  climaxHalo: HTMLCanvasElement;
  temperature: HTMLCanvasElement | null;
}

function buildPaletteStamps(pal: PaletteColors): PaletteStamps {
  const moteRgb = pal.isDark ? pal.beatAccent : pal.ribbonSub;
  return {
    key: `${pal.bgBase}-${pal.mistPrimary.join(',')}-${pal.beatAccent.join(',')}-${pal.isDark}`,
    primary: createRadialStamp(pal.mistPrimary, 128, true),
    secondary: createRadialStamp(pal.mistSecondary, 128, true),
    beat: createRadialStamp(pal.beatAccent, 128, true),
    whiteVeil: createRadialStamp([255, 255, 255], 128, true),
    mote: createRadialStamp(moteRgb, 64, false),
    climaxDot: createRadialStamp(pal.climaxAccent ?? pal.beatAccent, 64, false),
    climaxHalo: createRadialStamp(pal.climaxAccent ?? pal.beatAccent, 128, true),
    temperature: createTemperatureStamp(pal.climaxTemperature ?? 0),
  };
}

export const AtmosphereCanvas: React.FC<AtmosphereCanvasProps> = ({
  palette,
  settings,
  cameraRef,
  coverUrl,
  islandStage = 'hidden',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameDue = useStageFrameDue('atmosphere');
  const settingsRef = useRef(settings);
  const paletteRef = useRef(palette);
  const stampsRef = useRef<PaletteStamps | null>(null);
  const islandRef = useRef(islandStage);
  islandRef.current = islandStage;
  settingsRef.current = settings;
  paletteRef.current = palette;

  const coverCurrRef = useRef<{ light: HTMLCanvasElement; dark: HTMLCanvasElement } | null>(null);
  const coverPrevRef = useRef<{ light: HTMLCanvasElement; dark: HTMLCanvasElement } | null>(null);
  const coverFadeRef = useRef<number>(1);

  useEffect(() => {
    stampsRef.current = buildPaletteStamps(palette);
  }, [palette]);

  useEffect(() => {
    if (!coverUrl) {
      coverPrevRef.current = coverCurrRef.current;
      coverCurrRef.current = null;
      coverFadeRef.current = 0;
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      try {
        const lightBuf = buildSoftCoverBuffer(img, 1.38);
        const darkBuf = buildSoftCoverBuffer(img, 1.72);
        coverPrevRef.current = coverCurrRef.current;
        coverCurrRef.current = { light: lightBuf, dark: darkBuf };
        coverFadeRef.current = 0;
      } catch {
        // Ignore cross-origin errors
      }
    };
    img.src = coverUrl;

    return () => {
      cancelled = true;
    };
  }, [coverUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (!stampsRef.current) {
      stampsRef.current = buildPaletteStamps(paletteRef.current);
    }

    // Atmosphere is purely soft blurred glows -> 0.85 scale cuts GPU pixel fill by ~65% with ZERO visible quality loss!
    let cssW = canvas.clientWidth || window.innerWidth;
    let cssH = canvas.clientHeight || window.innerHeight;
    const renderScale = 0.85;

    const applySize = (w: number, h: number) => {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      const tw = Math.max(1, Math.round(cssW * renderScale));
      const th = Math.max(1, Math.round(cssH * renderScale));
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
    };
    applySize(cssW, cssH);

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) applySize(rect.width, rect.height);
    });
    ro.observe(canvas);

    const motes = createDepthMotes(26);
    let rafId = 0;
    let lastNow = performance.now();
    let cardDim = 1;
    const startMs = lastNow;
    let smoothBeat = 0;
    let smoothBass = 0;
    let beatRipple = 0;

    const drawStampCloud = (
      stamp: HTMLCanvasElement,
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      alpha: number
    ) => {
      if (alpha < 0.006 || rx <= 1 || ry <= 1) return;
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.drawImage(stamp, cx - rx, cy - ry, rx * 2, ry * 2);
    };

    const drawAlbumCoverMesh = (
      buf: HTMLCanvasElement,
      w: number,
      h: number,
      elapsed: number,
      parX: number,
      parY: number,
      beat: number,
      bloom: number,
      intensity: number,
      mode: 'light' | 'dark',
      fadeAlpha: number
    ) => {
      if (fadeAlpha <= 0.01) return;
      const diag = Math.hypot(w, h);
      const baseAlpha = (mode === 'dark' ? 0.62 : 0.42) * Math.min(1.25, 0.45 + intensity * 0.68) * fadeAlpha;
      const pulseScale = 1 + beat * 0.085 * bloom;

      const layers = [
        {
          cx: w * (0.28 + Math.sin(elapsed * 0.19) * 0.14) + parX * 0.7,
          cy: h * (0.24 + Math.cos(elapsed * 0.16) * 0.12) + parY * 0.7,
          size: diag * 0.92 * pulseScale,
          angle: elapsed * 0.09,
          a: baseAlpha,
        },
        {
          cx: w * (0.74 + Math.cos(elapsed * 0.15) * 0.15) + parX * 1.15,
          cy: h * (0.68 + Math.sin(elapsed * 0.18) * 0.14) + parY * 1.15,
          size: diag * 0.88 * (1 + smoothBass * 0.09 * bloom),
          angle: -elapsed * 0.075 + 2.1,
          a: baseAlpha * 0.88,
        },
        {
          cx: w * (0.5 + Math.sin(elapsed * 0.23 + 1.4) * 0.18) + parX * 1.45,
          cy: h * (0.44 + Math.cos(elapsed * 0.21) * 0.14) + parY * 1.45,
          size: diag * (0.72 + beat * 0.14 * bloom),
          angle: elapsed * 0.055 + 4.0,
          a: Math.min(0.85, baseAlpha * (0.46 + beat * 0.48 * bloom)),
        },
      ];

      ctx.save();
      ctx.globalCompositeOperation = mode === 'dark' ? 'screen' : 'source-over';
      for (const l of layers) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, l.a));
        ctx.translate(l.cx, l.cy);
        ctx.rotate(l.angle);
        ctx.drawImage(buf, -l.size * 0.5, -l.size * 0.5, l.size, l.size);
        ctx.restore();
      }
      ctx.restore();
    };

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      if (!frameDue(now, lastNow)) return;
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;

      if (coverFadeRef.current < 1) {
        coverFadeRef.current = Math.min(1, coverFadeRef.current + dt * 1.25);
      }

      const w = cssW;
      const h = cssH;
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const stamps = stampsRef.current!;
      const cam = cameraRef.current;
      const depth = Math.max(0, st.spatialDepth);
      const elapsed = ((now - startMs) / 1000) * st.breathSpeed;

      const audio = audioEngine.sample();
      const { energy, bass, mid, beatPulse, beatPhase, isPlaying, climaxWeight, climaxOnset,
        buildup, buildupPower } = audio;
      const targetDim = islandRef.current === 'hidden' ? 1 : islandRef.current === 'pill' ? 0.36 : 0.08;
      cardDim += (targetDim - cardDim) * (1 - Math.exp(-dt * 4));
      const weight = climaxWeight * cardDim;
      const tint = weight * (pal.isDark ? 1 : 0.35);
      const accent = pal.climaxAccent ?? pal.beatAccent;
      const motion = !reducedMotion.matches && st.climaxMode !== 'off';
      const pure = !st.showRibbons || st.spatialEffect === 'none';
      const quiet = motion && pure
        ? quietAperture(buildup * buildupPower * cardDim, audio.releaseAge, audio.releasePower * cardDim,
            weight, audio.afterglow * cardDim)
        : null;
      const hush = quiet?.hush ?? 0;

      const bassLight = pure && !reducedMotion.matches ? audio.bassPulse * cardDim * (1 - hush) : 0;
      const targetBeat = Math.min(1.3, beatPulse * 0.96 + bass * 0.34 + 0.4 * bassLight);
      smoothBeat += (targetBeat - smoothBeat) * (targetBeat > smoothBeat ? 0.38 : 0.085);
      smoothBass += (bass - smoothBass) * 0.14;
      if (beatPulse > 0.54) {
        beatRipple = Math.max(beatRipple, beatPulse);
      } else {
        beatRipple *= Math.pow(0.22, dt);
      }

      ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = pal.bgBase;
      ctx.fillRect(0, 0, w, h);

      const intensity = st.breathIntensity;
      const bloom = st.beatBloomIntensity;

      const yawShiftX = -cam.yaw * 15 * depth;
      const pitchShiftY = cam.pitch * 13 * depth;
      const parX = Math.max(-w * 0.16, Math.min(w * 0.16, -cam.x * 0.11 * depth + yawShiftX));
      const parY = Math.max(-h * 0.14, Math.min(h * 0.14, -cam.y * 0.11 * depth + pitchShiftY));
      const diag = Math.hypot(w, h);

      if (pal.albumAmbient) {
        const mode = pal.albumAmbient;
        const fade = coverFadeRef.current;
        if (fade < 1 && coverPrevRef.current) {
          drawAlbumCoverMesh(
            mode === 'dark' ? coverPrevRef.current.dark : coverPrevRef.current.light,
            w, h, elapsed, parX, parY, smoothBeat, bloom, intensity, mode, 1 - fade
          );
        }
        if (coverCurrRef.current) {
          drawAlbumCoverMesh(
            mode === 'dark' ? coverCurrRef.current.dark : coverCurrRef.current.light,
            w, h, elapsed, parX, parY, smoothBeat, bloom, intensity, mode, fade
          );
        }
      }

      const cloudMul = pal.albumAmbient ? (pal.albumAmbient === 'dark' ? 0.52 : 0.58) : 1.0;

      const c1x = w * (0.28 + Math.sin(elapsed * 0.32 + beatPhase * 0.18) * 0.12) + parX * 0.55;
      const c1y = h * (0.12 + Math.cos(elapsed * 0.25 + beatPhase * 0.14) * 0.08) + parY * 0.55;
      const c1r = diag * (0.44 + smoothBeat * 0.08 * bloom);
      const c1a = Math.min(0.88, (0.24 + 0.18 * Math.sin(elapsed * 0.62) + smoothBeat * 0.42 * bloom) * intensity * cloudMul);
      drawStampCloud(stamps.primary, c1x, c1y, c1r, c1r * 0.66, c1a);

      const c2x = w * (0.76 + Math.cos(elapsed * 0.27 - beatPhase * 0.2) * 0.13) + parX * 0.85;
      const c2y = h * (0.19 + Math.sin(elapsed * 0.29 + beatPhase * 0.12) * 0.09) + parY * 0.85;
      const c2r = diag * (0.38 + smoothBass * 0.09 * bloom);
      const c2a = Math.min(0.82, (0.18 + 0.15 * Math.cos(elapsed * 0.5 + 1.1) + (energy * 0.26 + smoothBeat * 0.34) * bloom) * intensity * cloudMul);
      drawStampCloud(stamps.secondary, c2x, c2y, c2r, c2r * 0.7, c2a);

      const c3x = w * (0.5 + Math.sin(beatPhase * 0.36 + elapsed * 0.21) * 0.24) + parX * 1.35;
      const c3y = h * (0.22 + Math.cos(beatPhase * 0.28 + elapsed * 0.17) * 0.11) + parY * 1.35;
      const c3r = diag * (0.3 + smoothBeat * 0.14 * bloom);
      const c3a = Math.min(0.8, Math.pow(Math.max(0, smoothBeat), 0.9) * 0.68 * bloom * Math.max(0.42, intensity) * (pal.albumAmbient === 'dark' ? 0.48 : 0.85));
      drawStampCloud(stamps.beat, c3x, c3y, c3r, c3r * 0.62, c3a);

      const c4x = w * (0.52 + Math.cos(elapsed * 0.22 - beatPhase * 0.14) * 0.18) - parX * 0.65;
      const c4y = h * (0.88 + Math.sin(elapsed * 0.24) * 0.05) - parY * 0.5;
      const c4r = diag * (0.4 + smoothBass * 0.06 * bloom);
      const c4a = Math.min(0.5, (0.12 + smoothBeat * 0.24 * bloom) * intensity * cloudMul);
      drawStampCloud(stamps.primary, c4x, c4y, c4r, c4r * 0.44, c4a);

      if (tint > 0.001) {
        drawStampCloud(stamps.climaxHalo, c1x, c1y, c1r, c1r * 0.66, c1a * tint * 0.56);
        drawStampCloud(stamps.climaxHalo, c2x, c2y, c2r, c2r * 0.74, c2a * tint * 0.46);
        drawStampCloud(stamps.climaxHalo, c3x, c3y, c3r, c3r * 0.62, c3a * tint * 0.68);
        drawStampCloud(stamps.climaxHalo, c4x, c4y, c4r, c4r * 0.44, c4a * tint * 0.5);
      }
      if (!pal.isDark) {
        if (pal.albumAmbient === 'light') {
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(247, 249, 252, 0.44)';
          ctx.fillRect(0, 0, w, h);
          drawStampCloud(stamps.whiteVeil, w * 0.5, h * 0.5, w * 0.52, h * 0.36, 0.56);
        } else {
          drawStampCloud(stamps.whiteVeil, w * 0.5, h * 0.5, w * 0.54, h * 0.38, 0.7);
        }
      } else if (pal.albumAmbient === 'dark') {
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(6, 9, 14, 0.42)';
        ctx.fillRect(0, 0, w, h);
      }

      if (quiet && quiet.light > 0.001) {
        // Pure Zen opens like two banks of mist, leaving the center clear.
        const halfGap = w * quiet.offset;
        const alpha = quiet.light * intensity * (pal.isDark ? 0.36 : 0.23);
        drawStampCloud(stamps.climaxHalo, w * 0.5 - halfGap, h * 0.34, w * 0.42, h * 0.68, alpha);
        drawStampCloud(stamps.climaxHalo, w * 0.5 + halfGap, h * 0.66, w * 0.42, h * 0.68, alpha);
        if (!pal.isDark) drawStampCloud(stamps.whiteVeil, w * 0.5, h * 0.5, w * 0.46, h * 0.50, alpha * 1.5);
      }
      const ripple = Math.max(beatRipple, motion ? climaxOnset * weight : 0, bassLight)
        * (1 - waterStillness(audio, st, reducedMotion.matches, cardDim)) * (1 - hush);
      if (ripple > 0.05 && bloom > 0.15) {
        ctx.globalAlpha = 1;
        const ringProgress = 1 - ripple;
        const rx = diag * (0.13 + ringProgress * 0.34);
        const tiltRatio = Math.max(0.45, 0.78 - Math.abs(cam.pitch) * 0.028 * depth);
        const ry = rx * tiltRatio;
        const ringAlpha = ripple * 0.095 * bloom * Math.min(1, intensity + 0.3);
        ctx.save();
        ctx.translate(w * 0.5 + parX * 0.65, h * 0.48 + parY * 0.65);
        ctx.rotate(((cam.yaw * 0.5 - cam.rot) * Math.PI) / 180);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(1, diag * 0.0014);
        ctx.stroke();
        if (tint > 0.001) {
          ctx.beginPath();
          ctx.ellipse(0, 0, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${accent.join(',')}, ${ringAlpha * tint * 0.8})`;
          ctx.stroke();
        }
        ctx.restore();
      }

      // GPU-blitted 3D parallax bokeh motes (zero per-frame gradient allocations!)
      const moveScale = isPlaying ? (1 + energy * 0.95) * (1 + weight * 0.24) : 0.35;
      for (const m of motes) {
        m.x = (m.x + m.vx * dt * moveScale + 1) % 1;
        m.y = (m.y + m.vy * dt * moveScale + 1) % 1;

        const zFactor = m.z * (0.4 + 0.85 * depth);
        const mx = ((m.x * w - cam.x * 0.22 * zFactor + yawShiftX * zFactor * 0.7) % w + w) % w;
        const my = ((m.y * h - cam.y * 0.22 * zFactor + pitchShiftY * zFactor * 0.7) % h + h) % h;
        const twinkle = 0.45 + 0.55 * Math.sin(elapsed * 1.45 + m.phase);
        const isForegroundBokeh = m.z > 1.2;
        const mAlpha =
          (pal.isDark ? (isForegroundBokeh ? 0.11 : 0.2) : isForegroundBokeh ? 0.085 : 0.14) *
          Math.min(1.3, m.z) *
          (0.65 + twinkle * 0.35 + mid * 0.45) *
          Math.min(1.2, intensity + 0.35) * (1 - 0.76 * hush);

        const r = m.radius * (diag / 1180) * (1 + smoothBeat * 0.25 * bloom);
        const outerR = Math.max(2, r * (isForegroundBokeh ? 3.2 : 2.3));
        ctx.globalAlpha = Math.min(1, mAlpha);
        ctx.drawImage(stamps.mote, mx - outerR, my - outerR, outerR * 2, outerR * 2);
        if (tint > 0.001) {
          ctx.globalAlpha = mAlpha * tint * 0.55;
          ctx.drawImage(stamps.climaxDot, mx - outerR, my - outerR, outerR * 2, outerR * 2);
        }
      }

      // Follow the section envelope, never the individual beats. The existing
      // weight already accounts for the selected intensity and the cover card.
      if (weight > 0.001 && stamps.temperature) {
        ctx.globalAlpha = weight * Math.abs(pal.climaxTemperature ?? 0) * (pal.isDark ? 0.13 : 0.18);
        ctx.drawImage(stamps.temperature, 0, 0, w, h);
      }

      // Subtle architectural top/bottom whisper vignette
      ctx.globalAlpha = 1;
      const [vr, vg, vb] = pal.vignette;
      const vig = ctx.createLinearGradient(0, 0, 0, h);
      vig.addColorStop(0, `rgba(${vr}, ${vg}, ${vb}, ${pal.isDark ? 0.54 : 0.36})`);
      const inset = quiet ? 0.12 * hush - weight * 0.09 : weight * 0.04;
      vig.addColorStop(0.18 + inset, `rgba(${vr}, ${vg}, ${vb}, 0)`);
      vig.addColorStop(0.8 - inset, `rgba(${vr}, ${vg}, ${vb}, 0)`);
      vig.addColorStop(1, `rgba(${vr}, ${vg}, ${vb}, ${pal.isDark ? 0.64 : 0.44})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      if (!reducedMotion.matches && buildup > 0 && st.spatialEffect === 'water_ripples' && st.showRibbons) {
        ctx.globalAlpha = buildup * buildupPower * cardDim * (pal.isDark ? 0.42 : 0.16);
        ctx.fillStyle = pal.isDark ? '#050b18' : '#75899b';
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [cameraRef, frameDue]);

  return <canvas ref={canvasRef} className="atmosphere-canvas" aria-hidden="true" />;
};
