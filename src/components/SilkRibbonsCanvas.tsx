import React, { useEffect, useRef } from 'react';
import { useStageFrameDue } from '../utils/splashTiming';
import { WATER_SWEEP_SECONDS, waterEase, waterStillness } from '../utils/waterStage';
import { crestAt, extendProjectedStrip, gratingEntrance, matrixFront, ringOpening } from '../utils/climaxStage';
import { AcousticRing, strandCount } from '../utils/acousticRing';
import { IslandStage, LyricLine, PaletteColors, TweakSettings } from '../types';
import { audioEngine, type AudioAnalysisFrame } from '../audio/audioEngine';
import { mixRgb } from '../utils/colorExtract';
import { findActiveLyricIndex } from '../utils/lrcParser';
import {
  buildCameraBasis,
  CameraBasis,
  CameraPose,
  projectRelative3D,
  sampleSpineAtS,
  ShotPlan,
} from '../utils/cameraChoreography';

interface SilkRibbonsCanvasProps {
  palette: PaletteColors;
  settings: TweakSettings;
  lyricsRef: React.RefObject<LyricLine[]>;
  islandStage: IslandStage;
  shotPlan: ShotPlan;
  cameraRef: React.MutableRefObject<CameraPose>;
  stageScale: number;
}

interface CurvePt {
  x: number;
  y: number;
  u: number;
  zNorm?: number;
}

/** Pre-bakes a crisp luminous glow sprite so 3D particles draw via hardware GPU blits (zero per-frame gradients!) */
function createGlowSprite(rgb: [number, number, number], coreWhite = false, size = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size * 0.5;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  if (coreWhite) {
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.24, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.92)`);
    grad.addColorStop(0.55, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.25)`);
    grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
  } else {
    grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.85)`);
    grad.addColorStop(0.42, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.28)`);
    grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Pre-bakes a crisp 4-point diamond optical star-glint sprite for specular crystal vertices */
function createStarGlintSprite(rgb: [number, number, number], isDark: boolean, size = 72): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size * 0.5;

  // Soft prismatic halo
  const halo = g.createRadialGradient(half, half, 0, half, half, half * 0.72);
  if (isDark) {
    halo.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    halo.addColorStop(0.22, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.58)`);
    halo.addColorStop(0.55, 'rgba(130, 224, 255, 0.16)');
    halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
  } else {
    halo.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    halo.addColorStop(0.26, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.45)`);
    halo.addColorStop(0.6, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.12)`);
    halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
  }
  g.fillStyle = halo;
  g.fillRect(0, 0, size, size);

  // Razor-crisp 4-point optical diamond spikes
  const drawSpike = (rx: number, ry: number, alpha: number) => {
    g.save();
    g.translate(half, half);
    const grad = g.createLinearGradient(-rx, 0, rx, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.42, `rgba(255,255,255,${(alpha * 0.65).toFixed(2)})`);
    grad.addColorStop(0.5, `rgba(255,255,255,${alpha.toFixed(2)})`);
    grad.addColorStop(0.58, `rgba(255,255,255,${(alpha * 0.65).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(-rx, 0);
    g.quadraticCurveTo(0, -ry, rx, 0);
    g.quadraticCurveTo(0, ry, -rx, 0);
    g.closePath();
    g.fill();
    g.restore();
  };

  drawSpike(half * 0.92, half * 0.065, isDark ? 0.95 : 0.85);
  g.save();
  g.translate(half, half);
  g.rotate(Math.PI * 0.5);
  g.translate(-half, -half);
  drawSpike(half * 0.92, half * 0.065, isDark ? 0.95 : 0.85);
  g.restore();

  // Delicate diagonal secondary rays
  g.save();
  g.translate(half, half);
  g.rotate(Math.PI * 0.25);
  g.translate(-half, -half);
  drawSpike(half * 0.44, half * 0.04, isDark ? 0.45 : 0.35);
  g.restore();
  g.save();
  g.translate(half, half);
  g.rotate(-Math.PI * 0.25);
  g.translate(-half, -half);
  drawSpike(half * 0.44, half * 0.04, isDark ? 0.45 : 0.35);
  g.restore();

  return c;
}

/** Pre-bakes a single vertical cylindrical fluted-glass rib overlay (optical Fresnel highlight + concave groove) */
function createFlutedRibOverlay(isDark: boolean, w = 64, h = 8): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return c;
  const grad = g.createLinearGradient(0, 0, w, 0);
  if (isDark) {
    // Architectural smoked reeded glass: delicate pearl catchlight on left ridge -> clear glass -> soft shadow trough
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.24)');
    grad.addColorStop(0.06, 'rgba(235, 246, 255, 0.13)');
    grad.addColorStop(0.26, 'rgba(255, 255, 255, 0.04)');
    grad.addColorStop(0.58, 'rgba(10, 14, 28, 0.03)');
    grad.addColorStop(0.86, 'rgba(6, 10, 22, 0.20)');
    grad.addColorStop(0.96, 'rgba(4, 7, 16, 0.34)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.08)');
  } else {
    // Frosted crystal fluted glass (im.qq.com aesthetic): luminous glass crest + smooth optical bevel + crisp shadow groove
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.56)');
    grad.addColorStop(0.07, 'rgba(255, 255, 255, 0.32)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.10)');
    grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(0.84, 'rgba(28, 42, 82, 0.09)');
    grad.addColorStop(0.95, 'rgba(20, 32, 68, 0.19)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.22)');
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  return c;
}

interface EffectSprites {
  matrixNode: HTMLCanvasElement;
  matrixPeak: HTMLCanvasElement;
  matrixInk: [number, number, number];
  glassColors: [number, number, number][];
  mainDot: HTMLCanvasElement;
  accentDot: HTMLCanvasElement;
  softHalo: HTMLCanvasElement;
  mainHalo: HTMLCanvasElement;
  starGlint: HTMLCanvasElement;
  flutedRibOverlay: HTMLCanvasElement;
  climaxDot: HTMLCanvasElement;
  climaxHalo: HTMLCanvasElement;
  edgeEmitters: [HTMLCanvasElement, HTMLCanvasElement];
  starTrail: string;
  tintedStarTrail: string;
}

function createEdgeEmitter(color: [number, number, number]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  glow.addColorStop(0, 'rgba(255,255,255,0.92)');
  glow.addColorStop(0.26, `rgba(${color.join(',')},0.62)`);
  glow.addColorStop(1, `rgba(${color.join(',')},0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);
  return canvas;
}

// A small, solid center survives downsampling on pale album covers. Keep the
// original wide soft sprites for the out-of-focus foreground lights.
function createMatrixNode(rgb: [number, number, number], dark: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const g = canvas.getContext('2d')!;
  const dot = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  dot.addColorStop(0, dark ? '#fff' : `rgb(${rgb})`);
  dot.addColorStop(0.22, `rgb(${rgb})`);
  dot.addColorStop(0.31, `rgba(${rgb},0.44)`);
  dot.addColorStop(0.58, `rgba(${rgb},0.14)`);
  dot.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = dot;
  g.fillRect(0, 0, 48, 48);
  return canvas;
}

function buildEffectSprites(pal: PaletteColors): EffectSprites {
  const matrixInk = mixRgb(pal.ribbonMain, pal.beatAccent, pal.isDark ? 0.46 : 0.25);
  const glassColors: [number, number, number][] = pal.isDark
    ? [[29, 97, 230], [6, 197, 179], [34, 38, 132], [142, 65, 234], [251, 143, 83], [204, 121, 231]]
    : [[45, 113, 222], [14, 196, 181], [78, 91, 196], [151, 84, 228], [248, 175, 128], [226, 136, 217]];
  glassColors[4] = mixRgb(glassColors[4], pal.beatAccent, 0.26);
  glassColors[5] = mixRgb(glassColors[5], pal.climaxAccent ?? pal.beatAccent, 0.15);
  return {
    glassColors,
    matrixInk,
    matrixNode: createMatrixNode(pal.ribbonMain, pal.isDark),
    matrixPeak: createMatrixNode(matrixInk, pal.isDark),
    mainDot: createGlowSprite(pal.ribbonMain, pal.isDark, 48),
    accentDot: createGlowSprite(pal.beatAccent, pal.isDark, 48),
    softHalo: createGlowSprite(pal.beatAccent, false, 64),
    mainHalo: createGlowSprite(pal.ribbonMain, false, 64),
    starGlint: createStarGlintSprite(pal.beatAccent, pal.isDark, 72),
    climaxDot: createGlowSprite(pal.climaxAccent ?? pal.beatAccent, pal.isDark, 48),
    climaxHalo: createGlowSprite(pal.climaxAccent ?? pal.beatAccent, false, 64),
    starTrail: `rgb(${pal.ribbonMain.join(',')})`,
    tintedStarTrail: `rgb(${pal.beatAccent.join(',')})`,
    edgeEmitters: [
      createEdgeEmitter(glassColors[1]),
      createEdgeEmitter(glassColors[3]),
    ],
    flutedRibOverlay: createFlutedRibOverlay(pal.isDark, 64, 8),
  };
}

function smoothCurvePoints(raw: CurvePt[], passes = 2): CurvePt[] {
  let pts = raw;
  for (let p = 0; p < passes; p++) {
    if (pts.length < 3) break;
    const next: CurvePt[] = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const nxt = pts[i + 1];
      next.push({
        x: prev.x * 0.22 + cur.x * 0.56 + nxt.x * 0.22,
        y: prev.y * 0.22 + cur.y * 0.56 + nxt.y * 0.22,
        u: cur.u,
        zNorm: cur.zNorm,
      });
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

function strokeSmoothCalligraphy(
  ctx: CanvasRenderingContext2D,
  rawPts: CurvePt[],
  maxWidth: number,
  rgb: [number, number, number],
  alpha: number,
  edgeToEdge = false
) {
  if (rawPts.length < 4 || alpha < 0.008) return;
  const pts = smoothCurvePoints(rawPts, 2);
  const n = pts.length;
  const chunks = 22;
  const step = Math.max(1, Math.floor((n - 1) / chunks));

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let c = 0; c < chunks; c++) {
    const i0 = c * step;
    const i1 = c === chunks - 1 ? n - 1 : Math.min(n - 1, (c + 1) * step + 1);
    if (i1 - i0 < 1) continue;

    const midIdx = Math.floor((i0 + i1) * 0.5);
    const u = pts[midIdx].u;
    const zBoost = pts[midIdx].zNorm !== undefined ? 0.52 + pts[midIdx].zNorm! * 0.72 : 1.0;
    const bell = Math.sin(Math.max(0, Math.min(1, u)) * Math.PI);
    const widthEnv = edgeToEdge ? 0.44 + 0.56 * Math.pow(bell, 0.42) : Math.pow(bell, 0.56);
    const alphaEnv = edgeToEdge ? 0.34 + 0.66 * Math.pow(bell, 0.36) : Math.pow(bell, 0.48);
    const organic = 0.86 + 0.14 * Math.sin(u * Math.PI * 3.1);

    const a = Math.min(0.95, alpha * alphaEnv * zBoost);
    const lw = Math.max(0.45, maxWidth * widthEnv * organic * zBoost);
    if (a < 0.007) continue;

    ctx.beginPath();
    const startPt =
      i0 === 0
        ? pts[0]
        : { x: (pts[i0 - 1].x + pts[i0].x) * 0.5, y: (pts[i0 - 1].y + pts[i0].y) * 0.5 };
    ctx.moveTo(startPt.x, startPt.y);

    for (let i = i0; i < i1; i++) {
      const cur = pts[i];
      const nxt = pts[i + 1];
      const mx = (cur.x + nxt.x) * 0.5;
      const my = (cur.y + nxt.y) * 0.5;
      ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
    }
    if (i1 === n - 1) {
      ctx.lineTo(pts[n - 1].x, pts[n - 1].y);
    }

    ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a.toFixed(3)})`;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

interface DotCloudBeacon {
  x: number;
  y: number;
  z: number;
  baseSize: number;
  phase: number;
  tier: number;
}

interface Star3D {
  x: number;
  y: number;
  z: number;
  size: number;
  phase: number;
  tint: boolean;
}

interface GratingPlumeSpec {
  xFrac: number;
  yFrac: number;
  rxFrac: number;
  ryFrac: number;
  driftX: number;
  driftY: number;
  speed: number;
  phase: number;
  colorSlot: 0 | 1 | 2 | 3 | 4 | 5;
  bandIdx: number;
}

const GRATING_SIDES = [0, 1] as const;
const GRATING_WAVES = {
  vocal:   { width: 0.52, speed: 1.30, opacity: 1.12 },
  band:    { width: 1.00, speed: 1.00, opacity: 1.00 },
  ambient: { width: 1.45, speed: 0.78, opacity: 0.62 },
} as const;
type GratingRippleKind = keyof typeof GRATING_WAVES;

interface GratingRippleSpec {
  kind: GratingRippleKind;
  side: 0 | 1; // 0 = left edge emitter, 1 = right edge emitter
  yFrac: number;
  radius: number; // normalized in viewport-width units (0 .. ~1.35)
  maxRadius: number;
  speed: number;
  strength: number; // 0.3..1.25 driven by live audio intensity
  colorSlot: 0 | 1 | 3 | 4 | 5;
}

interface WaterRippleDrop {
  x: number;
  z: number;
  age: number;
  maxAge: number;
  maxRadius: number;
  strength: number;
}

interface WaterSparkleSpec {
  x: number;
  z: number;
  size: number;
  phase: number;
}

interface CorridorSparkSpec {
  wall: 0 | 1 | 2 | 3; // 0=left, 1=right, 2=top, 3=bottom
  pos: number; // -0.9..+0.9 along wall
  z: number;
  speed: number;
  phase: number;
}

function createDotBeacons(count: number): DotCloudBeacon[] {
  let seed = 3079;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const out: DotCloudBeacon[] = [];
  for (let i = 0; i < count; i++) {
    const tier = i % 5 === 0 ? 2 : i % 3 === 0 ? 0 : 1;
    const z =
      tier === 2
        ? -240 + rand() * 210
        : tier === 1
        ? 60 + rand() * 440
        : 480 + rand() * 520;
    const angle = rand() * Math.PI * 2;
    const ring = tier === 2 ? 0.42 + rand() * 0.72 : 0.16 + rand() * 0.95;
    out.push({
      x: Math.cos(angle) * ring * 980,
      y: Math.sin(angle) * ring * 620,
      z,
      baseSize: tier === 2 ? 3.4 + rand() * 3.8 : 1.7 + rand() * 2.3,
      phase: rand() * Math.PI * 2,
      tier,
    });
  }
  return out;
}

function createStars3D(count: number): Star3D[] {
  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const stars: Star3D[] = [];
  for (let i = 0; i < count; i++) {
    stars.push({
      x: (rand() - 0.5) * 2600,
      y: (rand() - 0.5) * 1700,
      z: -240 + rand() * 1450,
      size: 1.0 + rand() * 2.4,
      phase: rand() * Math.PI * 2,
      tint: rand() > 0.58,
    });
  }
  return stars;
}

function createGratingPlumes(): GratingPlumeSpec[] {
  // 8 rich vertical-stretched luminous aurora plumes behind the fluted glass (inspired by im.qq.com optical grating)
  return [
    { xFrac: 0.14, yFrac: 0.24, rxFrac: 0.22, ryFrac: 0.56, driftX: 0.08, driftY: 0.06, speed: 0.24, phase: 0.2, colorSlot: 0, bandIdx: 3 },
    { xFrac: 0.30, yFrac: 0.38, rxFrac: 0.19, ryFrac: 0.64, driftX: 0.09, driftY: 0.07, speed: 0.28, phase: 1.4, colorSlot: 1, bandIdx: 8 },
    { xFrac: 0.48, yFrac: 0.30, rxFrac: 0.23, ryFrac: 0.58, driftX: 0.08, driftY: 0.06, speed: 0.21, phase: 2.6, colorSlot: 2, bandIdx: 14 },
    { xFrac: 0.67, yFrac: 0.42, rxFrac: 0.21, ryFrac: 0.62, driftX: 0.09, driftY: 0.07, speed: 0.26, phase: 3.9, colorSlot: 3, bandIdx: 21 },
    { xFrac: 0.85, yFrac: 0.32, rxFrac: 0.20, ryFrac: 0.60, driftX: 0.08, driftY: 0.06, speed: 0.23, phase: 5.1, colorSlot: 1, bandIdx: 27 },
    { xFrac: 0.24, yFrac: 0.88, rxFrac: 0.32, ryFrac: 0.34, driftX: 0.07, driftY: 0.04, speed: 0.19, phase: 0.9, colorSlot: 4, bandIdx: 5 },
    { xFrac: 0.72, yFrac: 0.86, rxFrac: 0.34, ryFrac: 0.36, driftX: 0.07, driftY: 0.04, speed: 0.22, phase: 4.2, colorSlot: 5, bandIdx: 17 },
    { xFrac: 0.50, yFrac: 0.55, rxFrac: 0.24, ryFrac: 0.50, driftX: 0.11, driftY: 0.05, speed: 0.17, phase: 2.1, colorSlot: 0, bandIdx: 11 },
  ];
}

function createWaterSparkles(count: number): WaterSparkleSpec[] {
  let seed = 5519;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const out: WaterSparkleSpec[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      x: (rand() - 0.5) * 1850,
      z: 60 + rand() * 980,
      size: 1.5 + rand() * 2.5,
      phase: rand() * Math.PI * 2,
    });
  }
  return out;
}

