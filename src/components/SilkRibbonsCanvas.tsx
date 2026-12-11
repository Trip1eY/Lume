import React, { useEffect, useRef } from 'react';
import { useStageFrameDue } from '../utils/splashTiming';
import { IslandStage, LyricLine, PaletteColors, TweakSettings } from '../types';
import { audioEngine, type AudioAnalysisFrame } from '../audio/audioEngine';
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
  mainDot: HTMLCanvasElement;
  accentDot: HTMLCanvasElement;
  softHalo: HTMLCanvasElement;
  mainHalo: HTMLCanvasElement;
  starGlint: HTMLCanvasElement;
  flutedRibOverlay: HTMLCanvasElement;
}

function buildEffectSprites(pal: PaletteColors): EffectSprites {
  return {
    mainDot: createGlowSprite(pal.ribbonMain, pal.isDark, 48),
    accentDot: createGlowSprite(pal.beatAccent, pal.isDark, 48),
    softHalo: createGlowSprite(pal.beatAccent, false, 64),
    mainHalo: createGlowSprite(pal.ribbonMain, false, 64),
    starGlint: createStarGlintSprite(pal.beatAccent, pal.isDark, 72),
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

function rotateLocal3D(
  v: [number, number, number],
  rx: number,
  ry: number,
  rz: number
): [number, number, number] {
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const x1 = v[0] * cy - v[2] * sy;
  const z1 = v[0] * sy + v[2] * cy;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const y2 = v[1] * cx - z1 * sx;
  const z2 = v[1] * sx + z1 * cx;
  const cz = Math.cos(rz), sz = Math.sin(rz);
  return [x1 * cz - y2 * sz, x1 * sz + y2 * cz, z2];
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

    if (!spritesRef.current) {
      spritesRef.current = buildEffectSprites(paletteRef.current);
    }

    let cssW = canvas.clientWidth || window.innerWidth;
    let cssH = canvas.clientHeight || window.innerHeight;
    let curDpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const applySize = (w: number, h: number) => {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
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
    const stars = createStars3D(190);
    const gratingPlumes = createGratingPlumes();
    const gratingFieldCanvas = document.createElement('canvas');
    gratingFieldCanvas.width = 180;
    gratingFieldCanvas.height = 102;
    const gratingFieldCtx = gratingFieldCanvas.getContext('2d');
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

    const corridorSparks = createCorridorSparks(18);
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

      if (beatPulse > 0.56 && t - lastRippleBeat > 0.36) {
        ripples.push({ age: 0, strength: beatPulse });
        lastRippleBeat = t;
        if (ripples.length > 3) ripples.shift();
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

      const grid: Array<Array<{ sx: number; sy: number; zCam: number; scale: number; dof: number; hNorm: number; visible: boolean }>> = [];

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
          const wy = floorY + archCurve - (harmonic + rippleHeight) * st.ribbonAmplitude * (0.65 + 0.35 * depth);
          const hNorm = Math.max(0, Math.min(1, (harmonic + rippleHeight + 55) / 125));

          const p = projectRelative3D(rx, wy, rz, basis, 320);
          rowArr.push({ ...p, hNorm });
        }
        grid.push(rowArr);
      }

      // Pass 1: Batched single-path architectural depth filaments (2 draw calls instead of 700!)
      const accentRgb = pal.beatAccent;
      const subRgb = pal.ribbonSub;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 0.78 * sc;

      ctx.beginPath();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = grid[r][c];
          const b = grid[r][c + 1];
          if (a.visible && b.visible && a.hNorm > 0.44 && a.zCam < 1380 && a.sx > -60 && a.sx < w + 60) {
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
          }
        }
      }
      ctx.strokeStyle = `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, ${(0.16 * st.ribbonOpacity * dim).toFixed(3)})`;
      ctx.stroke();

      ctx.beginPath();
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols; c++) {
          const a = grid[r][c];
          const b = grid[r + 1][c];
          if (a.visible && b.visible && a.hNorm > 0.46 && a.zCam < 1320 && a.sx > -60 && a.sx < w + 60) {
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
          }
        }
      }
      ctx.strokeStyle = `rgba(${subRgb[0]}, ${subRgb[1]}, ${subRgb[2]}, ${(0.11 * st.ribbonOpacity * dim).toFixed(3)})`;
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
            (0.24 + p.hNorm * 0.68 + beatPulse * 0.18) *
            Math.pow(edgeFadeX, 0.42) *
            distFade *
            nearClipFade *
            st.ribbonOpacity *
            dim;
          if (alpha < 0.018) continue;

          const baseRad = (1.7 + p.hNorm * 2.25 + beatPulse * 0.72 * react) * p.scale * sc;
          const isPeak = p.hNorm > 0.56;
          const drawR = Math.max(2.2, baseRad * (2.3 + p.dof * 2.4));
          const sprite = isPeak ? sprites.accentDot : sprites.mainDot;

          ctx.globalAlpha = Math.min(1, alpha * (1 - p.dof * 0.32));
          ctx.drawImage(sprite, p.sx - drawR, p.sy - drawR, drawR * 2, drawR * 2);
        }
      }

      // Pass 3: Suspended 3D Constellation Bokeh Beacons (fly straight past lens during spatial_warp!)
      const warpStretch = cam.warpIntensity;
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
      const ampY = h * 0.2 * st.ribbonAmplitude * (1 + energy * react * 0.55 + beatPulse * 0.22 * react);
      const camForwardZ = -cam.z;

      const build3DRibbon = (
        phase: number,
        baseZ: number,
        zWaveAmp: number,
        yOff: number,
        freq: number,
        parallaxMul: number
      ): CurvePt[] => {
        const pts: CurvePt[] = [];
        const shiftZ = wrapMod(camForwardZ * 0.35 * parallaxMul, 620) - 310;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const rx = (u - 0.5) * worldSpanX - ((cam.x * 0.26 * parallaxMul * depth) % 500);
          const ry =
            yOff +
            Math.sin(u * Math.PI * 2.1 * freq - t * 0.54 * parallaxMul + phase) * ampY * 0.72 +
            Math.cos(u * Math.PI * 1.25 + t * 0.34 + phase) * ampY * 0.28 -
            cam.y * 0.18 * parallaxMul * depth;
          const rz =
            baseZ +
            Math.cos(u * Math.PI * 1.85 - t * 0.42 + phase * 0.8) * zWaveAmp * depth +
            shiftZ * 0.35;
          const p = projectRelative3D(rx, ry, rz, basis, 120);
          if (p.visible) {
            pts.push({ x: p.sx, y: p.sy, u, zNorm: Math.max(0.15, Math.min(1.35, p.scale)) });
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

      strokeSmoothCalligraphy(ctx, mainStrand, 15 * sc * (1 + beatPulse * 0.22), pal.beatAccent, (pal.isDark ? 0.1 : 0.12) * st.ribbonOpacity * crossDim, true);
      strokeSmoothCalligraphy(ctx, subStrand, 1.5 * sc, pal.ribbonSub, 0.48 * st.ribbonOpacity * crossDim, true);
      strokeSmoothCalligraphy(ctx, mainStrand, 2.35 * sc, pal.ribbonMain, 0.8 * st.ribbonOpacity * crossDim, true);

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
      const pal = paletteRef.current;
      const cam = cameraRef.current;
      const depth = Math.max(0.2, st.spatialDepth);
      const sc = scaleRef.current;
      const react = st.ribbonAudioReact;

      // In spatial_warp, real camera Z velocity (-cam.velZ) surges starlight forward or backward!
      const warpVelZ = -cam.velZ * 0.85;
      const forwardSpeed =
        (95 + energy * 240 * react + beatPulse * 195 * react) * st.ribbonSpeed * (0.55 + 0.55 * depth) +
        warpVelZ;

      const prevCam: CameraPose = {
        ...cam,
        x: cam.x - cam.velX * 0.045,
        y: cam.y - cam.velY * 0.045,
        z: cam.z - cam.velZ * 0.045,
        yaw: cam.yaw - cam.velYaw * 0.055,
        pitch: cam.pitch - cam.velPitch * 0.055,
      };
      const prevBasis = buildCameraBasis(prevCam, w, h, depth);

      ctx.lineCap = 'round';
      for (const s of stars) {
        s.z = wrapMod(s.z - dt * forwardSpeed + 260, 1450) - 260;

        const rx = wrapMod(s.x - cam.x * 0.35 * depth + 1300, 2600) - 1300;
        const ry = wrapMod(s.y - cam.y * 0.35 * depth + 850, 1700) - 850;
        const rz = s.z;

        const curP = projectRelative3D(rx, ry, rz, basis, 380);
        if (!curP.visible || curP.sx < -60 || curP.sx > w + 60 || curP.sy < -60 || curP.sy > h + 60) continue;

        const trailDz =
          28 + beatPulse * 68 * react + Math.abs(cam.velZ) * 0.18 + Math.hypot(cam.velX, cam.velY) * 0.08;
        const prevP = projectRelative3D(rx, ry, rz + (warpVelZ >= -40 ? trailDz : -trailDz), prevBasis, 380);

        const distNorm = Math.max(0, Math.min(1, 1 - (curP.zCam - 120) / 1650));
        const twinkle = 0.65 + 0.35 * Math.sin(t * 2.4 + s.phase);
        const alpha = Math.pow(distNorm, 1.15) * twinkle * 0.86 * st.ribbonOpacity * dim;
        if (alpha < 0.015) continue;

        const r = Math.max(0.75, s.size * curP.scale * 1.15 * sc);
        const rgb = s.tint ? pal.beatAccent : pal.ribbonMain;

        if (prevP.visible) {
          const segLen = Math.hypot(curP.sx - prevP.sx, curP.sy - prevP.sy);
          if (segLen > 1.4 && segLen < 240) {
            ctx.globalAlpha = alpha * 0.62;
            ctx.beginPath();
            ctx.moveTo(prevP.sx, prevP.sy);
            ctx.lineTo(curP.sx, curP.sy);
            ctx.strokeStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
            ctx.lineWidth = Math.max(0.75, r * 0.78);
            ctx.stroke();
          }
        }

        const drawR = r * 2.8;
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.drawImage(s.tint ? sprites.accentDot : sprites.mainDot, curP.sx - drawR, curP.sy - drawR, drawR * 2, drawR * 2);
      }
      ctx.globalAlpha = 1;
    };

    /* ============================================================
       EFFECT 4: True 3D Gyroscopic Acoustic Rings (空间声环)
       Rings cycle infinitely past the camera during Z-warp flight!
       ============================================================ */
    const drawAcousticRingsEffect = (
      w: number,
      h: number,
      t: number,
      frequency: Uint8Array,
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

      const ringCount = 7;
      const segs = 64;
      const baseR = Math.min(w, h) * 0.36;
      const camForwardZ = -cam.z * 0.65;

      for (let i = 0; i < ringCount; i++) {
        const u = i / (ringCount - 1);
        const radius = baseR * (0.48 + u * 0.92) * (1 + beatPulse * 0.065 * react);
        const tiltX = 0.86 + Math.sin(t * 0.34 + i * 0.85) * 0.32 * depth;
        const tiltY = Math.cos(t * 0.26 + i * 1.1) * 0.42 * depth;
        const tiltZ = i * 0.45 + t * 0.12 * (i % 2 === 0 ? 1 : -1);
        const centerZ =
          st.cameraMode === 'spatial_warp'
            ? wrapMod(i * 190 - camForwardZ + 220, 1330) - 220
            : 180 + (u - 0.5) * 440 * depth - camForwardZ * 0.4;
        const centerX = -cam.x * 0.14 * (u - 0.4) * depth;
        const centerY = -cam.y * 0.12 * (u - 0.4) * depth;

        const pts: Array<{ sx: number; sy: number; zCam: number; scale: number; visible: boolean }> = [];
        for (let k = 0; k <= segs; k++) {
          const ang = (k / segs) * Math.PI * 2;
          const bin = Math.min(frequency.length - 1, 3 + ((k * 3 + i * 7) % 52));
          const amp = ((frequency[bin] ?? 0) / 255) * 28 * react * st.ribbonAmplitude;
          const waveY = Math.sin(ang * 4 + t * 1.6 + i) * (5 + amp * 0.55);
          const rNow = radius + amp * 0.8;
          const rotV = rotateLocal3D([Math.cos(ang) * rNow, waveY, Math.sin(ang) * rNow], tiltX, tiltY, tiltZ);
          pts.push(projectRelative3D(rotV[0] + centerX, rotV[1] + centerY, rotV[2] + centerZ, basis, 220));
        }

        const rgb = i % 2 === 0 ? pal.ribbonMain : pal.beatAccent;
        ctx.lineCap = 'round';
        ctx.globalAlpha = 1;

        for (let k = 0; k < segs; k++) {
          const a = pts[k];
          const b = pts[k + 1];
          if (!a.visible || !b.visible) continue;
          const avgScale = (a.scale + b.scale) * 0.5;
          const depthAlpha = Math.max(0.08, Math.min(1.0, (avgScale - 0.48) * 1.25));
          const segAlpha = (0.14 + depthAlpha * 0.54 + beatPulse * 0.14) * st.ribbonOpacity * dim;

          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${segAlpha.toFixed(3)})`;
          ctx.lineWidth = (0.8 + depthAlpha * 1.2) * sc;
          ctx.stroke();
        }

        // GPU-blitted orbiting 3D pearls
        for (let orb = 0; orb < 2; orb++) {
          const orbAng = t * (0.45 - u * 0.14) * (i % 2 === 0 ? 1 : -1) + i * 1.7 + orb * Math.PI;
          const rotP = rotateLocal3D(
            [Math.cos(orbAng) * radius, 0, Math.sin(orbAng) * radius],
            tiltX,
            tiltY,
            tiltZ
          );
          const proj = projectRelative3D(rotP[0] + centerX, rotP[1] + centerY, rotP[2] + centerZ, basis, 220);
          if (!proj.visible) continue;
          const drawR = (8.5 + beatPulse * 5) * proj.scale * sc;
          ctx.globalAlpha = Math.min(0.95, (0.35 + proj.scale * 0.5) * st.ribbonOpacity * dim);
          ctx.drawImage(sprites.accentDot, proj.sx - drawR, proj.sy - drawR, drawR * 2, drawR * 2);
        }
      }
      ctx.globalAlpha = 1;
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

      const layers = 11;
      const cols = 48;
      const camForwardZ = -cam.z * 0.65;

      for (let r = layers - 1; r >= 0; r--) {
        const v = r / (layers - 1);
        const rz = wrapMod(-40 + v * 920 * (0.65 + 0.35 * depth) - camForwardZ + 120, 1040) - 120;
        const bin = Math.min(frequency.length - 1, 2 + r * 4);
        const rowEnergy = ((frequency[bin] ?? 0) / 255) * react;

        const pts: CurvePt[] = [];
        for (let c = 0; c <= cols; c++) {
          const u = c / cols;
          const rx = (u - 0.5) * 2350 - ((cam.x * 0.25 * (1.2 - v * 0.6)) % 400);
          const env = Math.sin(u * Math.PI);
          const ridge =
            Math.sin(u * Math.PI * 3.4 - t * 0.85 + r * 0.58) * (42 + energy * 55 * react) +
            Math.cos(u * Math.PI * 5.8 + t * 0.52 - r * 0.42) * (18 + rowEnergy * 52 + beatPulse * 24);
          const ry = 85 + (v - 0.35) * 165 - ridge * env * st.ribbonAmplitude - cam.y * 0.14;
          const p = projectRelative3D(rx, ry, rz, basis, 280);
          if (p.visible) {
            pts.push({ x: p.sx, y: p.sy, u, zNorm: Math.max(0.25, Math.min(1.25, p.scale)) });
          }
        }

        if (pts.length < 4) continue;
        const depthFade = Math.sin(v * Math.PI) * 0.8 + 0.2;
        const baseAlpha = (0.14 + depthFade * 0.44 + rowEnergy * 0.18) * st.ribbonOpacity * dim;
        const isHero = r === 4 || r === 5;
        const rgb = r % 3 === 0 ? pal.beatAccent : isHero ? pal.ribbonMain : pal.ribbonSub;

        const smooth = smoothCurvePoints(pts, 1);
        const minY = smooth.reduce((acc, p) => Math.min(acc, p.y), h);
        const curtainDrop = 80 * (1.2 - v * 0.65) * sc;
        const grad = ctx.createLinearGradient(0, minY, 0, minY + curtainDrop * 2.0);
        grad.addColorStop(0, `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, ${(baseAlpha * (pal.isDark ? 0.24 : 0.16)).toFixed(3)})`);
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
      const accent = gratingVoice - gratingVoiceAverage;
      sinceVocalRipple += dt;
      if (accent < 0.012) vocalArmed = true;
      const vocalOnset = voiceTarget > 0.12 && accent > 0.045 && vocalArmed && sinceVocalRipple >= 0.2;
      const vocalSide = nextVocalSide;
      if (vocalOnset) {
        vocalArmed = false;
        sinceVocalRipple = 0;
        nextVocalSide = vocalSide === 0 ? 1 : 0;
      }

      const leftYFrac = 0.5 + Math.sin(t * 0.34) * 0.08;
      const rightYFrac = 0.5 + Math.cos(t * 0.31) * 0.08;
      for (const side of GRATING_SIDES) {
        const left = side === 0;
        const band = left ? leftBand : rightBand;
        const elapsed = t - lastGratingRippleT[side];
        let kind: GratingRippleKind;
        if (vocalOnset && side === vocalSide) kind = 'vocal';
        else if (band > (left ? 0.28 : 0.26) && elapsed > (left ? 0.62 : 0.68)) kind = 'band';
        else if (elapsed > (left ? 2.35 : 2.55)) kind = 'ambient';
        else continue;

        lastGratingRippleT[side] = t;
        gratingRippleSeq++;
        const intensity = kind === 'vocal'
          ? Math.min(1.22, 0.45 + gratingVoice + accent * 0.55)
          : Math.min(1.22, 0.36 + band * (left ? 1.15 : 1.25) + beatPulse * (left ? 0.35 : 0.28) * react);
        const alternateTint = gratingRippleSeq % 2 === 0;
        gratingRipples.push({
          kind, side,
          yFrac: left ? leftYFrac : rightYFrac,
          radius: 0.015,
          maxRadius: 1.05 + intensity * 0.34,
          speed: ((left ? 0.22 : 0.21) + intensity * 0.16) * Math.max(0.45, st.ribbonSpeed) * GRATING_WAVES[kind].speed,
          strength: intensity,
          colorSlot: kind === 'vocal' ? 5 : left ? (alternateTint ? 1 : 0) : (alternateTint ? 3 : 4),
        });
      }

      while (gratingRipples.length > 10) gratingRipples.shift();
      for (let i = gratingRipples.length - 1; i >= 0; i--) {
        gratingRipples[i].radius += dt * gratingRipples[i].speed;
        if (gratingRipples[i].radius >= gratingRipples[i].maxRadius) {
          gratingRipples.splice(i, 1);
        }
      }

      const breath = 1 + gratingSmoothEnergy * 0.24 + Math.min(0.25, beatPulse * 0.14 * react);
      const fw = gratingFieldCanvas.width;
      const fh = gratingFieldCanvas.height;

      // Blend signature iridescent optical-grating palette subtly with current album accent
      const mixAlbum = (base: [number, number, number], weight: number): [number, number, number] => [
        Math.round(base[0] * (1 - weight) + pal.beatAccent[0] * weight),
        Math.round(base[1] * (1 - weight) + pal.beatAccent[1] * weight),
        Math.round(base[2] * (1 - weight) + pal.beatAccent[2] * weight),
      ];

      const paletteSlots: Array<[number, number, number]> = isDark
        ? [
            mixAlbum([64, 134, 252], 0.20), // luminous cobalt-azure
            mixAlbum([30, 224, 194], 0.14), // vibrant aurora emerald-teal
            mixAlbum([42, 56, 158], 0.22),  // deep midnight indigo
            mixAlbum([156, 92, 248], 0.18), // radiant orchid violet
            mixAlbum([242, 184, 188], 0.16), // warm champagne-rose horizon
            mixAlbum([206, 158, 246], 0.18), // soft iris lavender
          ]
        : [
            mixAlbum([94, 150, 250], 0.20), // airy cerulean blue
            mixAlbum([46, 218, 200], 0.14), // fresh aqua mint-teal
            mixAlbum([86, 108, 216], 0.22), // crisp periwinkle indigo
            mixAlbum([164, 114, 248], 0.18), // pastel orchid violet
            mixAlbum([250, 206, 184], 0.14), // warm champagne peach glow
            mixAlbum([240, 182, 226], 0.16), // luminous pearl-blush rose
          ];

      // 1. Render smooth multi-chromatic flowing light field onto offscreen buffer
      const bgGrad = gratingFieldCtx.createLinearGradient(0, 0, fw, fh);
      if (isDark) {
        bgGrad.addColorStop(0, 'rgb(20, 34, 84)');
        bgGrad.addColorStop(0.35, 'rgb(22, 52, 108)');
        bgGrad.addColorStop(0.68, 'rgb(42, 32, 98)');
        bgGrad.addColorStop(1, 'rgb(64, 48, 86)');
      } else {
        bgGrad.addColorStop(0, 'rgb(132, 162, 234)');
        bgGrad.addColorStop(0.35, 'rgb(134, 202, 236)');
        bgGrad.addColorStop(0.68, 'rgb(188, 168, 238)');
        bgGrad.addColorStop(1, 'rgb(248, 214, 202)');
      }
      gratingFieldCtx.globalCompositeOperation = 'source-over';
      gratingFieldCtx.fillStyle = bgGrad;
      gratingFieldCtx.fillRect(0, 0, fw, fh);

      const camParallaxX = -cam.x * 0.00024 * depth + cam.yaw * 0.18;
      const camParallaxY = -cam.y * 0.0002 * depth + cam.pitch * 0.14;

      gratingFieldCtx.globalCompositeOperation = isDark ? 'screen' : 'lighter';
      for (const pl of gratingPlumes) {
        const bin = Math.min(frequency.length - 1, pl.bandIdx);
        const bandAmp = ((frequency[bin] ?? 0) / 255) * react;
        const cx =
          (pl.xFrac +
            Math.sin(t * pl.speed + pl.phase) * pl.driftX * st.ribbonAmplitude +
            camParallaxX) *
          fw;
        const cy =
          (pl.yFrac +
            Math.cos(t * pl.speed * 0.85 + pl.phase) * pl.driftY * st.ribbonAmplitude +
            camParallaxY) *
          fh;
        const rx = pl.rxFrac * fw * (0.94 + bandAmp * 0.22);
        const ry = pl.ryFrac * fh * (0.96 + gratingSmoothEnergy * 0.16);
        const col = paletteSlots[pl.colorSlot];
        const peakA = (isDark ? 0.84 : 0.52) * (0.88 + bandAmp * 0.28);

        gratingFieldCtx.save();
        gratingFieldCtx.translate(cx, cy);
        gratingFieldCtx.scale(1, ry / Math.max(1, rx));
        const g = gratingFieldCtx.createRadialGradient(0, 0, 0, 0, 0, rx);
        g.addColorStop(0, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${peakA.toFixed(3)})`);
        g.addColorStop(0.48, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(peakA * 0.5).toFixed(3)})`);
        g.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
        gratingFieldCtx.fillStyle = g;
        gratingFieldCtx.fillRect(-rx, -rx, rx * 2, rx * 2);
        gratingFieldCtx.restore();
      }

      // 1B. Paint Left & Right Acoustic Wave-Emitter Halos + Soft Feathered Circular Ripples BEHIND the Fluted Glass!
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
        const fade = Math.pow(Math.max(0, 1 - prog), 1.45) * rp.strength * profile.opacity;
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
        const peakA = Math.min(isDark ? 0.68 : 0.42, fade * (isDark ? 0.52 : 0.30));
        ringGrad.addColorStop(0, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
        ringGrad.addColorStop(0.36, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(peakA * 0.72).toFixed(3)})`);
        ringGrad.addColorStop(
          0.52,
          isDark
            ? `rgba(${Math.min(255, col[0] + 70)}, ${Math.min(255, col[1] + 70)}, ${Math.min(255, col[2] + 70)}, ${peakA.toFixed(3)})`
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

      // 2. Project the light field through vertical cylindrical fluted glass ribs (with per-rib ripple optical distortion!)
      const zScale = Math.max(0.84, Math.min(1.22, 1 - cam.z * 0.00032 * depth));
      const baseRibW = Math.max(22, Math.min(36, w / 46)) * zScale;
      const ribShiftX = wrapMod(-cam.x * 0.08 * depth, baseRibW);
      const ribCount = Math.ceil((w + baseRibW * 2) / baseRibW);

      const masterAlpha = Math.min(0.95, (isDark ? 0.82 : 0.88) * st.ribbonOpacity * dim);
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
            rippleBend += slope * env * dir * 5.8 * st.ribbonAmplitude;
            rippleBoost += wavePhase * env * 0.42;
          }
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
      }

      // 2B. Soft Left & Right Edge Acoustic Emitter Aura Glows (ripples remain 100% physically refracted inside the flutes!)
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const drawEdgeEmitterNode = (side: 0 | 1, yFrac: number, amp: number, col: [number, number, number]) => {
        const ex = side === 0 ? 0 : w;
        const ey = yFrac * h;
        const outerR = (58 + amp * 92) * sc;
        const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, outerR);
        const a = Math.min(0.68, (isDark ? 0.28 : 0.22) + amp * 0.42) * st.ribbonOpacity * dim;
        g.addColorStop(0, `rgba(255, 255, 255, ${(a * 0.92).toFixed(3)})`);
        g.addColorStop(0.26, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(a * 0.62).toFixed(3)})`);
        g.addColorStop(1, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(ex - outerR, ey - outerR, outerR * 2, outerR * 2);
      };
      drawEdgeEmitterNode(0, leftYFrac, gratingLeftSmooth, paletteSlots[1]);
      drawEdgeEmitterNode(1, rightYFrac, gratingRightSmooth, paletteSlots[3]);
      ctx.restore();

      // 3. Soft diagonal optical sheen gliding slowly across the fluted glass ridges
      const sheenX = ((t * 0.065 + 0.25 + cam.yaw * 0.2) % 1.6) * w - w * 0.3;
      const sheenW = w * 0.38;
      const sheenGrad = ctx.createLinearGradient(sheenX - sheenW * 0.5, 0, sheenX + sheenW * 0.5, h * 0.35);
      const sheenA = (isDark ? 0.09 : 0.16) * breath;
      sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      sheenGrad.addColorStop(0.5, `rgba(255, 255, 255, ${sheenA.toFixed(3)})`);
      sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = sheenGrad;
      ctx.fillRect(0, 0, w, h);

      // 4. Subtle center lyric-sanctuary cushion so foreground typography always reads effortlessly
      ctx.globalCompositeOperation = 'source-over';
      const cushion = ctx.createRadialGradient(
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.06,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.68
      );
      if (isDark) {
        cushion.addColorStop(0, 'rgba(8, 12, 24, 0.26)');
        cushion.addColorStop(0.55, 'rgba(8, 12, 24, 0.10)');
        cushion.addColorStop(1, 'rgba(6, 10, 20, 0.30)');
      } else {
        cushion.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
        cushion.addColorStop(0.55, 'rgba(255, 255, 255, 0.06)');
        cushion.addColorStop(1, 'rgba(244, 248, 255, 0.12)');
      }
      ctx.fillStyle = cushion;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    };

    /* ============================================================
       EFFECT 7: 3D Perspective Acoustic Water Mirror & Ripples (水镜涟漪)
       Vast serene 3D dark-glass / mist water plane stretching to the
       horizon, drum-beat concentric 3D acoustic ripples, optical
       water caustic shimmer lines, and dancing surface glints!
       ============================================================ */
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

      const planeY = h * 0.25 + 32 - cam.y * 0.16 * depth;
      const camForwardZ = -cam.z * 0.55;

      // Spawn new 3D water droplets on drum beats or calm periodic droplets
      const beatSpawn = beatPulse > 0.48 && t - lastWaterDropT > 0.42;
      const calmSpawn = t - lastWaterDropT > 1.75;
      if (beatSpawn || calmSpawn) {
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
          strength: beatSpawn ? Math.min(1.15, 0.72 + beatPulse * 0.45) : 0.62,
        });
        if (waterDrops.length > 7) waterDrops.shift();
      }
      for (let i = waterDrops.length - 1; i >= 0; i--) {
        waterDrops[i].age += dt * (0.85 + energy * 0.35 * react);
        if (waterDrops[i].age >= waterDrops[i].maxAge) waterDrops.splice(i, 1);
      }

      // 1. Soft Misty Horizon Reflection Band
      const horizonProj = projectRelative3D(0, planeY, 1080, basis, 280);
      if (horizonProj.visible) {
        const hy = horizonProj.sy;
        const bandH = Math.max(80, h * 0.22);
        const hGrad = ctx.createLinearGradient(0, hy - bandH * 0.55, 0, hy + bandH);
        const hA = (isDark ? 0.2 : 0.14) * (0.75 + energy * 0.45 * react + beatPulse * 0.2) * st.ribbonOpacity * dim;
        hGrad.addColorStop(0, `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, 0)`);
        hGrad.addColorStop(0.45, `rgba(${pal.beatAccent[0]}, ${pal.beatAccent[1]}, ${pal.beatAccent[2]}, ${hA.toFixed(3)})`);
        hGrad.addColorStop(1, `rgba(${pal.mistPrimary[0]}, ${pal.mistPrimary[1]}, ${pal.mistPrimary[2]}, 0)`);
        ctx.fillStyle = hGrad;
        ctx.fillRect(0, hy - bandH * 0.55, w, bandH * 1.55);
      }

      // 2. 18 Receding 3D Liquid Wave Shimmer Lines (subtle caustic topography across the water surface)
      const waveRows = 18;
      const waveCols = 44;
      ctx.lineCap = 'round';
      for (let r = waveRows - 1; r >= 0; r--) {
        const v = r / (waveRows - 1);
        const rz = wrapMod(60 + v * 980 - camForwardZ * 0.55 + 100, 1080) - 40;
        if (rz < 20) continue;
        const bin = Math.min(frequency.length - 1, 2 + r * 2);
        const rowAmp = ((frequency[bin] ?? 0) / 255) * react;

        const zNorm = Math.max(0.08, Math.min(1, 1 - rz / 1060));
        const rowAlpha = (0.06 + zNorm * 0.24 + rowAmp * 0.12) * st.ribbonOpacity * dim;
        if (rowAlpha < 0.014) continue;

        ctx.beginPath();
        let started = false;
        for (let c = 0; c <= waveCols; c++) {
          const u = c / waveCols;
          const rx = (u - 0.5) * 2300 - ((cam.x * 0.35 * depth) % 360);
          // Smooth Gerstner-inspired swell + subtle ripple interference
          let dy =
            Math.sin(rx * 0.006 + t * 1.05 + r * 0.55) * (6 + rowAmp * 14 * st.ribbonAmplitude) +
            Math.cos(rx * 0.011 - t * 0.72 + rz * 0.008) * 4;
          for (const drop of waterDrops) {
            const dist = Math.hypot(rx - drop.x, rz - drop.z);
            const front = (drop.age / drop.maxAge) * drop.maxRadius;
            const diff = dist - front;
            if (Math.abs(diff) < 55) {
              const env = (1 - drop.age / drop.maxAge) * Math.cos((diff / 55) * Math.PI * 0.5);
              dy -= Math.sin(diff * 0.16) * env * 11 * drop.strength;
            }
          }
          const p = projectRelative3D(rx, planeY + dy, rz, basis, 280);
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
        const rgb = r % 3 === 0 ? pal.beatAccent : pal.ribbonSub;
        ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${rowAlpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.55, (0.65 + zNorm * 0.85) * sc);
        ctx.stroke();
      }

      // 3. Expanding Concentric 3D Acoustic Ripple Rings + Impact Light Drops
      const ringSegs = 48;
      for (const drop of waterDrops) {
        const progress = drop.age / drop.maxAge;
        const fade = Math.pow(1 - progress, 1.35) * drop.strength;
        if (fade < 0.02) continue;

        const dx = drop.x - cam.x * 0.25 * depth;
        const dz = drop.z - camForwardZ * 0.25;

        // Impact splash glint during first 0.55s of droplet hit
        if (drop.age < 0.65) {
          const hitP = projectRelative3D(dx, planeY - (0.65 - drop.age) * 14, dz, basis, 280);
          if (hitP.visible) {
            const sparkA = (1 - drop.age / 0.65) * 0.9 * st.ribbonOpacity * dim;
            const sparkR = (16 + (1 - drop.age / 0.65) * 14) * hitP.scale * sc;
            ctx.save();
            if (isDark) ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = sparkA;
            ctx.drawImage(sprites.starGlint, hitP.sx - sparkR, hitP.sy - sparkR, sparkR * 2, sparkR * 2);
            ctx.restore();
          }
        }

        // 3 concentric trailing ripples per impact
        for (let ringIdx = 0; ringIdx < 3; ringIdx++) {
          const ringP = progress - ringIdx * 0.11;
          if (ringP <= 0.01 || ringP >= 1) continue;
          const rNow = Math.pow(ringP, 0.82) * drop.maxRadius;
          const ringFade = Math.pow(1 - ringP, 1.3) * (1 - ringIdx * 0.26) * fade;
          const ringAlpha = Math.min(0.88, ringFade * (isDark ? 0.72 : 0.62) * st.ribbonOpacity * dim);
          if (ringAlpha < 0.015) continue;

          ctx.beginPath();
          let started = false;
          for (let k = 0; k <= ringSegs; k++) {
            const ang = (k / ringSegs) * Math.PI * 2;
            const wx = dx + Math.cos(ang) * rNow;
            const wz = dz + Math.sin(ang) * rNow;
            const p = projectRelative3D(wx, planeY, wz, basis, 280);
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

      // 4. Shimmering Water Surface Caustic Glints (水面波光粼粼)
      for (const sp of waterSparkles) {
        const rz = wrapMod(sp.z - camForwardZ * 0.55 + 40, 1020) + 40;
        const rx = sp.x - ((cam.x * 0.35 * depth) % 360);
        const waveY = planeY + Math.sin(rx * 0.008 + t * 1.4 + sp.phase) * 5;
        const p = projectRelative3D(rx, waveY, rz, basis, 280);
        if (!p.visible || p.sx < -30 || p.sx > w + 30 || p.sy < -30 || p.sy > h + 30) continue;

        const glintWave = Math.pow(0.5 + 0.5 * Math.sin(t * 2.8 + sp.phase * 2.1), 3);
        const zFade = Math.max(0.15, Math.min(1, 1 - rz / 1080));
        const a = glintWave * zFade * (0.42 + beatPulse * 0.42 * react) * st.ribbonOpacity * dim;
        if (a < 0.04) continue;
        const drawR = Math.max(3, sp.size * (2.4 + glintWave * 1.6) * p.scale * sc);
        ctx.globalAlpha = Math.min(0.92, a);
        ctx.drawImage(sprites.accentDot, p.sx - drawR, p.sy - drawR, drawR * 2, drawR * 2);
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

      const PORTAL_COUNT = 15;
      const Z_NEAR = -160;
      const Z_SPAN = 1860;
      const spacing = Z_SPAN / PORTAL_COUNT;

      // Properly integrate travel distance (NEVER multiply total time t by instantaneous energy!)
      corridorTravelZ += dt * (56 + corridorSmoothEnergy * 48) * st.ribbonSpeed;
      const travelZ = corridorTravelZ - cam.z * 0.62;

      // Gentle, unhurried travelling light wave (at most 1 wave every 1.15s, soft wide bell)
      if (beatPulse > 0.56 && t - lastCorridorBeatT > 1.15) {
        lastCorridorBeatT = t;
        corridorWaves.push({ z: Z_NEAR + 220, strength: Math.min(0.62, 0.36 + corridorSmoothBeat * 0.35) });
        if (corridorWaves.length > 2) corridorWaves.shift();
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
        scalePulse: number;
        waveGlow: number;
        corners: Array<{ sx: number; sy: number; visible: boolean }>;
      }> = [];

      for (let i = 0; i < PORTAL_COUNT; i++) {
        const z = wrapMod(i * spacing - travelZ, Z_SPAN) + Z_NEAR;

        let waveGlow = 0;
        for (const cw of corridorWaves) {
          const dist = Math.abs(z - cw.z);
          if (dist < 360) {
            const norm = 1 - dist / 360;
            const g = norm * norm * (3 - 2 * norm) * cw.strength;
            if (g > waveGlow) waveGlow = g;
          }
        }

        // Slow, architectural corkscrew drift receding softly into Z infinity
        const twist =
          Math.sin(z * 0.0018 - t * 0.19) * 0.16 * depth * st.ribbonAmplitude +
          (z / Z_SPAN) * 0.1 * Math.cos(t * 0.12);
        const scalePulse = 1 + waveGlow * 0.022 + corridorSmoothEnergy * 0.018;

        const cornerAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
        const corners = cornerAngles.map((a) => {
          const ca = Math.cos(a), sa = Math.sin(a);
          const lx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.46) * (halfW - cornerR * 0.12) * scalePulse;
          const ly = Math.sign(sa) * Math.pow(Math.abs(sa), 0.46) * (halfH - cornerR * 0.12) * scalePulse;
          const ct = Math.cos(twist), stw = Math.sin(twist);
          const rx = lx * ct - ly * stw - cam.x * 0.1 * depth;
          const ry = lx * stw + ly * ct - cam.y * 0.1 * depth;
          return projectRelative3D(rx, ry, z, basis, 280);
        });

        portals.push({ z, twist, scalePulse, waveGlow, corners });
      }
      portals.sort((a, b) => b.z - a.z);

      // 1. 4 Delicate Architectural Perspective Guide Rails into the vanishing point
      ctx.lineCap = 'round';
      for (let cIdx = 0; cIdx < 4; cIdx++) {
        for (let p = 0; p < portals.length - 1; p++) {
          const a = portals[p].corners[cIdx];
          const b = portals[p + 1].corners[cIdx];
          if (!a.visible || !b.visible) continue;
          const zNorm = Math.max(0.05, Math.min(1, 1 - (portals[p].z - Z_NEAR) / Z_SPAN));
          const railA = (0.03 + zNorm * 0.1 + portals[p].waveGlow * 0.06) * st.ribbonOpacity * dim;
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
          farFade *
          st.ribbonOpacity *
          dim;
        if (baseA < 0.012) continue;

        const ct = Math.cos(po.twist);
        const stw = Math.sin(po.twist);
        const cxOff = -cam.x * 0.1 * depth;
        const cyOff = -cam.y * 0.1 * depth;

        const projPts: Array<{ sx: number; sy: number; scale: number; visible: boolean }> = [];
        let anyVisible = false;
        for (let k = 0; k < PORTAL_PTS; k++) {
          const lx = portalTemplate[k][0] * po.scalePulse;
          const ly = portalTemplate[k][1] * po.scalePulse;
          const rx = lx * ct - ly * stw + cxOff;
          const ry = lx * stw + ly * ct + cyOff;
          const pr = projectRelative3D(rx, ry, po.z, basis, 280);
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
      }

      // 3. Calm Drifting Corridor Fireflies gliding smoothly along the side walls
      for (const sp of corridorSparks) {
        sp.z = wrapMod(sp.z - dt * (sp.speed + corridorSmoothEnergy * 75) * st.ribbonSpeed - Z_NEAR, Z_SPAN) + Z_NEAR;
        const twist = Math.sin(sp.z * 0.0018 - t * 0.19) * 0.16 * depth * st.ribbonAmplitude;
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
        const ct = Math.cos(twist), stw = Math.sin(twist);
        const rx = lx * ct - ly * stw - cam.x * 0.1 * depth;
        const ry = lx * stw + ly * ct - cam.y * 0.1 * depth;

        const pHead = projectRelative3D(rx, ry, sp.z, basis, 280);
        const pTail = projectRelative3D(rx, ry, sp.z + 52 + corridorSmoothEnergy * 24, basis, 280);
        if (!pHead.visible || !pTail.visible) continue;
        const nearFade = Math.max(0, Math.min(1, (sp.z - Z_NEAR) / 220));
        const farFade = Math.max(0, Math.min(1, (Z_NEAR + Z_SPAN - sp.z) / 420));
        const a = (0.22 + corridorSmoothBeat * 0.14) * nearFade * farFade * st.ribbonOpacity * dim;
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

      if (effect !== 'none' && cardDimFactor > 0.015) {
        const audio = audioEngine.sample();
        const { energy, frequency, beatPulse, isPlaying } = audio;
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
            drawAcousticRingsEffect(w, h, timeAcc, frequency, beatPulse, cardDimFactor, basis, sprites);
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
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      audioEngine.removeEventListener('play', resetGratingVoice);
      audioEngine.removeEventListener('seeking', resetGratingVoice);
      audioEngine.removeEventListener('sourcechange', resetGratingVoice);
    };
  }, [cameraRef, frameDue, lyricsRef]);

  const fullViewport = settings.spatialEffect === 'optical_grating';
  return <canvas ref={canvasRef} className={`silk-ribbons-canvas${fullViewport ? ' is-optical-grating' : ''}`} aria-hidden="true" />;
};
