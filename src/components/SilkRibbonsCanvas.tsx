import React, { useEffect, useRef } from 'react';
import { IslandStage, PaletteColors, TweakSettings } from '../types';
import { audioEngine } from '../audio/audioEngine';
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

interface EffectSprites {
  mainDot: HTMLCanvasElement;
  accentDot: HTMLCanvasElement;
  softHalo: HTMLCanvasElement;
  mainHalo: HTMLCanvasElement;
}

function buildEffectSprites(pal: PaletteColors): EffectSprites {
  return {
    mainDot: createGlowSprite(pal.ribbonMain, pal.isDark, 48),
    accentDot: createGlowSprite(pal.beatAccent, pal.isDark, 48),
    softHalo: createGlowSprite(pal.beatAccent, false, 64),
    mainHalo: createGlowSprite(pal.ribbonMain, false, 64),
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

interface Prism3DSpec {
  x: number;
  y: number;
  z: number;
  radius: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  kind: 'octa' | 'monolith';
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

function createPrisms3D(count: number): Prism3DSpec[] {
  let seed = 8891;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const list: Prism3DSpec[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + rand() * 0.32;
    const radiusOrbit = 310 + rand() * 440;
    list.push({
      x: Math.cos(angle) * radiusOrbit,
      y: Math.sin(angle) * radiusOrbit * 0.62,
      z: -120 + (i / count) * 860 + (rand() - 0.5) * 90,
      radius: 46 + rand() * 58,
      rx: rand() * Math.PI * 2,
      ry: rand() * Math.PI * 2,
      rz: rand() * Math.PI * 2,
      vrx: (rand() - 0.5) * 0.34,
      vry: (rand() - 0.5) * 0.44,
      vrz: (rand() - 0.5) * 0.2,
      kind: i % 3 === 0 ? 'monolith' : 'octa',
      phase: rand() * Math.PI * 2,
    });
  }
  return list;
}

const OCTA_VERTS: Array<[number, number, number]> = [
  [0, -1.28, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, 1.28, 0],
];

const OCTA_FACES: Array<[number, number, number]> = [
  [0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1],
  [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4],
];

const MONO_VERTS: Array<[number, number, number]> = [
  [-0.58, -1.35, -0.58], [0.58, -1.35, -0.58], [0.58, 1.35, -0.58], [-0.58, 1.35, -0.58],
  [-0.58, -1.35, 0.58], [0.58, -1.35, 0.58], [0.58, 1.35, 0.58], [-0.58, 1.35, 0.58],
];

const MONO_FACES: Array<[number, number, number, number]> = [
  [0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [4, 5, 1, 0], [3, 2, 6, 7],
];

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

export const SilkRibbonsCanvas: React.FC<SilkRibbonsCanvasProps> = ({
  palette,
  settings,
  islandStage,
  shotPlan,
  cameraRef,
  stageScale,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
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
    const prisms = createPrisms3D(10);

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
       EFFECT 6: True 3D Fresnel Glass Prisms (悬浮棱镜)
       ============================================================ */
    const drawFloatingPrismsEffect = (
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
      const camForwardZ = -cam.z * 0.72;

      const items = prisms.map((p) => {
        p.rx += p.vrx * dt * (1 + energy * 0.9 * react) * st.ribbonSpeed;
        p.ry += p.vry * dt * (1 + energy * 0.9 * react) * st.ribbonSpeed;
        p.rz += p.vrz * dt * (1 + energy * 0.5 * react) * st.ribbonSpeed;
        const wx = p.x + Math.sin(t * 0.42 + p.phase) * 32 - cam.x * 0.22 * depth;
        const wy = p.y + Math.cos(t * 0.34 + p.phase) * 26 - cam.y * 0.22 * depth;
        const wz = wrapMod(p.z - camForwardZ + 180, 1080) - 180;
        const centerProj = projectRelative3D(wx, wy, wz, basis, 280);
        return { p, wx, wy, wz, centerProj };
      });
      items.sort((a, b) => b.centerProj.zCam - a.centerProj.zCam);

      const lightDir: [number, number, number] = [-0.45, -0.68, -0.58];

      for (const { p, wx, wy, wz, centerProj } of items) {
        if (!centerProj.visible || centerProj.sx < -160 || centerProj.sx > w + 160 || centerProj.sy < -160 || centerProj.sy > h + 160) {
          continue;
        }

        const rad = p.radius * sc * (1 + beatPulse * 0.1 * react);
        const verts = p.kind === 'monolith' ? MONO_VERTS : OCTA_VERTS;
        const faces = p.kind === 'monolith' ? MONO_FACES : OCTA_FACES;

        const worldVerts = verts.map((v) => {
          const rv = rotateLocal3D(v, p.rx, p.ry, p.rz);
          return [wx + rv[0] * rad, wy + rv[1] * rad, wz + rv[2] * rad] as [number, number, number];
        });
        const projVerts = worldVerts.map((wv) => projectRelative3D(wv[0], wv[1], wv[2], basis, 280));
        if (projVerts.some((pv) => !pv.visible)) continue;

        const distFade = Math.max(0.15, Math.min(1, 1 - (centerProj.zCam - 180) / 1450));
        const baseAlpha = (0.22 + distFade * 0.44 + beatPulse * 0.15) * st.ribbonOpacity * dim;

        const glowR = rad * centerProj.scale * 1.9;
        ctx.globalAlpha = Math.min(1, baseAlpha * 0.28);
        ctx.drawImage(sprites.softHalo, centerProj.sx - glowR, centerProj.sy - glowR, glowR * 2, glowR * 2);
        ctx.globalAlpha = 1;

        const shadedFaces = faces.map((idxs) => {
          const v0 = worldVerts[idxs[0]];
          const v1 = worldVerts[idxs[1]];
          const v2 = worldVerts[idxs[2]];
          const e1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
          const e2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
          const nx = e1[1] * e2[2] - e1[2] * e2[1];
          const ny = e1[2] * e2[0] - e1[0] * e2[2];
          const nz = e1[0] * e2[1] - e1[1] * e2[0];
          const nLen = Math.hypot(nx, ny, nz) || 1;
          const nnx = nx / nLen, nny = ny / nLen, nnz = nz / nLen;
          const ndotl = Math.max(0, Math.abs(nnx * lightDir[0] + nny * lightDir[1] + nnz * lightDir[2]));
          const fresnel = Math.pow(1 - Math.min(1, Math.abs(nnz)), 1.6);
          const avgZ = idxs.reduce((s, idx) => s + projVerts[idx].zCam, 0) / idxs.length;
          return { idxs, avgZ, ndotl, fresnel };
        });
        shadedFaces.sort((a, b) => b.avgZ - a.avgZ);

        ctx.lineJoin = 'round';
        for (const f of shadedFaces) {
          ctx.beginPath();
          const first = projVerts[f.idxs[0]];
          ctx.moveTo(first.sx, first.sy);
          for (let k = 1; k < f.idxs.length; k++) {
            const pt = projVerts[f.idxs[k]];
            ctx.lineTo(pt.sx, pt.sy);
          }
          ctx.closePath();

          const fillAlpha = (0.04 + f.ndotl * 0.1 + f.fresnel * 0.09) * baseAlpha;
          const fillRgb = f.ndotl > 0.55 ? pal.beatAccent : pal.mistPrimary;
          ctx.fillStyle = `rgba(${fillRgb[0]}, ${fillRgb[1]}, ${fillRgb[2]}, ${fillAlpha.toFixed(3)})`;
          ctx.fill();

          const edgeAlpha = Math.min(0.85, (0.28 + f.fresnel * 0.52 + f.ndotl * 0.2) * baseAlpha);
          const edgeRgb = f.fresnel > 0.45 ? pal.ribbonMain : pal.ribbonSub;
          ctx.strokeStyle = `rgba(${edgeRgb[0]}, ${edgeRgb[1]}, ${edgeRgb[2]}, ${edgeAlpha.toFixed(3)})`;
          ctx.lineWidth = (0.65 + f.fresnel * 0.7) * sc;
          ctx.stroke();
        }
      }
    };

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) {
        lastNow = now;
        return;
      }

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
        const { energy, frequency, beatPulse, isPlaying } = audioEngine.sample();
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
          case 'floating_prism':
            drawFloatingPrismsEffect(w, h, dt, timeAcc, energy, beatPulse, cardDimFactor, basis, sprites);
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
    };
  }, [cameraRef]);

  return <canvas ref={canvasRef} className="silk-ribbons-canvas" aria-hidden="true" />;
};