function createCorridorSparks(count: number): CorridorSparkSpec[] {
  let seed = 3947;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const out: CorridorSparkSpec[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      wall: (i % 4) as 0 | 1 | 2 | 3,
      pos: (rand() - 0.5) * 1.72,
      z: -120 + rand() * 1550,
      speed: 72 + rand() * 105,
      phase: rand() * Math.PI * 2,
    });
  }
  return out;
}

function wrapMod(v: number, span: number): number {
  return ((v % span) + span) % span;
}

function lyricVocalWeight(lines: LyricLine[], time: number): number {
  if (!lines.length) return 1;
  const line = lines[findActiveLyricIndex(lines, time)];
  if (!line) return 0.22;
  if (!line.words?.length) return 1;
  const inEcho = line.echoStartTime !== undefined && line.echoEndTime !== undefined &&
    time >= line.echoStartTime && time <= line.echoEndTime;
  const inWord = line.words.some(word =>
    time >= word.startTime - 0.06 && time <= word.endTime + 0.10 && word.text.trim().length > 0);
  return inEcho || inWord ? 1 : 0.3;
}

export const SilkRibbonsCanvas: React.FC<SilkRibbonsCanvasProps> = ({
  palette,
  settings,
  lyricsRef,
  islandStage,
  shotPlan,
  cameraRef,
  stageScale,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameDue = useStageFrameDue('spatial');
  const settingsRef = useRef(settings);
  const paletteRef = useRef(palette);
  const spritesRef = useRef<EffectSprites | null>(null);
  const islandRef = useRef(islandStage);
  const planRef = useRef(shotPlan);
  const scaleRef = useRef(stageScale);

  settingsRef.current = settings;
  paletteRef.current = palette;
  islandRef.current = islandStage;
  planRef.current = shotPlan;
  scaleRef.current = stageScale;

  useEffect(() => {
    spritesRef.current = buildEffectSprites(palette);
  }, [palette]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Feather only the transparent effects layer behind the words. One small
    // mask serves every palette and viewport, including during camera motion.
    const lyricMask = document.createElement('canvas');
    lyricMask.width = lyricMask.height = 96;
    const maskCtx = lyricMask.getContext('2d');
    if (maskCtx) {
      const fade = maskCtx.createRadialGradient(48, 48, 18, 48, 48, 48);
      fade.addColorStop(0, 'rgba(0,0,0,0.9)');
      fade.addColorStop(0.42, 'rgba(0,0,0,0.68)');
      fade.addColorStop(1, 'transparent');
      maskCtx.fillStyle = fade;
      maskCtx.fillRect(0, 0, 96, 96);
    }

    if (!spritesRef.current) {
      spritesRef.current = buildEffectSprites(paletteRef.current);
    }

    let cssW = canvas.clientWidth || window.innerWidth;
    let cssH = canvas.clientHeight || window.innerHeight;
    let viewportW = window.innerWidth;
    let curDpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const applySize = (w: number, h: number) => {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      viewportW = window.innerWidth;
      curDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const tw = Math.max(1, Math.round(cssW * curDpr));
      const th = Math.max(1, Math.round(cssH * curDpr));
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

    const dotBeacons = createDotBeacons(92);
    const stars = createStars3D(290);
    const starHead = { sx: 0, sy: 0, zCam: 0, scale: 0, dof: 0, visible: false };
    const starTail = { ...starHead };
    const gratingPlumes = createGratingPlumes();
    const gratingFieldCanvas = document.createElement('canvas');
    gratingFieldCanvas.width = 180;
    gratingFieldCanvas.height = 102;
    const gratingFieldCtx = gratingFieldCanvas.getContext('2d');
    let gratingBase: CanvasGradient | undefined, gratingDark: boolean | undefined;
    let gratingSmoothEnergy = 0;
    let gratingLeftSmooth = 0;
    let gratingRightSmooth = 0;
    let gratingVoice = 0;
    let gratingVoiceAverage = 0;
    let sinceVocalRipple = 1;
    let vocalArmed = true;
    let nextVocalSide: 0 | 1 = 0;
    const lastGratingRippleT = [-1, -1];
    let gratingRippleSeq = 0;
    const gratingRipples: GratingRippleSpec[] = [
      { kind: 'ambient', side: 0, yFrac: 0.48, radius: 0.22, maxRadius: 1.25, speed: 0.28 * GRATING_WAVES.ambient.speed, strength: 0.82, colorSlot: 1 },
      { kind: 'ambient', side: 1, yFrac: 0.52, radius: 0.46, maxRadius: 1.25, speed: 0.26 * GRATING_WAVES.ambient.speed, strength: 0.72, colorSlot: 3 },
    ];

    const resetGratingVoice = () => {
      gratingVoice = 0;
      gratingVoiceAverage = 0;
      sinceVocalRipple = 1;
      vocalArmed = true;
      nextVocalSide = 0;
    };
    audioEngine.addEventListener('play', resetGratingVoice);
    audioEngine.addEventListener('seeking', resetGratingVoice);
    audioEngine.addEventListener('sourcechange', resetGratingVoice);

    const waterSparkles = createWaterSparkles(48);
    const waterDrops: WaterRippleDrop[] = [
      { x: -180, z: 260, age: 0.5, maxAge: 3.8, maxRadius: 340, strength: 0.9 },
      { x: 240, z: 420, age: 1.7, maxAge: 4.1, maxRadius: 380, strength: 0.78 },
    ];
    let lastWaterDropT = 0;
    let waterDropCounter = 0;

    const corridorSparks = createCorridorSparks(42);
    const corridorWaves: Array<{ z: number; strength: number }> = [{ z: 860, strength: 0.55 }];
    let lastCorridorBeatT = 0;
    let corridorTravelZ = 0;
    let corridorSmoothEnergy = 0;
    let corridorSmoothBeat = 0;

    const ripples: Array<{ age: number; strength: number }> = [];
    let lastRippleBeat = 0;

    let rafId = 0;
    let timeAcc = 1.4;
    let lastNow = performance.now();
    let cardDimFactor = 1.0;
    let weight = 0, tint = 0, onset = 0, previousOnset = 0;
    let bassHit = 0, bassStrike = false, lastBassSerial = 0;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let buildup = 0, buildupPower = 0, releaseAge = Infinity, releasePower = 0, afterglow = 0;
    let entry = false;
    let onsetAge = Infinity;
    let lastEffect: TweakSettings['spatialEffect'] | null = null;
    let frameDt = 0;
    let accent = paletteRef.current.beatAccent;
    let cushionCache: { w: number; h: number; dark: boolean; canvas: HTMLCanvasElement } | undefined;
    let gratingSheenAdvance = 0, lastStereoBeat = -1;
    let lastGlassAge = Infinity;
    const acoustic = new AcousticRing();
    const resetAccentPulse = () => {
      acoustic.reset();
      if (weight > 0 || onset > 0) {
        ripples.length = 0;
        waterDrops.length = 0;
        corridorWaves.length = 0;
        gratingRipples.length = 0;
      }
      onsetAge = Infinity;
      previousOnset = 0;
      lastStereoBeat = -1;
      lastGlassAge = Infinity;
    };
    audioEngine.addEventListener('sourcechange', resetAccentPulse);
    audioEngine.addEventListener('seeking', resetAccentPulse);
    audioEngine.addEventListener('crossfadechange', resetAccentPulse);

    /* ============================================================
       EFFECT 1: Ultra-Smooth GPU-Blitted 3D Dot Matrix (立体点阵)
       Zero per-frame radial gradients -> silky 60/120fps!
       Responds dramatically to spatial_warp Z-tunnel flight!
       ============================================================ */
    const drawDotMatrixEffect = (
      w: number,
      h: number,
      dt: number,
      t: number,
      frequency: Uint8Array,
      energy: number,
      beatPulse: number,
      dim: number,
      basis: CameraBasis,
      sprites: EffectSprites
    ) => {
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const cam = cameraRef.current;
      const depth = Math.max(0.18, st.spatialDepth);
      const sc = scaleRef.current;
      const react = st.ribbonAudioReact;
      const gather = buildup * buildupPower;
      const front = matrixFront(buildup, buildupPower, releaseAge, releasePower);
      const flatten = 1 - 0.62 * gather - 0.25 * afterglow;

      if (entry || bassStrike || (beatPulse > 0.56 && t - lastRippleBeat > 0.36 - 0.18 * weight)) {
        const strength = entry ? 1 + onset * 0.85 : Math.max(beatPulse, bassHit * 1.18);
        if (!entry && ripples.length && ripples[ripples.length - 1].age < 0.18) {
          const current = ripples[ripples.length - 1];
          current.strength = Math.max(current.strength, strength);
        } else {
          ripples.push({ age: 0, strength });
        }
        lastRippleBeat = t;
        while (ripples.length > 3 + Math.round(3 * weight)) ripples.shift();
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        ripples[i].age += dt * (1.25 + energy * 0.45);
        if (ripples[i].age > 2.6) ripples.splice(i, 1);
      }

      // Note: CSS cam.z decreases (-z) as camera flies DEEPER forward -> forwardZ = -cam.z!
      const camOffsetX = cam.x * 0.44 * depth;
      const camOffsetY = cam.y * 0.28 * depth;
      const camForwardZ = -cam.z * 0.92;

      const cols = 24;
      const rows = 16;
      const spacingX = 82;
      const spacingZ = 68;
      const floorY = 192 - camOffsetY * 0.32;

      const wrapX = wrapMod(camOffsetX, spacingX);
      const wrapZ = wrapMod(camForwardZ, spacingZ);

      const grid: Array<Array<{ sx: number; sy: number; zCam: number; scale: number; dof: number; hNorm: number; crest: number; visible: boolean }>> = [];

      for (let r = 0; r < rows; r++) {
        const rowArr = [];
        const rz = -150 + r * spacingZ - wrapZ;
        const rowV = r / (rows - 1);
        const freqBin = Math.min(frequency.length - 1, 2 + Math.floor(rowV * 44));
        const bandVal = (frequency[freqBin] ?? 0) / 255;

        for (let c = 0; c < cols; c++) {
          const rx = (c - (cols - 1) * 0.5) * spacingX - wrapX;
          const wx = rx + camOffsetX;
          const wz = rz + camForwardZ;

          const radialDist = Math.hypot(rx * 0.82, rz - 260);
          // Fold the mesh toward the center before the downbeat. The same band
          // travels back out across the actual 3D nodes, never over the lyrics.
          const crest = front.gain > 0.001 ? front.gain * crestAt(radialDist, front.radius, 148) : 0;
          let rippleHeight = 0;
          for (const rp of ripples) {
            const waveFront = rp.age * 360;
            const d = radialDist - waveFront;
            const env = Math.exp(-(d * d) / 14500) * Math.max(0, 1 - rp.age / 2.6);
            rippleHeight += Math.cos(d * 0.045) * env * 62 * rp.strength * (0.4 + react);
          }

          const harmonic =
            Math.sin(wx * 0.0085 - t * 1.15 + wz * 0.0045) * (28 + energy * 42 * react) +
            Math.cos(wz * 0.011 + t * 0.82 - wx * 0.0055) * (20 + bandVal * 46 * react) +
            Math.sin((wx + wz) * 0.0052 + t * 0.55) * 16;

          const archCurve = -Math.pow((c / (cols - 1) - 0.5) * 2, 2) * 58;
          const lift = (harmonic + rippleHeight) * flatten + crest * (72 - 52 * gather)
            + (weight > 0 ? 24 * weight * Math.sin(radialDist * 0.016 - t * 2.4) : 0);
          const wy = floorY + archCurve - lift * st.ribbonAmplitude * (0.65 + 0.35 * depth);
          const hNorm = Math.max(0, Math.min(1, (lift + 55) / 125));

          const spread = 1 - 0.12 * gather + 0.095 * crest;
          const p = projectRelative3D(rx * spread, wy, 260 + (rz - 260) * spread, basis, 320);
          rowArr.push({ ...p, hNorm, crest });
        }
        grid.push(rowArr);
      }

      // Pass 1: Batched single-path architectural depth filaments (2 draw calls instead of 700!)
      const accentRgb = sprites.matrixInk;
      const subRgb = pal.ribbonMain;
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(0.8, 0.96 * sc);

      ctx.beginPath();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = grid[r][c];
          const b = grid[r][c + 1];
          if (a.visible && b.visible && a.hNorm > 0.44 - 0.18 * weight && a.zCam < 1380 && a.sx > -60 && a.sx < w + 60) {
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
          }
        }
      }
      ctx.strokeStyle = `rgba(${accentRgb},${(0.26 + 0.12 * bassHit) * st.ribbonOpacity * dim})`;
      ctx.stroke();

      ctx.beginPath();
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols; c++) {
          const a = grid[r][c];
          const b = grid[r + 1][c];
          if (a.visible && b.visible && a.hNorm > 0.46 - 0.20 * weight && a.zCam < 1320 && a.sx > -60 && a.sx < w + 60) {
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
          }
        }
      }
      ctx.strokeStyle = `rgba(${subRgb},${(0.145 + 0.07 * bassHit) * st.ribbonOpacity * dim})`;
      ctx.stroke();

      // Pass 2: Hardware-blitted DOF 3D Matrix Dots (zero radial gradient allocations!)
      for (let r = rows - 1; r >= 0; r--) {
        for (let c = 0; c < cols; c++) {
          const p = grid[r][c];
          if (!p.visible || p.sx < -40 || p.sx > w + 40 || p.sy < -40 || p.sy > h + 40) continue;

          const edgeFadeX = Math.sin((c / (cols - 1)) * Math.PI);
          const distFade = Math.max(0, Math.min(1, 1 - (p.zCam - 180) / 1450));
          const nearClipFade = Math.min(1, Math.max(0, (p.zCam - 110) / 150));
          const alpha =
            (0.36 + p.hNorm * 0.78 + beatPulse * 0.18 + bassHit * 0.23) *
            Math.pow(edgeFadeX, 0.42) *
            distFade *
            nearClipFade *
            st.ribbonOpacity *
            dim;
          if (alpha < 0.018) continue;

          const baseRad = (1.7 + p.hNorm * 2.25 + beatPulse * 0.72 * react) * p.scale * sc;
          const isPeak = p.hNorm > 0.56;
          const drawR = Math.max(3.6, baseRad * (2.2 + p.dof * 1.45 + 0.64 * bassHit));
          const sprite = isPeak ? sprites.matrixPeak : sprites.matrixNode;

          ctx.globalAlpha = Math.min(1, alpha * (1 - p.dof * 0.32));
          ctx.drawImage(sprite, p.sx - drawR, p.sy - drawR, drawR * 2, drawR * 2);
          if (p.crest > 0.04) {
            const r = Math.min(32 * sc, drawR * (1.35 + p.crest * 0.78));
            ctx.globalAlpha = Math.min(0.94, alpha * p.crest * 1.85);
            ctx.drawImage(sprites.starGlint, p.sx - r, p.sy - r, r * 2, r * 2);
          }
          if (isPeak && tint > 0.001) {
            ctx.globalAlpha = Math.min(1, alpha * (1 - p.dof * 0.32)) * tint * 0.66;
            ctx.drawImage(sprites.climaxDot, p.sx - drawR, p.sy - drawR, drawR * 2, drawR * 2);
          }
        }
      }

      // Pass 3: Suspended 3D Constellation Bokeh Beacons (fly straight past lens during spatial_warp!)
      const warpStretch = cam.warpIntensity + weight * 0.42;
      for (const b of dotBeacons) {
        const bx = wrapMod(b.x - camOffsetX * (0.55 + b.tier * 0.35) + 1400, 2800) - 1400;
        const by =
          b.y -
          camOffsetY * (0.4 + b.tier * 0.3) +
          Math.sin(t * 0.58 + b.phase) * (24 + energy * 18 * react);
        const bz = wrapMod(b.z - camForwardZ * (0.72 + b.tier * 0.25) + 320, 1380) - 320;
        const p = projectRelative3D(bx, by, bz, basis, 280);
        if (!p.visible || p.sx < -70 || p.sx > w + 70 || p.sy < -70 || p.sy > h + 70) continue;

        const twinkle = 0.65 + 0.35 * Math.sin(t * 1.9 + b.phase);
        const distFade = Math.max(0, Math.min(1, 1 - (p.zCam - 160) / 1480));
        const isForeground = b.tier === 2 && p.zCam < basis.focal * 0.92;
        const alpha = (isForeground ? 0.38 : 0.62) * twinkle * distFade * st.ribbonOpacity * dim;
        if (alpha < 0.018) continue;

        const rad = b.baseSize * p.scale * sc * (1 + beatPulse * 0.24 * react);
        const drawR = Math.max(2.6, rad * (isForeground ? 4.2 : 2.6 + p.dof * 1.6));

        // Optional subtle radial speed streak during high-velocity Z-warp dives!
        if (warpStretch > 0.24 && !isForeground) {
          const prevP = projectRelative3D(bx, by, bz + 42 + warpStretch * 95, basis, 280);
          if (prevP.visible) {
            const len = Math.hypot(p.sx - prevP.sx, p.sy - prevP.sy);
            if (len > 2 && len < 160) {
              ctx.globalAlpha = Math.min(0.65, alpha * warpStretch * 0.72);
              ctx.beginPath();
              ctx.moveTo(prevP.sx, prevP.sy);
              ctx.lineTo(p.sx, p.sy);
              ctx.strokeStyle = `rgb(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]})`;
              ctx.lineWidth = Math.max(0.8, rad * 0.65);
              ctx.stroke();
            }
          }
        }

        ctx.globalAlpha = Math.min(1, alpha);
        const sprite = isForeground ? sprites.softHalo : b.tier === 1 ? sprites.accentDot : sprites.mainDot;
        ctx.drawImage(sprite, p.sx - drawR, p.sy - drawR, drawR * 2, drawR * 2);
      }

      ctx.globalAlpha = 1;
    };

    /* ============================================================
       EFFECT 2: True 3D Helical Calligraphy Ink Ribbons (水墨丝带)
       ============================================================ */
    const drawSilkInkEffect = (
      w: number,
      h: number,
      t: number,
      energy: number,
      beatPulse: number,
      dim: number,
      basis: CameraBasis
    ) => {
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const cam = cameraRef.current;
      const plan = planRef.current;
      const sc = Math.max(0.95, scaleRef.current);
      const depth = Math.max(0.1, st.spatialDepth);
      const react = st.ribbonAudioReact;

      const steps = 84;
      const lenFactor = Math.max(0.75, st.ribbonLength);
      const worldSpanX = Math.max(1300, w * 1.38) * Math.min(1.65, 0.8 + lenFactor * 0.48);
      const ampY = h * 0.2 * st.ribbonAmplitude * (1 + weight * 0.35) * (1 + energy * react * 0.55 + beatPulse * 0.22 * react);
      const camForwardZ = -cam.z;
      // Gather the ink below the text. Release the pressure progressively
      // from left to right, so the stroke unfurls behind the brush tip.
      const gather = buildup * buildupPower;
      const writing = Number.isFinite(onsetAge) && releasePower > 0 && releaseAge < 1.65;
      const brush = releaseAge * 0.81;
      const split = Math.max(0, weight - afterglow * 0.8);

      const build3DRibbon = (
        phase: number,
        baseZ: number,
        zWaveAmp: number,
        yOff: number,
        freq: number,
        parallaxMul: number,
        filament = 0
      ): CurvePt[] => {
        const pts: CurvePt[] = [];
        const shiftZ = wrapMod(camForwardZ * 0.35 * parallaxMul, 620) - 310;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const rx = (u - 0.5) * worldSpanX - ((cam.x * 0.26 * parallaxMul * depth) % 500);
          const open = writing ? waterEase((brush - u) / 0.28) : 1;
          const pinch = Math.max(gather, (1 - open) * releasePower);
          const tip = 4 * open * (1 - open) * releasePower;
          let ry =
            yOff +
            Math.sin(u * Math.PI * 2.1 * freq - t * 0.54 * parallaxMul + phase) * ampY * 0.72 +
            Math.cos(u * Math.PI * 1.25 + t * 0.34 + phase) * ampY * 0.28 -
            cam.y * 0.18 * parallaxMul * depth;
          let rz =
            baseZ +
            Math.cos(u * Math.PI * 1.85 - t * 0.42 + phase * 0.8) * zWaveAmp * depth * (1 + weight * 0.48) +
            shiftZ * 0.35;
          const kick = bassHit * Math.sin(2 * Math.PI * u + phase);
          ry += (h * 0.12 - ry) * pinch * 0.58 - (tip * 0.46 + kick * 0.105) * ampY;
          if (filament) {
            // Two fine threads wind around the very same 3D stroke, then
            // sink back into it as the ink dries.
            const twist = u * Math.PI * 5.2 - t * 0.92;
            const spread = filament * (open * split + tip * 0.82);
            ry += Math.sin(twist) * ampY * 0.32 * spread;
            rz += Math.cos(twist) * 68 * depth * spread + afterglow * 95;
          }
          const p = projectRelative3D(rx, ry, rz, basis, 120);
          if (p.visible) {
            pts.push({ x: p.sx, y: p.sy, u, zNorm: Math.max(0.15, Math.min(1.35, p.scale)) * (1 + 0.42 * tip) });
          }
        }
        return pts;
      };

      const crossDim = st.cameraMode === 'line_guided' ? dim * 0.86 : dim;

      const farStrand = build3DRibbon(2.8, 440, 210, -75, 0.82, 0.65);
      strokeSmoothCalligraphy(ctx, farStrand, 20 * sc, pal.beatAccent, (pal.isDark ? 0.08 : 0.09) * st.ribbonOpacity * crossDim, true);
      strokeSmoothCalligraphy(ctx, farStrand, 1.9 * sc, pal.ribbonSub, 0.26 * st.ribbonOpacity * crossDim, true);

      const mainStrand = build3DRibbon(0.35, 110, 240, 12, 1.04, 1.0);
      const subStrand = build3DRibbon(1.9, 170, 220, 48, 0.92, 0.9);

      if (split > 0.001) {
        for (let side = -1; side <= 1; side += 2) {
          const companion = build3DRibbon(0.35, 110, 240, 12, 1.04, 1.0, side);
          strokeSmoothCalligraphy(ctx, companion, 1.4 * sc, accent, 0.54 * split * st.ribbonOpacity * crossDim, true);
        }
      }
      strokeSmoothCalligraphy(ctx, mainStrand, (15 + 9 * weight) * sc * (1 + beatPulse * 0.22), accent, (pal.isDark ? 0.1 : 0.12) * st.ribbonOpacity * crossDim, true);
      strokeSmoothCalligraphy(ctx, subStrand, 1.5 * sc, pal.ribbonSub, 0.48 * st.ribbonOpacity * crossDim, true);
      strokeSmoothCalligraphy(ctx, mainStrand, (2.35 + 1.25 * bassHit) * sc, pal.ribbonMain, 0.8 * st.ribbonOpacity * crossDim, true);

      if (depth > 0.2) {
        const nearStrand = build3DRibbon(4.5, -135, 140, 105, 0.78, 1.38);
        strokeSmoothCalligraphy(ctx, nearStrand, 10 * sc, pal.beatAccent, (pal.isDark ? 0.08 : 0.07) * st.ribbonOpacity * crossDim, true);
        strokeSmoothCalligraphy(ctx, nearStrand, 2.6 * sc, pal.ribbonMain, (pal.isDark ? 0.2 : 0.15) * st.ribbonOpacity * crossDim, true);
      }

      if (st.cameraMode === 'line_guided' && plan.spine.length > 0) {
        const spanS = 5.6 * Math.max(0.6, st.ribbonLength);
        const headS = Math.min(plan.totalS, cam.ribbonHeadS + 0.9 * st.ribbonLength);
        const tailS = Math.max(0, headS - spanS);

        if (headS - tailS > 0.12) {
          const gSteps = 120;
          const swell = (1 + energy * react * 0.75 + beatPulse * react * 0.32) * st.ribbonAmplitude;
          const mainPts: CurvePt[] = [];
          const compPts: CurvePt[] = [];

          for (let i = 0; i <= gSteps; i++) {
            const u = i / gSteps;
            const s = tailS + (headS - tailS) * u;
            const sp = sampleSpineAtS(plan, s);

            const waveN = Math.sin(s * 1.55 - t * 0.85) * 16 * swell + Math.cos(s * 0.9 + t * 0.42) * 8;
            const waveZ = Math.cos(s * 1.25 - t * 0.65) * 95 * depth;

            const rx = (sp.x + sp.nx * waveN - cam.x) * sc;
            const ry = (sp.y + sp.ny * waveN - cam.y) * sc;
            const rz = -(sp.z * depth - cam.z) * 0.95 + waveZ + 45;

            const p1 = projectRelative3D(rx, ry, rz, basis, 60);
            if (p1.visible) {
              mainPts.push({ x: p1.sx, y: p1.sy, u, zNorm: Math.max(0.25, Math.min(1.4, p1.scale)) });
            }

            const compOff = waveN * 0.55 + Math.sin(s * 2.05 - t * 0.72 + 1.3) * 28 * st.ribbonAmplitude;
            const p2 = projectRelative3D(
              (sp.x + sp.nx * compOff - cam.x) * sc,
              (sp.y + sp.ny * compOff - cam.y) * sc,
              rz + 55 * depth,
              basis,
              60
            );
            if (p2.visible) {
              compPts.push({ x: p2.sx, y: p2.sy, u, zNorm: Math.max(0.2, Math.min(1.2, p2.scale)) });
            }
          }

          strokeSmoothCalligraphy(ctx, mainPts, 15 * (1 + beatPulse * 0.2), pal.beatAccent, (pal.isDark ? 0.09 : 0.11) * st.ribbonOpacity * dim);
          strokeSmoothCalligraphy(ctx, compPts, 1.35 * sc, pal.ribbonSub, 0.46 * st.ribbonOpacity * dim);
          strokeSmoothCalligraphy(ctx, mainPts, 2.25 * sc, pal.ribbonMain, 0.82 * st.ribbonOpacity * dim);
        }
      }
    };

    /* ============================================================
       EFFECT 3: GPU-Blitted 3D Frustum Starlight Cosmos (深空星域)
       Hyper-responsive to Z-warp dives!
       ============================================================ */
    const drawStarlightEffect = (
      w: number,
      h: number,
      dt: number,
      t: number,
      energy: number,
      beatPulse: number,
      dim: number,
      basis: CameraBasis,
      sprites: EffectSprites
    ) => {
      const st = settingsRef.current;
      const cam = cameraRef.current;
      const depth = Math.max(0.2, st.spatialDepth);
      const sc = scaleRef.current;
      const react = st.ribbonAudioReact;

      // In spatial_warp, real camera Z velocity (-cam.velZ) surges starlight forward or backward!
      const warpVelZ = -cam.velZ * 0.85;
      const forwardSpeed =
        (95 + energy * 240 * react + beatPulse * 195 * react) * st.ribbonSpeed * (0.55 + 0.55 * depth) * (1 + 0.72 * weight + 0.48 * onset) +
        warpVelZ;

      // Wind the field inward, then send a spiral front from deep space
      // towards the lens. Never bake the displacement into the star seeds.
      const gather = buildup * buildupPower;
      const launch = releaseAge < 1.65 ? releasePower : 0;
      const drift = reducedMotion.matches ? 0 : weight * 0.12 * Math.sin(t * 0.66) - afterglow * 0.14;
      const trailGain = (1 + weight * 0.85 + onset * 0.35 + bassHit * 0.22) * (1 - 0.5 * gather);
      // In CSS space a dive has negative velZ. It still moves the stars,
      // but contributes no radial streak. Ease in the opposite component
      // through zero instead of reversing the whole trail at a threshold.
      const retreat = Math.max(0, cam.velZ);
      const pull = retreat * retreat / (retreat + 50);
      const exposure = 0.18 * (0.7 + 0.3 * trailGain);
      const trailDz = (28 + beatPulse * 68 * react) * trailGain - pull * exposure;
      // buildCameraBasis rotates only. Account for the same lateral parallax
      // as the heads in world coordinates, without wrapping the tail.
      const parallax = 0.35 * depth;
      const panX = cam.velX * parallax * exposure;
      const panY = cam.velY * parallax * exposure;
      const prevBasis = buildCameraBasis({
        ...cam,
        yaw: cam.yaw - cam.velYaw * exposure * 0.4,
        pitch: cam.pitch - cam.velPitch * exposure * 0.4,
      }, w, h, depth);

      ctx.lineCap = 'round';
      for (let i = 0; i < (weight > 0 ? stars.length : 190); i++) {
        const s = stars[i];
        s.z = wrapMod(s.z - dt * forwardSpeed + 260, 1450) - 260;

        let rx = wrapMod(s.x - cam.x * parallax + 1300, 2600) - 1300;
        let ry = wrapMod(s.y - cam.y * parallax + 850, 1700) - 850;
        let dx = panX, dy = panY;
        const rz = s.z;
        let front = 0;
        if (gather || launch || drift) {
          const near = (1190 - rz) / 1450;
          if (launch) {
            const u = waterEase((releaseAge - near * 0.72) / 0.93);
            front = 4 * u * (1 - u) * launch;
          }
          const radius = 1 - 0.27 * gather + 0.22 * front;
          const turn = (0.25 * gather - 0.18 * front + drift) * (1.15 - near * 0.82);
          const cos = Math.cos(turn) * radius, sin = Math.sin(turn) * radius;
          const x = rx;
          rx = x * cos - ry * sin;
          ry = x * sin + ry * cos;
          dx = panX * cos - panY * sin;
          dy = panX * sin + panY * cos;
        }

        const curP = projectRelative3D(rx, ry, rz, basis, 380, starHead);
        if (!curP.visible || curP.sx < -60 || curP.sx > w + 60 || curP.sy < -60 || curP.sy > h + 60) continue;

        const prevP = projectRelative3D(
          rx + dx - front * (0.13 * rx + 0.065 * ry), ry + dy - front * (0.13 * ry - 0.065 * rx),
          rz + trailDz, prevBasis, 380, starTail
        );

        const distNorm = Math.max(0, Math.min(1, 1 - (curP.zCam - 120) / 1650));
        const twinkle = 0.65 + 0.35 * Math.sin(t * 2.4 + s.phase);
        const alpha = Math.pow(distNorm, 1.15) * twinkle * 0.86 * st.ribbonOpacity * dim * (i < 190 ? 1 : weight);
        if (alpha < 0.015) continue;

        const r = Math.max(0.75, s.size * curP.scale * 1.15 * sc);
        const trailColor = s.tint ? sprites.tintedStarTrail : sprites.starTrail;

        if (prevP.visible) {
          const segLen = Math.hypot(curP.sx - prevP.sx, curP.sy - prevP.sy);
          if (segLen > 1.4) {
            // Roll off lengths above 180px toward 240px without a hard cut.
            const extra = segLen - 180;
            const keep = extra > 0 ? (180 + 60 * extra / (60 + extra)) / segLen : 1;
            ctx.globalAlpha = alpha * 0.62 * waterEase((segLen - 1.4) / 3) * waterEase((prevP.zCam - 48) / 96);
            ctx.beginPath();
            ctx.moveTo(curP.sx + (prevP.sx - curP.sx) * keep, curP.sy + (prevP.sy - curP.sy) * keep);
            ctx.lineTo(curP.sx, curP.sy);
            ctx.strokeStyle = trailColor;
            ctx.lineWidth = Math.max(0.75, r * 0.78);
            ctx.stroke();
          }
        }

        const drawR = r * 2.8 * (1 + bassHit * distNorm * 0.25);
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.drawImage(s.tint ? sprites.accentDot : sprites.mainDot, curP.sx - drawR, curP.sy - drawR, drawR * 2, drawR * 2);
        // A handful of stars catch the light at staggered phases. Keep the
        // longer diffraction spikes out of the lyric band.
        const sparkle = i % 7 === 0 && weight && twinkle > 0.78
          ? weight * waterEase((twinkle - 0.78) / 0.22) * waterEase((distNorm - 0.12) / 0.4) *
            waterEase((Math.abs(curP.sy / h - 0.5) - 0.1) / 0.13) : 0;
        const glint = Math.max(distNorm > 0.72 && twinkle > 0.72 ? weight * twinkle : 0, front, sparkle);
        if (glint > 0.001) {
          const rays = drawR * 1.8 + sc * 24 * sparkle;
          ctx.globalAlpha = Math.min(0.9, alpha * glint + sparkle * 0.52 * st.ribbonOpacity * dim);
          ctx.drawImage(sprites.starGlint, curP.sx - rays, curP.sy - rays, rays * 2, rays * 2);
        }
      }
      ctx.globalAlpha = 1;
    };

    // The spectrum is carried by the threads themselves. Keep a common
    // center in both layouts while the strands cross at different depths.
    const drawAcousticRingsEffect = (
      w: number, h: number, t: number, audio: AudioAnalysisFrame, dim: number,
      basis: CameraBasis, sprites: EffectSprites
    ) => {
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const sc = Math.max(0.8, scaleRef.current);
      const plane = st.lyricStageLayout === 'spatial_plane';
      const opacity = st.ribbonOpacity * dim;
      const gather = buildup * buildupPower;
      const opening = releasePower * ringOpening(releaseAge, 0);
      const tilt = reducedMotion.matches ? 0 : Math.min(1, st.spatialDepth);
      const react = Math.min(1.5, st.ribbonAudioReact * st.ribbonAmplitude * 1.38)
        * (reducedMotion.matches ? 0.3 : 1);
      acoustic.update(audio.frequency, frameDt, react * (1 + weight * 0.38),
        bassHit, opening, audio.timeDomain);
      // Match the 820px / 84vw spatial-plane world and the compact cover
      // when a drawer is open, without measuring the animated DOM per frame.
      const halfCover = w < viewportW - 1 ? 114 : 133;
      const halfWorld = Math.min(410, viewportW * 0.42, w * 0.5 - 42 * sc);
      const base = plane ? Math.min(halfCover * 1.54, h * 0.295, w * 0.4) : Math.min(w * 0.337, h * 0.278);
      const radius = base * (1 - 0.067 * gather + 0.045 * opening + 0.026 * bassHit + weight * 0.018);
      const cx = w * 0.5 - (plane ? Math.max(0, halfWorld - halfCover + 6) : 0);
      const cy = h * 0.5 - (plane ? 43 * sc + 33 : 14 * sc);
      const headroom = Math.max(0, (cy - 12) / radius - 1);
      const ink = `rgb(${sprites.matrixInk})`;
      const rim = `rgb(${pal.ribbonMain})`;
      const light = pal.isDark ? `rgb(${accent})` : `rgb(${pal.ribbonSub})`;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(basis.sinR * 0.22 * tilt);
      ctx.scale(1 - Math.abs(basis.sinY) * 0.055 * tilt, 1 - Math.abs(basis.sinP) * 0.06 * tilt);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const clock = reducedMotion.matches ? 0 : t;
      const spread = 1 - 0.48 * gather + 0.2 * weight + 0.24 * bassHit;
      const { x, y } = acoustic;
      const last = x.length - 1;
      for (let strand = strandCount - 1; strand >= 0; strand--) {
        const release = releasePower * ringOpening(releaseAge, strand);
        acoustic.projectStrand(strand, clock, tilt, basis.sinY * 0.48, basis.sinP * 0.48,
          spread + 0.25 * release, release, headroom);

        // Close on the same midpoint at which the first spline starts. Each
        // path is stroked once, with no circular base or opaque spectrum fill.
        const lead = strand === 0 || strand === 3;
        ctx.beginPath();
        ctx.moveTo((x[last] + x[0]) * radius / 2, (y[last] + y[0]) * radius / 2);
        for (let k = 0; k <= last; k++) {
          const next = k === last ? 0 : k + 1;
          ctx.quadraticCurveTo(x[k] * radius, y[k] * radius,
            (x[k] + x[next]) * radius / 2, (y[k] + y[next]) * radius / 2);
        }
        ctx.closePath();
        ctx.strokeStyle = lead ? rim : strand % 2 ? ink : light;
        ctx.lineWidth = Math.max(0.68, (lead ? 1.29 : 0.93) * sc * (1 + 0.17 * bassHit + 0.18 * release));
        ctx.globalAlpha = opacity * ((lead ? 0.78 : 0.52) + release * 0.17);
        ctx.stroke();

        if (lead && !reducedMotion.matches) {
          // Carry a glint along the actual wire, never across the center.
          const position = (clock * (strand ? 0.078 : 0.096) + strand * 0.18) % 1 * x.length;
          const k = Math.floor(position), next = (k + 1) % x.length;
          const gx = x[k] + (x[next] - x[k]) * (position - k);
          const gy = y[k] + (y[next] - y[k]) * (position - k);
          const r = (6 + 4 * bassHit + 6 * release) * sc;
          ctx.globalAlpha = opacity * (0.68 + 0.26 * bassHit);
          ctx.drawImage(sprites.matrixPeak, gx * radius - r, gy * radius - r, 2 * r, 2 * r);
        }
      }
      ctx.restore();
      if (plane) {
        // Protect the caption below the cover and the leading edge of the
        // text column, including while the 3D plane rocks towards the camera.
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        const r = halfCover;
        ctx.drawImage(lyricMask, cx - r * 2.45, cy + r * 0.55, r * 4.9, r * 1.65);
        ctx.drawImage(lyricMask, cx + r * 0.84, cy - r * 2.4, r * 1.78, r * 4.8);
        ctx.restore();
      }
    };
    /* ============================================================
       EFFECT 5: True 3D Perspective Aurora Curtains (极光波纹)
       ============================================================ */
    const drawAuroraWaveEffect = (
      h: number,
      t: number,
      frequency: Uint8Array,
      energy: number,
      beatPulse: number,
      dim: number,
      basis: CameraBasis
    ) => {
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const cam = cameraRef.current;
      const depth = Math.max(0.18, st.spatialDepth);
      const sc = scaleRef.current;
      const react = st.ribbonAudioReact;

      const layers = weight > 0.001 ? 16 : 11;
      const cols = 48;
      const camForwardZ = -cam.z * 0.65;
      const gather = buildup * buildupPower;
      const rising = Number.isFinite(onsetAge) && releasePower > 0 && releaseAge < 2.3;
      const folds = Math.max(0, weight - afterglow * 0.82);
      const kickLift = bassHit * Math.min(23, h * 0.026) * st.ribbonAmplitude;
      const drift = 310 * Math.tanh(cam.x / 1240);

      for (let r = layers - 1; r >= 0; r--) {
        const v = r < 11 ? r / 10 : (r - 10.75) / 5;
        const rz = wrapMod(-40 + v * 920 * (0.65 + 0.35 * depth) - camForwardZ + 120, 1040) - 120;
        // Cross the depth wrap out of sight rather than popping to the front.
        const visibility = waterEase((rz + 120) / 76) * waterEase((920 - rz) / 92);
        if (visibility < 0.002) continue;
        const bin = Math.min(frequency.length - 1, 2 + r * 4);
        const rowEnergy = ((frequency[bin] ?? 0) / 255) * react;
        // Roll the opening through successive curtains, from the horizon
        // toward the camera. Leave the nearer folds gathered until it arrives.
        const unfurl = rising ? waterEase((releaseAge - (1 - v) * 1.25) / 1.04) : 1;
        const held = Math.max(gather, (1 - unfurl) * releasePower);
        const lift = 4 * unfurl * (1 - unfurl) * releasePower;
        const settle = afterglow * (0.25 + v * 0.75);
        const sweepHeight = Math.min(h, 1080) * 0.22 * lift * st.ribbonAmplitude
          + kickLift * (1 - 0.58 * v) * (1 - held);

        const pts: CurvePt[] = [];
        for (let c = 0; c <= cols; c++) {
          const u = c / cols;
          const rx = (u - 0.5) * 2350 - drift * (1.2 - v * 0.6);
          const env = Math.sin(u * Math.PI);
          const ridge =
            Math.sin(u * Math.PI * 3.4 - t * 0.85 + r * 0.58) * (42 + energy * 55 * react) +
            Math.cos(u * Math.PI * 5.8 + t * 0.52 - r * 0.42) * (18 + rowEnergy * 52 + beatPulse * 24) + folds * 18 * Math.sin(u * Math.PI * 11.6 - t * 1.4 + r * 0.8);
          const baseY = 85 + (v - 0.35) * 165 - ridge * env * st.ribbonAmplitude - cam.y * 0.14;
          // Lift the flanks more than the central text area, then let the
          // distant curtains float gently back down in the afterglow.
          const wings = env * (4.28 - 4 * env);
          const ry = baseY + (136 - baseY) * held * 0.56 - sweepHeight * wings + settle * 48 * env;
          const p = projectRelative3D(rx, ry, rz, basis, 280);
          if (p.visible) {
            pts.push({ x: p.sx, y: p.sy, u, zNorm: Math.max(0.25, Math.min(1.25, p.scale)) });
          }
        }

        if (pts.length < 4) continue;
        extendProjectedStrip(pts, basis.cx * 2);
        const depthFade = Math.sin(v * Math.PI) * 0.8 + 0.2;
        const baseAlpha = (0.14 + depthFade * 0.44 + rowEnergy * 0.18) * st.ribbonOpacity * dim *
          (r < 11 ? 1 : folds) * (1 - 0.24 * held) * visibility;
        const isHero = r === 4 || r === 5;
        const rgb = r % 3 === 0 ? pal.beatAccent : isHero ? pal.ribbonMain : pal.ribbonSub;

        const smooth = smoothCurvePoints(pts, 1);
        const minY = smooth.reduce((acc, p) => Math.min(acc, p.y), h);
        const curtainDrop = 80 * (1.2 - v * 0.65) * sc * (1 + weight * 0.6 - held * 0.48 + lift * 0.86 + settle * 0.28);
        const grad = ctx.createLinearGradient(0, minY, 0, minY + curtainDrop * 2.0);
        grad.addColorStop(0, `rgba(${accent.join(',')}, ${(baseAlpha * (pal.isDark ? 0.24 : 0.16)).toFixed(3)})`);
        if (weight > 0.001) grad.addColorStop(0.48, `rgba(${pal.beatAccent.join(',')}, ${baseAlpha * (pal.isDark ? 0.125 : 0.083)})`);
        grad.addColorStop(1, `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, 0)`);

        ctx.beginPath();
        ctx.moveTo(smooth[0].x, smooth[0].y);
        for (let i = 1; i < smooth.length; i++) ctx.lineTo(smooth[i].x, smooth[i].y);
        ctx.lineTo(smooth[smooth.length - 1].x, smooth[smooth.length - 1].y + curtainDrop);
        ctx.lineTo(smooth[0].x, smooth[0].y + curtainDrop);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        strokeSmoothCalligraphy(ctx, pts, (isHero ? 2.1 : 1.15) * sc, rgb, baseAlpha, true);
        if (lift > 0.01) {
          // Stretch the cached glow down the two illuminated folds. Vary
          // placement by row, never by frame, so each shaft stays attached.
          const width = (26 + 18 * lift) * sc;
          const height = curtainDrop * 1.32;
          const offset = 0.19 + (r % 5) * 0.023;
          for (let side = -1; side <= 1; side += 2) {
            const point = smooth[Math.round((0.5 + side * offset) * (smooth.length - 1))];
            const edge = Math.min(1, Math.abs(point.x - basis.cx) / Math.max(1, basis.cx * 0.32));
            ctx.globalAlpha = Math.min(1, baseAlpha * lift * edge * (pal.isDark ? 0.84 : 0.48));
            ctx.drawImage(spritesRef.current!.climaxHalo, point.x - width / 2, point.y - height * 0.24, width, height);
          }
          ctx.globalAlpha = 1;
        }
      }
    };

    /* ============================================================
       EFFECT 6: 3D Fluted-Glass Optical Grating + Dual Acoustic Ripples (流光光栅)
       Inspired by im.qq.com architectural reeded/fluted glass + dual
       left/right edge audio-driven wave emitters that send concentric
       luminous ripples propagating across and optically refracting
       through every vertical cylindrical glass flute!
       ============================================================ */
    const drawOpticalGratingEffect = (
      w: number,
      h: number,
      dt: number,
      t: number,
      audio: AudioAnalysisFrame,
      dim: number,
      sprites: EffectSprites
    ) => {
      if (!gratingFieldCtx) return;
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const cam = cameraRef.current;
      const depth = Math.max(0.2, st.spatialDepth);
      const sc = scaleRef.current;
      const react = st.ribbonAudioReact;
      const isDark = pal.isDark;

      const { frequency, energy, beatPulse, isPlaying, vocalLevel } = audio;
      let leftSum = 0;
      for (let b = 1; b <= 10; b++) leftSum += frequency[b] ?? 0;
      const leftBand = (leftSum / (10 * 255)) * Math.max(0.25, react);
      let rightSum = 0;
      for (let b = 12; b <= 32; b++) rightSum += frequency[b] ?? 0;
      const rightBand = (rightSum / (21 * 255)) * Math.max(0.25, react);

      const smoothRate = 1 - Math.exp(-dt * 4.6);
      gratingSmoothEnergy += (energy * react - gratingSmoothEnergy) * smoothRate;
      gratingLeftSmooth += (leftBand - gratingLeftSmooth) * smoothRate;
      gratingRightSmooth += (rightBand - gratingRightSmooth) * smoothRate;

      // Only the accent trigger follows vocals. Sustained bands and ambient waves keep their own clocks.
      const voiceTarget = isPlaying && react > 0 ? vocalLevel * react *
        lyricVocalWeight(lyricsRef.current, audioEngine.element.currentTime + st.lyricOffsetMs / 1000) : 0;
      const voiceRate = voiceTarget > gratingVoice ? 28 : 12;
      gratingVoice += (voiceTarget - gratingVoice) * (1 - Math.exp(-dt * voiceRate));
      gratingVoiceAverage += (gratingVoice - gratingVoiceAverage) * (1 - Math.exp(-dt * 2.6));
      const vocalAccent = gratingVoice - gratingVoiceAverage;
      sinceVocalRipple += dt;
      if (vocalAccent < 0.012) vocalArmed = true;
      const vocalOnset = voiceTarget > 0.12 && vocalAccent > 0.045 && vocalArmed && sinceVocalRipple >= 0.2;
      const vocalSide = nextVocalSide;
      if (vocalOnset) {
        vocalArmed = false;
        sinceVocalRipple = 0;
        nextVocalSide = vocalSide === 0 ? 1 : 0;
      }

      const leftYFrac = 0.5 + Math.sin(t * 0.34) * 0.08;
      const rightYFrac = 0.5 + Math.cos(t * 0.31) * 0.08;
      const intro = gratingEntrance(audio.buildupRemaining, buildup, buildupPower,
        releaseAge, releasePower, lastGlassAge);
      lastGlassAge = intro.age;
      const { gather, travel, opening, burst, front } = intro;
      const stereo = intro.entry || (intro.age >= 0 && weight > 0.1 && beatPulse > 0.72 && t - lastStereoBeat > 0.28);
      if (stereo) lastStereoBeat = t;
      for (const side of GRATING_SIDES) {
        const left = side === 0;
        const band = left ? leftBand : rightBand;
        const elapsed = t - lastGratingRippleT[side];
        let kind: GratingRippleKind;
        if (vocalOnset && side === vocalSide) kind = 'vocal';
        else if (stereo || (band > (left ? 0.28 : 0.26) && elapsed > (left ? 0.62 - 0.34 * weight : 0.68 - 0.40 * weight))) kind = 'band';
        else if (elapsed > (left ? 2.35 : 2.55)) kind = 'ambient';
        else continue;

        lastGratingRippleT[side] = t;
        gratingRippleSeq++;
        const intensity = kind === 'vocal'
          ? Math.min(1.22, 0.45 + gratingVoice + vocalAccent * 0.55)
          : Math.min(1.22, 0.36 + band * (left ? 1.15 : 1.25) + beatPulse * (left ? 0.35 : 0.28) * react);
        const alternateTint = gratingRippleSeq % 2 === 0;
        gratingRipples.push({
          kind, side,
          yFrac: left ? leftYFrac : rightYFrac,
          radius: 0.015,
          maxRadius: 1.05 + intensity * 0.34,
          speed: ((left ? 0.22 : 0.21) + intensity * 0.16) * Math.max(0.45, st.ribbonSpeed) * GRATING_WAVES[kind].speed,
          strength: intensity + (stereo ? 0.42 * (intro.entry ? releasePower : weight) : 0),
          colorSlot: kind === 'vocal' ? 5 : left ? (alternateTint ? 1 : 0) : (alternateTint ? 3 : 4),
        });
      }

      while (gratingRipples.length > 10 + Math.round(8 * weight)) gratingRipples.shift();
      for (let i = gratingRipples.length - 1; i >= 0; i--) {
        gratingRipples[i].radius += dt * gratingRipples[i].speed;
        if (gratingRipples[i].radius >= gratingRipples[i].maxRadius) {
          gratingRipples.splice(i, 1);
        }
      }

      const breath = 1 + gratingSmoothEnergy * 0.24 + Math.min(0.25, beatPulse * 0.14 * react);
      const fw = gratingFieldCanvas.width;
      const fh = gratingFieldCanvas.height;

      // The two wavefronts meet on the downbeat, then cross and exchange
      // colours. Keep their paths on the playback clock, independent of the
      // user's ribbon speed and the intensity of a particular refrain.
      const radiance = Math.max(gather, burst);
      const focusY = 0.46 + Math.sin(t * 0.26) * 0.04;
      const sustain = Math.min(1, weight + afterglow * 0.68) * waterEase(intro.age / 0.42);
      const spread = 1 - gather * 0.34 + burst * opening * 0.24 + sustain * 0.09;

      // Keep the glass shadows neutral and the two sides spectrally distinct.
      // Album warmth belongs in the amber edge light, not every pigment.
      const paletteSlots = sprites.glassColors;
      if (!gratingBase || gratingDark !== isDark) {
        gratingDark = isDark;
        gratingBase = gratingFieldCtx.createLinearGradient(0, 0, fw, fh);
        gratingBase.addColorStop(0, isDark ? '#030e1c' : '#639cce');
        gratingBase.addColorStop(0.34, isDark ? '#061d3d' : '#80bbc8');
        gratingBase.addColorStop(0.64, isDark ? '#0e0d2b' : '#988ac8');
        gratingBase.addColorStop(1, isDark ? '#271128' : '#e3a486');
      }
      const bgGrad = gratingBase;
      gratingFieldCtx.globalCompositeOperation = 'source-over';
      gratingFieldCtx.fillStyle = bgGrad;
      gratingFieldCtx.fillRect(0, 0, fw, fh);

      const camParallaxX = -cam.x * 0.00024 * depth + cam.yaw * 0.18;
      const camParallaxY = -cam.y * 0.0002 * depth + cam.pitch * 0.14;

      // Paint the colored plumes normally. Additive blending here bleached
      // overlapping colors and let brown cover light muddy the dark gaps.
      for (const pl of gratingPlumes) {
        const bin = Math.min(frequency.length - 1, pl.bandIdx);
        const bandAmp = ((frequency[bin] ?? 0) / 255) * react;
        const baseX =
          (pl.xFrac +
            Math.sin(t * pl.speed + pl.phase) * pl.driftX * st.ribbonAmplitude +
            camParallaxX) *
          fw;
        const cx = fw * 0.5 + (baseX - fw * 0.5) * spread;
        const cy =
          (pl.yFrac +
            Math.cos(t * pl.speed * 0.85 + pl.phase) * pl.driftY * st.ribbonAmplitude +
            camParallaxY) *
          fh;
        const rx = pl.rxFrac * fw * (0.76 + bandAmp * 0.19) * (1 - 0.32 * gather);
        const ry = pl.ryFrac * fh * (0.96 + gratingSmoothEnergy * 0.16);
        const col = paletteSlots[pl.colorSlot];
        const peakA = Math.min(0.96, (isDark ? 0.93 : 0.74) * (0.9 + bandAmp * 0.28)) * (1 - 0.57 * gather);

        gratingFieldCtx.save();
        gratingFieldCtx.translate(cx, cy);
        gratingFieldCtx.scale(1, ry / Math.max(1, rx));
        const g = gratingFieldCtx.createRadialGradient(0, 0, 0, 0, 0, rx);
        g.addColorStop(0, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${peakA.toFixed(3)})`);
        g.addColorStop(0.46, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(peakA * 0.56).toFixed(3)})`);
        g.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
        gratingFieldCtx.fillStyle = g;
        gratingFieldCtx.fillRect(-rx, -rx, rx * 2, rx * 2);
        gratingFieldCtx.restore();
      }

      // 1B. Paint Left & Right Acoustic Wave-Emitter Halos + Soft Feathered Circular Ripples BEHIND the Fluted Glass!
      gratingFieldCtx.globalCompositeOperation = 'screen';
      const aspectScaleY = (fh / Math.max(1, fw)) * (w / Math.max(1, h));
      const drawEmitterGlow = (ex: number, ey: number, amp: number, col: [number, number, number]) => {
        const er = fw * (0.14 + amp * 0.16);
        const g = gratingFieldCtx.createRadialGradient(ex, ey, 0, ex, ey, er);
        const a = Math.min(isDark ? 0.85 : 0.48, (isDark ? 0.44 : 0.28) + amp * (isDark ? 0.48 : 0.28));
        g.addColorStop(0, `rgba(255, 255, 255, ${(a * (isDark ? 0.82 : 0.55)).toFixed(3)})`);
        g.addColorStop(0.32, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(a * 0.72).toFixed(3)})`);
        g.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
        gratingFieldCtx.fillStyle = g;
        gratingFieldCtx.fillRect(ex - er, ey - er, er * 2, er * 2);
      };
      drawEmitterGlow(0, leftYFrac * fh, gratingLeftSmooth, paletteSlots[1]);
      drawEmitterGlow(fw, rightYFrac * fh, gratingRightSmooth, paletteSlots[3]);

      for (const rp of gratingRipples) {
        const prog = rp.radius / rp.maxRadius;
        const profile = GRATING_WAVES[rp.kind];
        const vocalGain = rp.kind === 'vocal' ? 1 + 0.6 * sustain : 1 - 0.22 * weight;
        const fade = Math.pow(Math.max(0, 1 - prog), 1.45) * rp.strength * profile.opacity * vocalGain;
        if (fade < 0.03) continue;
        const ox = rp.side === 0 ? 0 : fw;
        const oy = rp.yFrac * fh;
        const rPx = rp.radius * fw;
        const bandHalf = Math.max(4.5, (7.5 + rp.strength * 6.5) * (1 - prog * 0.25)) * profile.width;
        const rIn = Math.max(0, rPx - bandHalf);
        const rOut = rPx + bandHalf;
        const col = paletteSlots[rp.colorSlot];

        // True circular radial-feathered optical wave ring (no hard stroke edges, zero white blowout!)
        gratingFieldCtx.save();
        gratingFieldCtx.translate(ox, oy);
        gratingFieldCtx.scale(1, aspectScaleY);
        const ringGrad = gratingFieldCtx.createRadialGradient(0, 0, rIn, 0, 0, rOut);
        const peakA = Math.min(isDark ? 0.57 : 0.42, fade * (isDark ? 0.42 : 0.30));
        ringGrad.addColorStop(0, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
        ringGrad.addColorStop(0.36, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(peakA * 0.72).toFixed(3)})`);
        ringGrad.addColorStop(
          0.52,
          isDark
            ? `rgba(${Math.min(255, col[0] + 28)}, ${Math.min(255, col[1] + 28)}, ${Math.min(255, col[2] + 28)}, ${peakA.toFixed(3)})`
            : `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(peakA * 0.92).toFixed(3)})`
        );
        ringGrad.addColorStop(0.72, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(peakA * 0.45).toFixed(3)})`);
        ringGrad.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
        gratingFieldCtx.fillStyle = ringGrad;
        gratingFieldCtx.beginPath();
        gratingFieldCtx.arc(0, 0, rOut, 0, Math.PI * 2);
        gratingFieldCtx.fill();
        gratingFieldCtx.restore();
      }
      gratingFieldCtx.globalCompositeOperation = 'source-over';

      // Dispersion belongs behind the glass. A narrow pearl crest splits into
      // a teal/violet leading edge and a second, softer, rose-coloured fringe.
      // The two gradients are confined to the small light field (180 x 102).
      if (radiance > 0.001 || sustain > 0.001) {
        const field = gratingFieldCtx;
        field.save();
        field.globalAlpha = Math.min(0.62, (isDark ? 0.47 : 0.30) * gather + 0.17 * sustain);
        field.fillStyle = isDark ? '#060d28' : '#687bb8';
        field.fillRect(0, 0, fw, fh);
        if (radiance > 0.001) {
          const radius = fw * 0.67;
          const width = fw * (0.135 + (travel < 1 ? 0.19 * opening : 0));
          for (const side of GRATING_SIDES) {
            const dir = side === 0 ? 1 : -1;
            const rim = paletteSlots[side === 0 ? 1 : 3].join(',');
            const wake = paletteSlots[side === 0 ? 0 : 4].join(',');
            const band = field.createRadialGradient(0, 0, radius - width * 0.68, 0, 0, radius + width * 0.32);
            band.addColorStop(0, `rgba(${wake},0)`);
            band.addColorStop(0.22, `rgba(${wake},0.55)`);
            band.addColorStop(0.37, 'rgba(48,44,147,0.32)');
            band.addColorStop(0.54, `rgba(${rim},0.96)`);
            band.addColorStop(0.68, side === 0 ? '#bafaf7' : '#ffe0ec');
            band.addColorStop(0.75, `rgba(${wake},0.91)`);
            band.addColorStop(0.84, `rgba(${rim},0.52)`);
            band.addColorStop(1, `rgba(${rim},0)`);
            field.save();
            field.translate(fw * 0.5 + dir * (fw * front - radius), fh * focusY);
            field.scale(dir, (fh * 0.77) / radius);
            field.globalAlpha = radiance * (isDark ? 0.92 : 0.78);
            field.fillStyle = band;
            field.fillRect(0, -radius, radius + width, radius * 2);
            field.restore();
          }
        }
        // Keep a soft spectral reflection on the flanks. Voice shapes its
        // height during the refrain, then the two reflections drift apart.
        field.globalCompositeOperation = 'screen';
        for (const side of GRATING_SIDES) {
          const x = (0.5 + (side === 0 ? -1 : 1) * (0.44 - 0.115 * sustain)) * fw;
          const y = (side === 0 ? leftYFrac : rightYFrac) * fh;
          const height = fh * (0.5 + Math.min(0.28, gratingVoice * 0.28) + 0.25 * afterglow);
          field.globalAlpha = (isDark ? 0.44 : 0.24) * sustain;
          field.drawImage(sprites.edgeEmitters[side], x - fw * 0.17, y - height, fw * 0.34, height * 2);
          // A split reflection follows the voice between the outer ribs. Keep
          // both highlights behind the glass and clear of the lyric cushion.
          const voice = Math.min(1, gratingVoice) * weight;
          if (voice > 0.02) {
            const fringe = x + (side === 0 ? 1 : -1) * fw * (0.035 + 0.065 * voice);
            field.globalAlpha = voice * (isDark ? 0.58 : 0.39);
            field.drawImage(sprites.edgeEmitters[side === 0 ? 1 : 0],
              fringe - fw * 0.027, y - height * 0.48, fw * 0.054, height * 0.96);
          }
        }
        const focus = radiance * Math.max(0, 1 - Math.abs(front) / 0.22);
        field.globalAlpha = 0.7 * focus;
        field.drawImage(sprites.climaxHalo, fw * 0.22, fh * (focusY - 0.42), fw * 0.56, fh * 0.84);
        field.restore();
      }

      // 2. Project the light field through vertical cylindrical fluted glass ribs (with per-rib ripple optical distortion!)
      const zScale = Math.max(0.84, Math.min(1.22, 1 - cam.z * 0.00032 * depth));
      const baseRibW = Math.max(22, Math.min(36, w / 46)) * zScale;
      const ribShiftX = wrapMod(-cam.x * 0.08 * depth, baseRibW);
      const ribCount = Math.ceil((w + baseRibW * 2) / baseRibW);

      const masterAlpha = Math.min(1, (isDark ? 1.06 : 0.95) * st.ribbonOpacity * dim);
      if (masterAlpha < 0.015) return;

      ctx.save();
      ctx.globalAlpha = masterAlpha;
      ctx.imageSmoothingEnabled = true;

      for (let i = -1; i < ribCount; i++) {
        const rx = i * baseRibW + ribShiftX - baseRibW;
        if (rx + baseRibW < -2 || rx > w + 2) continue;

        const u = Math.max(0, Math.min(1, (rx + baseRibW * 0.5) / Math.max(1, w)));
        const bin = Math.min(frequency.length - 1, 2 + Math.floor(u * 40));
        const ribAmp = ((frequency[bin] ?? 0) / 255) * react * 0.32;

        // Compute real-time optical refraction bend caused by left & right ripples crossing this vertical flute!
        let rippleBend = 0;
        let rippleBoost = 0;
        for (const rp of gratingRipples) {
          const distFromOrigin = rp.side === 0 ? u : 1 - u;
          const delta = distFromOrigin - rp.radius;
          const bandW = 0.065 * GRATING_WAVES[rp.kind].width;
          if (Math.abs(delta) < bandW) {
            const env = Math.pow(1 - rp.radius / rp.maxRadius, 1.2) * rp.strength;
            const wavePhase = Math.cos((delta / bandW) * Math.PI * 0.5);
            const slope = Math.sin((delta / bandW) * Math.PI);
            const dir = rp.side === 0 ? 1 : -1;
            rippleBend += slope * env * dir * 5.8 * st.ribbonAmplitude * (1 + weight * 0.5);
            rippleBoost += wavePhase * env * 0.42;
          }
        }

        const distance = Math.abs(u - 0.5) - Math.abs(front);
        const lens = radiance * Math.max(0, 1 - Math.abs(distance) / 0.14);
        if (lens > 0) {
          // Hold the focal ribs together while the crest passes through.
          rippleBend *= 1 - lens * 0.82;
          rippleBend += Math.sign(u - 0.5) * distance * 86 * lens;
          rippleBoost += lens * 0.48;
        }
        const refractWave =
          Math.sin(u * Math.PI * 4.0 - t * 0.52 + cam.yaw * 2.4) * 3.4 * st.ribbonAmplitude +
          Math.cos(i * 0.55 + t * 0.3) * 1.3 +
          rippleBend;
        const sliceW = Math.max(1.8, (baseRibW / Math.max(1, w)) * fw * (1.52 + ribAmp * 0.42 + rippleBoost * 0.55));
        const srcCenter = u * fw + refractWave + (i % 2 === 0 ? 1.15 : -1.15);
        const srcX = Math.max(0, Math.min(fw - sliceW, srcCenter - sliceW * 0.5));

        ctx.drawImage(
          gratingFieldCanvas,
          srcX,
          0,
          sliceW,
          fh,
          rx,
          0,
          baseRibW + 0.65,
          h
        );

        ctx.drawImage(sprites.flutedRibOverlay, rx, 0, baseRibW + 0.4, h);
        // Low notes skim a pair of ridges. Leave the wider vocal waves intact.
        const glint = bassHit * crestAt(Math.abs(u - 0.5), 0.22 + 0.23 * bassHit, 0.07);
        if (lens + glint > 0.02) {
          const ridge = Math.max(2, baseRibW * 0.19);
          ctx.globalAlpha = masterAlpha * Math.min(0.88, lens * 0.75 + glint * 0.65);
          ctx.drawImage(sprites.edgeEmitters[front * (u - 0.5) > 0 ? 0 : 1],
            rx - ridge * 0.5, (focusY - 0.48) * h, ridge, h * 0.96);
          ctx.globalAlpha = masterAlpha;
        }
      }

      // 2B. Soft Left & Right Edge Acoustic Emitter Aura Glows (ripples remain 100% physically refracted inside the flutes!)
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const drawEdgeEmitterNode = (side: 0 | 1, yFrac: number, amp: number) => {
        const ex = side === 0 ? 0 : w;
        const ey = yFrac * h;
        const outerR = (58 + amp * 92) * sc;
        const a = Math.min(0.68, (isDark ? 0.28 : 0.22) + amp * 0.42) * st.ribbonOpacity * dim;
        ctx.globalAlpha = a * masterAlpha * (1 - 0.82 * gather);
        ctx.drawImage(sprites.edgeEmitters[side], ex - outerR, ey - outerR, outerR * 2, outerR * 2);
      };
      drawEdgeEmitterNode(0, leftYFrac, gratingLeftSmooth);
      drawEdgeEmitterNode(1, rightYFrac, gratingRightSmooth);
      ctx.restore();

      // 3. Soft diagonal optical sheen gliding slowly across the fluted glass ridges
      gratingSheenAdvance = (gratingSheenAdvance + dt * weight * 0.045) % 1.6;
      const sheenX = ((t * 0.065 + gratingSheenAdvance + 0.25 + cam.yaw * 0.2) % 1.6) * w - w * 0.3;
      const sheenW = w * 0.38;
      const sheenGrad = ctx.createLinearGradient(sheenX - sheenW * 0.5, 0, sheenX + sheenW * 0.5, h * 0.35);
      const sheenA = (isDark ? 0.065 : 0.13) * breath * (1 - 0.8 * gather + 0.5 * afterglow);
      sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      sheenGrad.addColorStop(0.5, `rgba(255, 255, 255, ${sheenA.toFixed(3)})`);
      sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = sheenGrad;
      ctx.fillRect(0, 0, w, h);

      // 4. Subtle center lyric-sanctuary cushion so foreground typography always reads effortlessly
      ctx.globalCompositeOperation = 'source-over';
      if (!cushionCache || cushionCache.w !== w || cushionCache.h !== h || cushionCache.dark !== isDark) {
        const mask = document.createElement('canvas');
        const scale = 256 / Math.max(w, h);
        const mw = mask.width = Math.max(1, Math.round(w * scale));
        const mh = mask.height = Math.max(1, Math.round(h * scale));
        const g = mask.getContext('2d')!;
        const cushion = g.createRadialGradient(mw / 2, mh / 2, Math.min(mw, mh) * 0.06, mw / 2, mh / 2, 256 * 0.68);
        cushion.addColorStop(0, isDark ? 'rgba(8,12,24,0.26)' : 'rgba(255,255,255,0.22)');
        cushion.addColorStop(0.55, isDark ? 'rgba(8,12,24,0.10)' : 'rgba(255,255,255,0.06)');
        cushion.addColorStop(1, isDark ? 'rgba(6,10,20,0.30)' : 'rgba(244,248,255,0.12)');
        g.fillStyle = cushion;
        g.fillRect(0, 0, mw, mh);
        cushionCache = { w, h, dark: isDark, canvas: mask };
      }
      ctx.drawImage(cushionCache.canvas, 0, 0, w, h);
      ctx.restore();
    };

    /* ============================================================
       EFFECT 7: 3D Perspective Acoustic Water Mirror & Ripples (水镜涟漪)
       Vast serene 3D dark-glass / mist water plane stretching to the
       horizon, drum-beat concentric 3D acoustic ripples, optical
       water caustic shimmer lines, and dancing surface glints!
       ============================================================ */
    // The wave travels in the same X/Z plane as the smaller ripples. Reuse
    // the unit circle and projection buffer throughout the performance.
    const waterCrest = Array.from({ length: 193 }, (_, i) => {
      const angle = i * Math.PI / 96;
      return { x: Math.cos(angle), z: Math.sin(angle), phase: angle * 11 };
    });
    const waterPoint = { ...starHead };
    const waterLine = Array.from({ length: 45 }, () => ({ x: 0, y: 0 }));
    let waterRimPaint: {
      height: number; palette: PaletteColors;
      underside: CanvasGradient; body: CanvasGradient; edge: CanvasGradient;
    } | undefined;
    let stillness = 0;
    const drawWaterRipplesEffect = (
      w: number,
      h: number,
      dt: number,
      t: number,
      frequency: Uint8Array,
      energy: number,
      beatPulse: number,
      dim: number,
      basis: CameraBasis,
      sprites: EffectSprites
    ) => {
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const cam = cameraRef.current;
      const depth = Math.max(0.2, st.spatialDepth);
      const sc = scaleRef.current;
      const react = st.ribbonAudioReact;
      const isDark = pal.isDark;

      const sweep = releasePower > 0 ? Math.min(1, releaseAge / WATER_SWEEP_SECONDS) : 1;
      const pressure = buildup * buildupPower;
      const pulse = releasePower * (1 - waterEase((sweep - 0.43) / 0.57));
      const detail = 1 - stillness * 0.95;
      const tide = Math.max(weight, afterglow);
      // A long spatial-warp shot can carry the origin several screens away.
      // Settle the water under the lyrics without changing the lyric camera.
      const focus = reducedMotion.matches ? 0 : waterEase(Math.max(pressure, pulse, tide) * 2);
      if (focus > 0) {
        basis = buildCameraBasis({
          ...cam,
          yaw: cam.yaw + (14 * Math.tanh(cam.yaw / 14) - cam.yaw) * focus,
          pitch: cam.pitch + (4 * Math.tanh(cam.pitch / 4) - cam.pitch) * focus,
        }, w, h, st.spatialDepth);
      }
      const planeY = h * 0.25 + 32 - cam.y * 0.16 * depth * (1 - focus);
      const camForwardZ = -cam.z * 0.55;
      const originX = -Math.tanh(cam.x / 440) * w * 0.043;
      const originZ = basis.focal * 0.32;
      const radius = Math.max(w * 0.94, h * 0.84) * (1 - Math.pow(1 - sweep, 2.45));
      const crest = pulse * waterEase(sweep / 0.034);
      const lift = crest * 11 * sc;

      // Let the impact ring clear the still water before the first swell.
      // All lines, rings and glints share the same two travelling waves.
      const swell = Math.max(0, tide - afterglow * 0.28) * waterEase(detail);
      const seaHeight = Math.min(1.25, st.ribbonAmplitude) * (
        Math.min(82, h * 0.105) * swell + Math.min(11, h * 0.015) * bassHit * detail
      );
      const projectWater = (x: number, z: number, ripple: number) => {
        if (seaHeight < 0.02) return projectRelative3D(x, planeY + ripple, z, basis, 280, waterPoint);
        // A long, shoreward Gerstner swell and a smaller oblique wave. The
        // orbital displacement compresses the crest and widens the trough.
        const phase = 0.0057 * x + 0.0051 * z + 1.68 * t;
        const height = seaHeight * (1 - 0.54 * waterEase(z / 1060));
        const rise = height * (0.86 * Math.sin(phase) + 0.24 * Math.sin(0.0091 * x - 0.0069 * z - 2.16 * t));
        const drift = height * Math.cos(phase);
        return projectRelative3D(x + 0.57 * drift, planeY + ripple - rise, z + 0.51 * drift, basis, 280, waterPoint);
      };

      // Leave the initial impact alone. Let the smaller beat drops rejoin
      // only once the leading crest is approaching the frame edges.
      const beatSpawn = (beatPulse > 0.48 || bassStrike) && t - lastWaterDropT > 0.42 - 0.24 * weight;
      const calmSpawn = t - lastWaterDropT > 1.75;
      if (stillness < 0.33 && (beatSpawn || calmSpawn)) {
        lastWaterDropT = t;
        waterDropCounter += 1;
        // Golden-angle distribution across left/center/right water plane
        const gx = Math.sin(waterDropCounter * 2.39996) * 460;
        const gz = 140 + ((waterDropCounter * 173) % 480);
        waterDrops.push({
          x: gx,
          z: gz,
          age: 0,
          maxAge: 3.4 + (waterDropCounter % 3) * 0.5,
          maxRadius: 280 + (beatSpawn ? 145 : 70) * st.ribbonAmplitude,
          strength: beatSpawn ? Math.min(1.15, 0.72 + Math.max(beatPulse, bassHit) * 0.45) : 0.62,
        });
        while (waterDrops.length > 7 + Math.round(7 * weight)) waterDrops.shift();
      }
      for (let i = waterDrops.length - 1; i >= 0; i--) {
        waterDrops[i].age += dt * (0.85 + energy * 0.35 * react);
        if (waterDrops[i].age >= waterDrops[i].maxAge) waterDrops.splice(i, 1);
      }

      // 1. Soft Misty Horizon Reflection Band
      const horizonProj = projectRelative3D(0, planeY, 1080, basis, 280);
      if (horizonProj.visible) {
        const hy = horizonProj.sy;
        const bandH = Math.max(80, h * 0.22) * (1 + tide * 0.5 - 0.6 * pressure + 0.3 * crest);
        const hGrad = ctx.createLinearGradient(0, hy - bandH * 0.55, 0, hy + bandH);
        const hA = (isDark ? 0.2 : 0.14) * (0.75 + energy * 0.45 * react + beatPulse * 0.2) *
          st.ribbonOpacity * dim * (1 - 0.52 * pressure + 0.54 * crest + 0.32 * afterglow);
        hGrad.addColorStop(0, `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, 0)`);
        hGrad.addColorStop(0.45, `rgba(${accent.join(',')}, ${hA.toFixed(3)})`);
        hGrad.addColorStop(1, `rgba(${pal.mistPrimary[0]}, ${pal.mistPrimary[1]}, ${pal.mistPrimary[2]}, 0)`);
        ctx.fillStyle = hGrad;
        ctx.fillRect(0, hy - bandH * 0.55, w, bandH * 1.55);
      }

      // 2. 18 Receding 3D Liquid Wave Shimmer Lines (subtle caustic topography across the water surface)
      const waveRows = 18;
      const waveCols = waterLine.length - 1;
      const waterDrift = 290 * Math.tanh(cam.x * depth / 830);
      ctx.lineCap = 'round';
      for (let r = waveRows - 1; r >= 0; r--) {
        const v = r / (waveRows - 1);
        const rz = wrapMod(60 + v * 980 - camForwardZ * 0.55 + 100, 1080) - 40;
        if (rz < 20) continue;
        const bin = Math.min(frequency.length - 1, 2 + r * 2);
        const rowAmp = ((frequency[bin] ?? 0) / 255) * react;

        const zNorm = Math.max(0.08, Math.min(1, 1 - rz / 1060));
        const rowAlpha = (0.06 + zNorm * 0.24 + rowAmp * 0.12) * st.ribbonOpacity * dim *
          (1 - 0.67 * stillness) * (1 + 0.46 * swell) * waterEase((rz - 20) / 60) * waterEase((1040 - rz) / 68);
        if (rowAlpha < 0.014) continue;

        let count = 0;
        for (let c = 0; c <= waveCols; c++) {
          const u = c / waveCols;
          const rx = (u - 0.5) * 2300 - waterDrift;
          // Keep the fine capillary ripples quieter than the main swell.
          let dy =
            Math.sin(rx * 0.006 + t * 1.05 + r * 0.55) * (6 + rowAmp * 14 * st.ribbonAmplitude) +
            Math.cos(rx * 0.011 - t * 0.72 + rz * 0.008) * 4;
          for (const drop of waterDrops) {
            const dx = rx - drop.x, dz = rz - drop.z;
            const front = (drop.age / drop.maxAge) * drop.maxRadius;
            const distanceSq = dx * dx + dz * dz;
            if (distanceSq > (front + 55) ** 2 || (front > 55 && distanceSq < (front - 55) ** 2)) continue;
            const diff = Math.sqrt(distanceSq) - front;
            if (Math.abs(diff) < 55) {
              const env = (1 - drop.age / drop.maxAge) * Math.cos((diff / 55) * Math.PI * 0.5);
              dy -= Math.sin(diff * 0.16) * env * 11 * drop.strength;
            }
          }
          dy *= detail * (1 - 0.34 * swell);
          if (crest > 0) {
            // The same front lifts the surface lines, followed by a trough.
            const d = (Math.hypot(rx - originX, rz - originZ) - radius) / (45 * sc);
            if (Math.abs(d) < 4) dy -= lift * (1 - 0.75 * d * d) * Math.exp(-0.58 * d * d);
          }
          const p = projectWater(rx, rz, dy);
          if (!p.visible) continue;
          waterLine[count].x = p.sx;
          waterLine[count++].y = p.sy;
        }
        if (count < 3) continue;
        extendProjectedStrip(waterLine, w, count);
        ctx.beginPath();
        ctx.moveTo(waterLine[0].x, waterLine[0].y);
        for (let i = 1; i < count; i++) {
          const a = waterLine[i - 1], b = waterLine[i];
          ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
        }
        ctx.lineTo(waterLine[count - 1].x, waterLine[count - 1].y);
        const rgb = r % 3 === 0 ? pal.beatAccent : pal.ribbonSub;
        ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${rowAlpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.55, (0.65 + zNorm * 0.85) * sc);
        ctx.stroke();
      }

      // 3. Expanding Concentric 3D Acoustic Ripple Rings + Impact Light Drops
      const ringSegs = 48;
      for (const drop of waterDrops) {
        const progress = drop.age / drop.maxAge;
        const fade = Math.pow(1 - progress, 1.35) * drop.strength * detail;
        if (fade < 0.02) continue;

        const dx = drop.x - cam.x * 0.25 * depth * (1 - focus);
        const dz = drop.z - camForwardZ * 0.25 * (1 - focus);

        // Impact splash glint during first 0.55s of droplet hit
        if (drop.age < 0.65) {
          const hitP = projectWater(dx, dz, -(0.65 - drop.age) * 14);
          if (hitP.visible) {
            const sparkA = (1 - drop.age / 0.65) * 0.9 * st.ribbonOpacity * dim * detail;
            const sparkR = (16 + (1 - drop.age / 0.65) * 14) * hitP.scale * sc * Math.max(1, drop.strength / 1.15);
            ctx.save();
            if (isDark) ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = sparkA;
            ctx.drawImage(sprites.starGlint, hitP.sx - sparkR, hitP.sy - sparkR, sparkR * 2, sparkR * 2);
            ctx.restore();
          }
        }

        // The two outer crests become visible as the climax grows.
        for (let ringIdx = 0; ringIdx < (weight > 0.001 ? 5 : 3); ringIdx++) {
          const ringP = progress - ringIdx * 0.11;
          if (ringP <= 0.01 || ringP >= 1) continue;
          const rNow = Math.pow(ringP, 0.82) * drop.maxRadius;
          const ringFade = Math.pow(1 - ringP, 1.3) * (ringIdx < 3 ? 1 - ringIdx * 0.26 : (0.4 - (ringIdx - 3) * 0.13) * weight) * fade;
          const ringAlpha = Math.min(0.88, ringFade * (isDark ? 0.72 : 0.62) * st.ribbonOpacity * dim);
          if (ringAlpha < 0.015) continue;

          ctx.beginPath();
          let started = false;
          for (let k = 0; k <= ringSegs; k++) {
            const ang = (k / ringSegs) * Math.PI * 2;
            const wx = dx + Math.cos(ang) * rNow;
            const wz = dz + Math.sin(ang) * rNow;
            const p = projectWater(wx, wz, 0);
            if (!p.visible) {
              started = false;
              continue;
            }
            if (!started) {
              ctx.moveTo(p.sx, p.sy);
              started = true;
            } else {
              ctx.lineTo(p.sx, p.sy);
            }
          }

          // Soft caustic glow halo ring
          if (ringIdx === 0) {
            ctx.strokeStyle = `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, ${(ringAlpha * 0.28).toFixed(3)})`;
            ctx.lineWidth = Math.max(2.6, 5.2 * (1 - ringP * 0.5) * sc);
            ctx.stroke();
          }

          // Crisp specular water crest line
          const crestRgb = ringIdx === 0 ? (isDark ? [242, 250, 255] : pal.ribbonMain) : pal.beatAccent;
          ctx.strokeStyle = `rgba(${crestRgb[0]}, ${crestRgb[1]}, ${crestRgb[2]}, ${ringAlpha.toFixed(3)})`;
          ctx.lineWidth = Math.max(0.75, (1.65 - ringIdx * 0.35) * (1 - ringP * 0.4) * sc);
          ctx.stroke();
        }
      }

      // A narrow broken reflection gathers on the still surface, then fans
      // out from the impact. Reuse the palette sprites instead of blurring.
      const reflection = Math.max(pressure * 0.62, pulse, weight * 0.42, afterglow * 0.68);
      if (reflection > 0.005) {
        ctx.save();
        if (isDark) ctx.globalCompositeOperation = 'screen';
        const strength = st.ribbonOpacity * reflection;
        const light = projectWater(originX, originZ, 0);
        if (light.visible) {
          const impact = releasePower * Math.pow(Math.max(0, 1 - releaseAge / 0.92), 2);
          const width = (0.08 + 0.13 * tide + 0.28 * impact) * w;
          ctx.globalAlpha = Math.min(1, strength * (0.6 + 0.32 * impact));
          ctx.drawImage(sprites.climaxHalo, light.sx - width, light.sy - 0.055 * h, width * 2, 0.11 * h);
          const glint = (26 + 72 * impact) * sc;
          ctx.drawImage(sprites.starGlint, light.sx - glint, light.sy - glint * 0.6, glint * 2, glint * 1.2);
        }
        for (let i = 0; i < 24; i++) {
          const v = i / 23;
          const phase = i * 2.4 + t * (0.65 + 0.35 * v);
          const rx = originX + Math.sin(phase) * w * (0.012 + tide * 0.065) * (0.3 + v);
          const rz = originZ + (0.5 - v) * basis.focal * (0.38 + 0.55 * tide);
          const p = projectWater(rx, rz, 0);
          if (!p.visible || p.sy < h * 0.57) continue;
          const flicker = 0.5 + 0.5 * Math.cos(phase * 1.68);
          const wide = (7 + 40 * flicker) * sc * p.scale;
          ctx.globalAlpha = strength * Math.sin(Math.PI * v) * (0.22 + 0.54 * flicker);
          ctx.drawImage(sprites.climaxDot, p.sx - wide, p.sy - sc, wide * 2, 2.4 * sc);
        }
        ctx.restore();
      }

      // One continuous X/Z crest. Its slender highlight moves across the
      // curved rim as the camera banks. The darker underside trails it.
      if (crest > 0.002) {
        ctx.save();
        const strength = crest * st.ribbonOpacity;
        const gleamAngle = basis.sinY * 1.7 - 0.22 + releaseAge * 0.4;
        const lightX = Math.cos(gleamAngle), lightZ = Math.sin(gleamAngle);
        // Fade the far arc near the lyric baseline on steeply banked shots.
        if (!waterRimPaint || waterRimPaint.height !== h || waterRimPaint.palette !== pal) {
          const paint = (rgb: number[]) => {
            const grad = ctx.createLinearGradient(0, h * 0.52, 0, h * 0.64);
            grad.addColorStop(0, `rgba(${rgb.join(',')},0)`);
            grad.addColorStop(1, `rgb(${rgb.join(',')})`);
            return grad;
          };
          waterRimPaint = {
            height: h, palette: pal,
            underside: paint(isDark ? [3, 15, 27] : [63, 101, 126]),
            body: paint(pal.climaxAccent ?? pal.beatAccent),
            edge: paint(isDark ? [239, 252, 255] : pal.ribbonMain),
          };
        }
        const line = Math.max(0.75, (1.9 - sweep) * sc);
        const margin = Math.max(w, h) * 0.3;
        let joined = false;
        const rim = new Path2D();
        for (const point of waterCrest) {
          const ripple = Math.sin(point.phase + t * 2.6) * Math.sin(point.phase * 2 - t) * 1.3 * sc;
          const p = projectRelative3D(originX + point.x * radius, planeY - lift + ripple,
            originZ + point.z * radius, basis, 280, waterPoint);
          if (!p.visible || p.sx < -margin || p.sx > w + margin || p.sy < -margin || p.sy > h + margin) {
            joined = false;
            continue;
          }
          if (joined) rim.lineTo(p.sx, p.sy);
          else rim.moveTo(p.sx, p.sy);
          joined = true;
          if (p.sx < -40 || p.sx > w + 40 || p.sy < h * 0.57 || p.sy > h + 40) continue;
          const gleam = Math.pow(point.x * lightX + point.z * lightZ, 22);
          if (gleam < 0.05) continue;
          const span = sc * (12 + 28 * gleam);
          ctx.globalAlpha = strength * gleam * Math.min(0.33, radius / 600);
          ctx.drawImage(sprites.climaxHalo, p.sx - span, p.sy - span * 0.43, span * 2, span * 0.86);
        }
        ctx.lineJoin = 'round';
        ctx.globalAlpha = strength * (isDark ? 0.36 : 0.19);
        ctx.lineWidth = 5 * line;
        ctx.strokeStyle = waterRimPaint.underside;
        ctx.translate(0, 4.2 * line);
        ctx.stroke(rim);
        ctx.translate(0, -4.2 * line);
        if (isDark) ctx.globalCompositeOperation = 'screen';
        ctx.strokeStyle = waterRimPaint.body;
        ctx.lineWidth = 14 * line;
        ctx.globalAlpha = strength * 0.075;
        ctx.stroke(rim);
        ctx.lineWidth = 7 * line;
        ctx.globalAlpha = strength * 0.13;
        ctx.stroke(rim);
        ctx.lineWidth = 3 * line;
        ctx.globalAlpha = strength * 0.38;
        ctx.stroke(rim);
        ctx.lineWidth = line;
        ctx.globalAlpha = strength * (isDark ? 0.98 : 0.8);
        ctx.strokeStyle = waterRimPaint.edge;
        ctx.stroke(rim);
        ctx.restore();
      }

      // 4. Shimmering Water Surface Caustic Glints (水面波光粼粼)
      for (const sp of waterSparkles) {
        const rz = wrapMod(sp.z - camForwardZ * 0.55 + 40, 1020) + 40;
        const rx = sp.x - ((cam.x * 0.35 * depth) % 360);
        // Catch light only where the advancing rim actually touches the water.
        const catchLight = crest > 0.001
          ? crest * crestAt(Math.hypot(rx - originX, rz - originZ), radius, w * 0.085) : 0;
        const waveY = Math.sin(rx * 0.008 + t * 1.4 + sp.phase) * 5 - catchLight * 11 * sc;
        const p = projectWater(rx, rz, waveY);
        if (!p.visible || p.sx < -30 || p.sx > w + 30 || p.sy < -30 || p.sy > h + 30) continue;

        const glintWave = Math.pow(0.5 + 0.5 * Math.sin(t * 2.8 + sp.phase * 2.1), 3);
        const zFade = Math.max(0.15, Math.min(1, 1 - rz / 1080));
        const a = (glintWave * zFade * (0.42 + beatPulse * 0.42 * react) * dim * detail
          + 0.84 * catchLight) * st.ribbonOpacity;
        if (a < 0.04) continue;
        const drawR = Math.max(3, sp.size * (2.4 + glintWave * 1.6) * p.scale * sc);
        ctx.globalAlpha = Math.min(0.92, a);
        ctx.drawImage(sprites.accentDot, p.sx - drawR, p.sy - drawR, drawR * 2, drawR * 2);
        if (catchLight > 0.05) {
          const width = drawR * (1.2 + 2.2 * catchLight);
          ctx.globalAlpha *= catchLight;
          ctx.drawImage(sprites.climaxDot, p.sx - width, p.sy - sc, width * 2, 2 * sc);
        }
      }
      ctx.globalAlpha = 1;
    };

    /* ============================================================
       EFFECT 8: Serene 3D Architectural Light Portal Corridor (时空光廊)
       15 minimalist rounded-arch light portals gliding smoothly down
       infinite Z-depth with velocity-integrated travel (zero jitter!),
       low-pass damped breathing glow, and soft travelling luminescence.
       ============================================================ */
    const drawLightCorridorEffect = (
      w: number,
      h: number,
      dt: number,
      t: number,
      energy: number,
      beatPulse: number,
      dim: number,
      basis: CameraBasis,
      sprites: EffectSprites
    ) => {
      const st = settingsRef.current;
      const pal = paletteRef.current;
      const cam = cameraRef.current;
      const depth = Math.max(0.2, st.spatialDepth);
      const sc = scaleRef.current;
      const react = st.ribbonAudioReact;
      const isDark = pal.isDark;

      // Heavily smooth-damp audio energy & beat so motion & luminance never strobe or strain the eyes!
      const damp = 1 - Math.exp(-dt * 3.2);
      const beatDamp = 1 - Math.exp(-dt * 4.0);
      corridorSmoothEnergy += (energy * react - corridorSmoothEnergy) * damp;
      corridorSmoothBeat += (beatPulse * react - corridorSmoothBeat) * beatDamp;

      const PORTAL_COUNT = weight > 0.001 ? 22 : 15;
      const Z_NEAR = -160;
      const Z_SPAN = 1860;
      const spacing = Z_SPAN / 15;

      // Stretch only in projection. Changing the wrapping period would
      // reshuffle gates as the section weight rises or falls.
      const reach = weight * (0.26 + 0.74 * waterEase(releaseAge / 1.08));
      const projectedDepth = (z: number) => z + 0.62 * reach * (z - Z_NEAR) ** 2 / Z_SPAN;
      const winding = reach * Math.min(1.1, depth * st.ribbonAmplitude) * (1.03 + 0.12 * Math.sin(t * 0.37));
      const twistAt = (z: number) =>
        Math.sin(z * 0.0018 - t * 0.19) * 0.16 * depth * st.ribbonAmplitude * (1 + weight * 0.25) +
        (z / Z_SPAN) * 0.1 * Math.cos(t * 0.12) + ((z - Z_NEAR) / Z_SPAN - 0.37) * winding;

      // The gates narrow before the section, then open in sequence towards
      // the vanishing point. Rails, frames and fireflies share the aperture.
      const gather = buildup * buildupPower;
      const launch = releaseAge < 2.25 ? releasePower : 0;
      const echo = reducedMotion.matches ? 0 : afterglow;
      const breathing = reducedMotion.matches ? 0 : 0.16 * Math.max(0, weight - echo);
      const apertureAt = (z: number) => {
        if (!gather && !launch && !echo && !breathing) return 0;
        const distance = (z - Z_NEAR) / Z_SPAN;
        let aperture = -gather * (0.68 + distance * 0.32);
        if (launch) {
          const u = waterEase((releaseAge - distance * 1.35) / 0.9);
          aperture += launch * 4 * u * (1 - u);
        }
        // The slow wave reverses direction as the music settles.
        if (breathing) aperture += breathing * Math.sin(distance * Math.PI * 2 - t * 1.05);
        if (echo) aperture += echo * 0.24 * Math.sin(distance * Math.PI * 2 + t * 1.35);
        return aperture;
      };

      // Properly integrate travel distance (NEVER multiply total time t by instantaneous energy!)
      corridorTravelZ += dt * (56 + corridorSmoothEnergy * 48) * st.ribbonSpeed * (1 + 0.32 * weight);
      const travelZ = corridorTravelZ - cam.z * 0.62;

      // Keep the travelling light soft even when strong beats arrive closer together.
      if (entry || (bassStrike && t - lastCorridorBeatT > 0.28) ||
          (beatPulse > 0.56 && t - lastCorridorBeatT > 1.15 - 0.73 * weight)) {
        lastCorridorBeatT = t;
        corridorWaves.push({ z: Z_NEAR + 220, strength: Math.min(0.62 + weight * 0.14,
          0.36 + corridorSmoothBeat * 0.35 + (entry ? onset * 0.18 : bassHit * 0.14)) });
        while (corridorWaves.length > 2 + Math.round(3 * weight)) corridorWaves.shift();
      }
      for (let i = corridorWaves.length - 1; i >= 0; i--) {
        corridorWaves[i].z += dt * (440 + corridorSmoothEnergy * 160);
        if (corridorWaves[i].z > Z_NEAR + Z_SPAN + 240) corridorWaves.splice(i, 1);
      }

      const halfW = Math.min(w, h) * 0.66;
      const halfH = Math.min(w, h) * 0.44;
      const cornerR = Math.min(halfW, halfH) * 0.28;

      const PORTAL_PTS = 36;
      const portalTemplate: Array<[number, number]> = [];
      for (let k = 0; k < PORTAL_PTS; k++) {
        const ang = (k / PORTAL_PTS) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.46) * halfW;
        const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 0.46) * halfH;
        portalTemplate.push([sx, sy]);
      }

      const portals: Array<{
        z: number;
        twist: number;
        scaleX: number;
        scaleY: number;
        opening: number;
        waveGlow: number;
        gain: number;
        mainRail: boolean;
        corners: Array<{ sx: number; sy: number; visible: boolean }>;
      }> = [];

      for (let i = 0; i < PORTAL_COUNT; i++) {
        const slot = i < 15 ? i : (i - 15) * 2 + 0.5;
        const z = wrapMod(slot * spacing - travelZ, Z_SPAN) + Z_NEAR;

        let waveGlow = 0;
        for (const cw of corridorWaves) {
          const dist = Math.abs(z - cw.z);
          if (dist < 360) {
            const norm = 1 - dist / 360;
            const g = norm * norm * (3 - 2 * norm) * cw.strength;
            if (g > waveGlow) waveGlow = g;
          }
        }

        const aperture = apertureAt(z);
        const opening = Math.max(0, aperture);
        waveGlow = Math.max(waveGlow, opening);
        const twist = twistAt(z);
        const gateZ = projectedDepth(z);
        const scalePulse = 1 + (waveGlow * 0.022 + corridorSmoothEnergy * 0.018 + bassHit * 0.012) * (1 + weight * 0.36);
        const scaleX = scalePulse * (1 + aperture * 0.36);
        const scaleY = scalePulse * (1 - aperture * 0.12);

        const cornerAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
        const corners = cornerAngles.map((a) => {
          const ca = Math.cos(a), sa = Math.sin(a);
          const lx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.46) * (halfW - cornerR * 0.12) * scaleX;
          const ly = Math.sign(sa) * Math.pow(Math.abs(sa), 0.46) * (halfH - cornerR * 0.12) * scaleY;
          const ct = Math.cos(twist), stw = Math.sin(twist);
          const rx = lx * ct - ly * stw - cam.x * 0.1 * depth;
          const ry = lx * stw + ly * ct - cam.y * 0.1 * depth;
          return projectRelative3D(rx, ry, gateZ, basis, 280);
        });

        portals.push({ z, twist, scaleX, scaleY, opening, waveGlow, corners, gain: i < 15 ? 1 : weight, mainRail: i < 15 });
      }
      portals.sort((a, b) => b.z - a.z);

      // 1. 4 Delicate Architectural Perspective Guide Rails into the vanishing point
      ctx.lineCap = 'round';
      const rails = portals.length > 15 ? portals.filter(portal => portal.mainRail) : portals;
      for (let cIdx = 0; cIdx < 4; cIdx++) {
        for (let p = 0; p < rails.length - 1; p++) {
          const a = rails[p].corners[cIdx];
          const b = rails[p + 1].corners[cIdx];
          if (!a.visible || !b.visible) continue;
          const zNorm = Math.max(0.05, Math.min(1, 1 - (rails[p].z - Z_NEAR) / Z_SPAN));
          const railA = (0.03 + zNorm * 0.1 + rails[p].waveGlow * 0.06) * st.ribbonOpacity * dim;
          if (railA < 0.01) continue;
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.strokeStyle = `rgba(${pal.ribbonSub[0]}, ${pal.ribbonSub[1]}, ${pal.ribbonSub[2]}, ${railA.toFixed(3)})`;
          ctx.lineWidth = Math.max(0.5, 0.78 * sc);
          ctx.stroke();
        }
      }

      // 2. Render each 3D Softly Glowing Rounded Portal Frame back-to-front
      const pearlRgb: [number, number, number] = isDark ? [232, 240, 250] : pal.ribbonMain;
      for (const po of portals) {
        const nearFade = Math.max(0, Math.min(1, (po.z - Z_NEAR) / 260));
        const farFade = Math.max(0, Math.min(1, (Z_NEAR + Z_SPAN - po.z) / 460));
        const depthNorm = Math.max(0.08, Math.min(1, 1 - (po.z - Z_NEAR) / Z_SPAN));
        // Calm, eye-friendly luminance curve — soft misty glow, zero harsh flashing
        const baseA =
          (0.11 + depthNorm * 0.34 + po.waveGlow * 0.22 + corridorSmoothEnergy * 0.06) *
          nearFade *
          farFade * po.gain *
          st.ribbonOpacity *
          dim;
        if (baseA < 0.012) continue;

        const ct = Math.cos(po.twist);
        const stw = Math.sin(po.twist);
        const cxOff = -cam.x * 0.1 * depth;
        const cyOff = -cam.y * 0.1 * depth;

        const projPts: Array<{ sx: number; sy: number; scale: number; visible: boolean }> = [];
        let anyVisible = false;
        const gateZ = projectedDepth(po.z);
        for (let k = 0; k < PORTAL_PTS; k++) {
          const lx = portalTemplate[k][0] * po.scaleX;
          const ly = portalTemplate[k][1] * po.scaleY;
          const rx = lx * ct - ly * stw + cxOff;
          const ry = lx * stw + ly * ct + cyOff;
          const pr = projectRelative3D(rx, ry, gateZ, basis, 280);
          if (pr.visible) anyVisible = true;
          projPts.push(pr);
        }
        if (!anyVisible) continue;

        ctx.beginPath();
        let started = false;
        for (let k = 0; k <= PORTAL_PTS; k++) {
          const pr = projPts[k % PORTAL_PTS];
          if (!pr.visible) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(pr.sx, pr.sy);
            started = true;
          } else {
            ctx.lineTo(pr.sx, pr.sy);
          }
        }

        const avgScale = projPts[0].scale || 0.7;

        // Soft diffused atmospheric halo around the portal
        const glowA = Math.min(0.26, baseA * (0.28 + po.waveGlow * 0.34));
        if (glowA > 0.012) {
          ctx.save();
          if (isDark) ctx.globalCompositeOperation = 'screen';
          ctx.strokeStyle = `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, ${glowA.toFixed(3)})`;
          ctx.lineWidth = Math.max(2.6, (5.2 + po.waveGlow * 4.5) * avgScale * sc);
          ctx.stroke();
          ctx.restore();
        }

        // Refined hairline architectural portal contour
        const rimCol = po.waveGlow > 0.32 ? pearlRgb : depthNorm > 0.55 ? pal.ribbonMain : pal.ribbonSub;
        ctx.strokeStyle = `rgba(${rimCol[0]}, ${rimCol[1]}, ${rimCol[2]}, ${Math.min(0.64, baseA).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.6, (0.88 + depthNorm * 0.8 + po.waveGlow * 0.45) * avgScale * sc);
        ctx.stroke();

        if (po.mainRail && po.opening > 0.01) {
          const radius = Math.min(26, 17 * avgScale * sc);
          ctx.globalAlpha = Math.min(0.72, po.opening * baseA * 1.6);
          for (const corner of po.corners) {
            if (corner.visible) ctx.drawImage(sprites.climaxDot, corner.sx - radius, corner.sy - radius, radius * 2, radius * 2);
          }
          ctx.globalAlpha = 1;
        }
      }

      // 3. Calm Drifting Corridor Fireflies gliding smoothly along the side walls
      for (let i = 0; i < (weight > 0.001 ? corridorSparks.length : 18); i++) {
        const sp = corridorSparks[i];
        sp.z = wrapMod(sp.z - dt * (sp.speed + corridorSmoothEnergy * 75) * st.ribbonSpeed - Z_NEAR, Z_SPAN) + Z_NEAR;
        const twist = twistAt(sp.z);
        let lx = 0, ly = 0;
        if (sp.wall === 0) {
          lx = -halfW * 0.96;
          ly = sp.pos * halfH * 0.85;
        } else if (sp.wall === 1) {
          lx = halfW * 0.96;
          ly = sp.pos * halfH * 0.85;
        } else if (sp.wall === 2) {
          lx = sp.pos * halfW * 0.85;
          ly = -halfH * 0.96;
        } else {
          lx = sp.pos * halfW * 0.85;
          ly = halfH * 0.96;
        }
        const aperture = apertureAt(sp.z);
        lx *= 1 + aperture * 0.36;
        ly *= 1 - aperture * 0.12;
        const ct = Math.cos(twist), stw = Math.sin(twist);
        const rx = lx * ct - ly * stw - cam.x * 0.1 * depth;
        const ry = lx * stw + ly * ct - cam.y * 0.1 * depth;

        const pHead = projectRelative3D(rx, ry, projectedDepth(sp.z), basis, 280);
        const pTail = projectRelative3D(rx, ry,
          projectedDepth(sp.z + (52 + corridorSmoothEnergy * 24) * (1 + 0.6 * weight + 0.18 * bassHit)), basis, 280);
        if (!pHead.visible || !pTail.visible) continue;
        const nearFade = Math.max(0, Math.min(1, (sp.z - Z_NEAR) / 220));
        const farFade = Math.max(0, Math.min(1, (Z_NEAR + Z_SPAN - sp.z) / 420));
        const a = (0.22 + corridorSmoothBeat * 0.14) * nearFade * farFade * st.ribbonOpacity * dim * (i < 18 ? 1 : weight);
        if (a < 0.02) continue;

        ctx.beginPath();
        ctx.moveTo(pTail.sx, pTail.sy);
        ctx.lineTo(pHead.sx, pHead.sy);
        ctx.strokeStyle = `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, ${(a * 0.55).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.7, 1.2 * pHead.scale * sc);
        ctx.stroke();

        const r = Math.max(3.5, 6.2 * pHead.scale * sc);
        ctx.globalAlpha = a;
        ctx.drawImage(sprites.accentDot, pHead.sx - r, pHead.sy - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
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

      const w = cssW;
      const h = cssH;

      ctx.setTransform(curDpr, 0, 0, curDpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const st = settingsRef.current;
      const targetDim =
        islandRef.current === 'hidden' ? 1.0 : islandRef.current === 'pill' ? 0.36 : 0.08;
      cardDimFactor += (targetDim - cardDimFactor) * 0.065;

      const effect = st.showRibbons ? st.spatialEffect : 'none';
      const changedEffect = lastEffect !== effect;
      lastEffect = effect;
      if (changedEffect || (st.climaxMode === 'off' && (weight > 0 || onset > 0))) resetAccentPulse();

      if (effect !== 'none' && cardDimFactor > 0.015) {
        const audio = audioEngine.sample();
        const { energy, frequency, beatPulse, isPlaying } = audio;
        bassHit = isPlaying && !reducedMotion.matches && !changedEffect
          ? Math.min(1, audio.bassPulse * st.ribbonAudioReact * 1.4) * cardDimFactor : 0;
        bassStrike = bassHit > 0.04 && audio.bassSerial !== lastBassSerial;
        lastBassSerial = audio.bassSerial;
        const stageMotion = !reducedMotion.matches && st.climaxMode !== 'off';
        stillness = waterStillness(audio, st, reducedMotion.matches, cardDimFactor);
        buildup = stageMotion ? audio.buildup : 0;
        buildupPower = stageMotion ? audio.buildupPower * cardDimFactor : 0;
        releaseAge = stageMotion ? audio.releaseAge : Infinity;
        releasePower = stageMotion ? audio.releasePower * cardDimFactor : 0;
        afterglow = stageMotion ? audio.afterglow * cardDimFactor : 0;
        frameDt = dt;
        weight = stageMotion ? audio.climaxWeight * cardDimFactor : 0;
        tint = weight * (paletteRef.current.isDark ? 1 : 0.35);
        onset = stageMotion ? audio.climaxOnset * cardDimFactor * (st.climaxMode === 'subtle' ? 0.45 : 1) : 0;
        entry = stageMotion && !changedEffect && audio.climaxOnset > previousOnset + 0.08;
        previousOnset = audio.climaxOnset;
        onsetAge = entry ? 0 : onsetAge + dt;
        accent = tint > 0 ? mixRgb(paletteRef.current.beatAccent, paletteRef.current.climaxAccent ?? paletteRef.current.beatAccent, tint) : paletteRef.current.beatAccent;
        const speedMul =
          (isPlaying ? 1.0 : 0.28) * st.ribbonSpeed * (1 + energy * st.ribbonAudioReact * 0.38);
        timeAcc += dt * speedMul;

        const basis = buildCameraBasis(cameraRef.current, w, h, st.spatialDepth);
        const sprites = spritesRef.current!;

        switch (effect) {
          case 'dot_matrix':
            drawDotMatrixEffect(w, h, dt, timeAcc, frequency, energy, beatPulse, cardDimFactor, basis, sprites);
            break;
          case 'starlight_field':
            drawStarlightEffect(w, h, dt, timeAcc, energy, beatPulse, cardDimFactor, basis, sprites);
            break;
          case 'acoustic_rings':
            drawAcousticRingsEffect(w, h, timeAcc, audio, cardDimFactor, basis, sprites);
            break;
          case 'aurora_wave':
            drawAuroraWaveEffect(h, timeAcc, frequency, energy, beatPulse, cardDimFactor, basis);
            break;
          case 'optical_grating':
            drawOpticalGratingEffect(w, h, dt, timeAcc, audio, cardDimFactor, sprites);
            break;
          case 'water_ripples':
            drawWaterRipplesEffect(w, h, dt, timeAcc, frequency, energy, beatPulse, cardDimFactor, basis, sprites);
            break;
          case 'light_corridor':
            drawLightCorridorEffect(w, h, dt, timeAcc, energy, beatPulse, cardDimFactor, basis, sprites);
            break;
          case 'silk_ink':
          default:
            drawSilkInkEffect(w, h, timeAcc, energy, beatPulse, cardDimFactor, basis);
            break;
        }
        const protection = Math.max(weight, buildup * buildupPower, onset, effect === 'acoustic_rings' ? 0.58 : 0);
        if (protection > 0.01 && effect !== 'optical_grating' && effect !== 'water_ripples' &&
            lyricsRef.current?.length && islandRef.current === 'hidden') {
          const plane = st.lyricStageLayout === 'spatial_plane';
          const rx = w * (plane ? 0.27 : 0.38);
          const ry = plane ? h * 0.33 : Math.max(h * 0.15, st.fontSize * 2.2 * scaleRef.current);
          ctx.save();
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = Math.min(1, protection * 1.6);
          ctx.drawImage(lyricMask, w * (plane ? 0.66 : 0.5) - rx,
            h * 0.5 - (plane ? 0 : 14 * scaleRef.current) - ry, 2 * rx, 2 * ry);
          ctx.restore();
        }
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      audioEngine.removeEventListener('play', resetGratingVoice);
      audioEngine.removeEventListener('seeking', resetGratingVoice);
      audioEngine.removeEventListener('sourcechange', resetAccentPulse);
      audioEngine.removeEventListener('seeking', resetAccentPulse);
      audioEngine.removeEventListener('crossfadechange', resetAccentPulse);
      audioEngine.removeEventListener('sourcechange', resetGratingVoice);
    };
  }, [cameraRef, frameDue, lyricsRef]);

  const fullViewport = settings.spatialEffect === 'optical_grating';
  return <canvas ref={canvasRef} className={`silk-ribbons-canvas${fullViewport ? ' is-optical-grating' : ''}`} aria-hidden="true" />;
};
