import { CameraMode, IslandStage, LyricLine, TweakSettings } from '../types';

export interface Vec2 {
  x: number;
  y: number;
}

export interface ShotWaypoint {
  x: number;
  y: number;
  z: number; // CSS-space Z coordinate (-z = deeper into screen, +z = closer to camera)
  rot: number;
  zoom: number;
  pitch: number; // 3D X-axis spatial angle (deg)
  yaw: number;   // 3D Y-axis spatial angle (deg)
  shotFreq: number; // Per-shot spring frequency (Hz) for genuinely varied motion cadence
  shotZeta: number; // Per-shot damping ratio
  zArcBoost: number; // Mid-flight Z excursion during transitions
  echoAngle: number;
  echoDir: 1 | -1;
  autoEcho: boolean;
}

export interface SampledPathPoint {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  s: number;
}

export interface ShotPlan {
  mode: CameraMode;
  waypoints: ShotWaypoint[];
  spine: SampledPathPoint[];
  waypointS: number[];
  totalS: number;
}

export interface CameraPose {
  x: number;
  y: number;
  z: number; // Camera Z in CSS-3D world coords (-z = advancing deeper into 3D space!)
  rot: number;
  zoom: number;
  pitch: number;
  yaw: number;
  velX: number;
  velY: number;
  velZ: number;
  velYaw: number;
  velPitch: number;
  ribbonHeadS: number;
  ribbonCamS: number;
  warpIntensity: number; // 0..1 dynamic speed surge for spatial effects
}

export interface CameraBasis {
  cosY: number;
  sinY: number;
  cosP: number;
  sinP: number;
  cosR: number;
  sinR: number;
  focal: number;
  cx: number;
  cy: number;
}

export interface Projected3D {
  sx: number;
  sy: number;
  zCam: number;
  scale: number;
  dof: number; // 0 = sharp on focal plane, 1 = out-of-focus bokeh
  visible: boolean;
}

export function buildCameraBasis(
  cam: CameraPose,
  w: number,
  h: number,
  depthScale: number
): CameraBasis {
  const d = Math.max(0.1, depthScale);
  const angleMul = Math.min(1.55, 0.78 + 0.45 * d);
  const yawRad = ((-cam.yaw * Math.PI) / 180) * angleMul;
  const pitchRad = ((-cam.pitch * Math.PI) / 180) * angleMul;
  const rollRad = (-cam.rot * Math.PI) / 180;
  const focal = Math.max(520, Math.min(w, h) * 0.92) * cam.zoom;
  return {
    cosY: Math.cos(yawRad),
    sinY: Math.sin(yawRad),
    cosP: Math.cos(pitchRad),
    sinP: Math.sin(pitchRad),
    cosR: Math.cos(rollRad),
    sinR: Math.sin(rollRad),
    focal,
    cx: w * 0.5,
    cy: h * 0.5,
  };
}

/**
 * Projects a camera-local 3D point (rx, ry, rz) where +rz points INTO the screen
 * through full 3D yaw/pitch/roll camera rotation and perspective frustum.
 */
export function projectRelative3D(
  rx: number,
  ry: number,
  rz: number,
  basis: CameraBasis,
  focusZ = 340,
  out?: Projected3D
): Projected3D {
  const x1 = rx * basis.cosY - rz * basis.sinY;
  const z1 = rx * basis.sinY + rz * basis.cosY;

  const y2 = ry * basis.cosP - z1 * basis.sinP;
  const z2 = ry * basis.sinP + z1 * basis.cosP;

  const x3 = x1 * basis.cosR - y2 * basis.sinR;
  const y3 = x1 * basis.sinR + y2 * basis.cosR;

  const zCam = z2 + basis.focal;
  const visible = zCam >= 48;
  const scale = visible ? basis.focal / zCam : 0;
  const sx = visible ? basis.cx + x3 * scale : 0;
  const sy = visible ? basis.cy + y3 * scale : 0;
  const dof = visible ? Math.min(1, Math.abs(z2 - focusZ) / 540) : 1;
  if (!out) return { sx, sy, zCam, scale, dof, visible };
  out.sx = sx;
  out.sy = sy;
  out.zCam = zCam;
  out.scale = scale;
  out.dof = dof;
  out.visible = visible;
  return out;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function catmullRom3(
  p0: { x: number; y: number; z: number },
  p1: { x: number; y: number; z: number },
  p2: { x: number; y: number; z: number },
  p3: { x: number; y: number; z: number },
  t: number
): { x: number; y: number; z: number } {
  const t2 = t * t;
  const t3 = t2 * t;
  const cr = (a: number, b: number, c: number, d: number) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return {
    x: cr(p0.x, p1.x, p2.x, p3.x),
    y: cr(p0.y, p1.y, p2.y, p3.y),
    z: cr(p0.z, p1.z, p2.z, p3.z),
  };
}

type RandomShotArchetype =
  | 'dive_push'
  | 'pull_reveal'
  | 'orbit_left'
  | 'orbit_right'
  | 'crane_up'
  | 'crane_down'
  | 'diagonal_whip'
  | 'dutch_drift';

const ALL_ARCHETYPES: RandomShotArchetype[] = [
  'dive_push',
  'pull_reveal',
  'orbit_left',
  'orbit_right',
  'crane_up',
  'crane_down',
  'diagonal_whip',
  'dutch_drift',
];

function createShuffledDeck(rand: () => number, lastUsed?: RandomShotArchetype): RandomShotArchetype[] {
  const deck = [...ALL_ARCHETYPES];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  if (lastUsed && deck[0] === lastUsed && deck.length > 1) {
    [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
  }
  return deck;
}

export function buildShotPlan(
  lines: LyricLine[],
  seed: number,
  travelScale: number,
  tiltScale: number,
  mode: CameraMode = 'line_guided'
): ShotPlan {
  const rand = mulberry32(seed * 7919 + lines.length * 131 + (mode.length * 97) + 29);
  const waypoints: ShotWaypoint[] = [];
  const controlPts: Array<{ x: number; y: number; z: number }> = [];
  const waypointS: number[] = [];

  let curX = 0;
  let curY = 0;
  let curZ = 0;
  let flowAngle = (rand() - 0.5) * 0.52;
  let turnSign = rand() > 0.5 ? 1 : -1;
  const hasExplicitEchoInSong = lines.some((l) => Boolean(l.echoText));
  const trScale = Math.max(0.25, travelScale);

  // Anti-repeat shuffled archetype deck for genuinely diverse random_drift shots
  let deck = createShuffledDeck(rand);
  let lastArchetype: RandomShotArchetype | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineHold = line.endTime - line.startTime;
    const autoEcho =
      Boolean(line.echoText) ||
      (!hasExplicitEchoInSong && lineHold >= 2.85 && line.text.trim().length >= 5 && i % 3 === 1);

    if (mode === 'spatial_warp') {
      // HYPER-FLEXIBLE 3D Z-AXIS SPACE SHUTTLE / TUNNEL WARP!
      // Advances boldly through Z-planes with expressive slingshot pullbacks, orbital dives & spirals!
      let rot = -0.6 * tiltScale;
      let zoom = 1.0;
      let pitch = (rand() - 0.5) * 12;
      let yaw = (rand() - 0.5) * 20;
      let shotFreq = 1.15;
      let shotZeta = 0.86;
      let zArcBoost = 110;

      if (i > 0) {
        const maneuver = rand();
        if (maneuver < 0.52) {
          // Deep Forward Tunnel Dive: surge forward straight through the outgoing lyric into deep space!
          const stepZ = -(360 + rand() * 250) * trScale;
          const lateralAng = rand() * Math.PI * 2;
          const lateralR = (110 + rand() * 170) * trScale;
          curX += Math.cos(lateralAng) * lateralR;
          curY += Math.sin(lateralAng) * lateralR * 0.72;
          curZ += stepZ;
          yaw = Math.cos(lateralAng) * (12 + rand() * 10);
          pitch = -Math.sin(lateralAng) * (7 + rand() * 6);
          rot = ((rand() - 0.5) * 6.4) * tiltScale;
          zoom = 0.96 + rand() * 0.1;
          shotFreq = 1.05 + rand() * 0.35;
          shotZeta = 0.84;
          zArcBoost = 165;
        } else if (maneuver < 0.78) {
          // Orbital Z-Slingshot Pullback: pull dramatically backward along Z while sweeping sideways!
          const pullZ = (260 + rand() * 210) * trScale;
          const side = rand() > 0.5 ? 1 : -1;
          curX += side * (240 + rand() * 220) * trScale;
          curY += (rand() - 0.5) * 240 * trScale;
          curZ += pullZ;
          yaw = -side * (15 + rand() * 9);
          pitch = (rand() - 0.5) * 14;
          rot = side * (3.2 + rand() * 3.0) * tiltScale;
          zoom = 0.92 + rand() * 0.08;
          shotFreq = 0.94 + rand() * 0.24;
          shotZeta = 0.88;
          zArcBoost = -140;
        } else {
          // Hyper-Spiral Corkscrew Dive: big forward Z leap + dramatic roll + crisp landing!
          const stepZ = -(440 + rand() * 240) * trScale;
          const spinSign = rand() > 0.5 ? 1 : -1;
          curX += spinSign * (180 + rand() * 190) * trScale;
          curY += (rand() > 0.5 ? 1 : -1) * (140 + rand() * 150) * trScale;
          curZ += stepZ;
          yaw = spinSign * (16 + rand() * 8);
          pitch = (rand() - 0.5) * 15;
          rot = spinSign * (4.2 + rand() * 3.4) * tiltScale;
          zoom = 1.0 + rand() * 0.09;
          shotFreq = 1.24 + rand() * 0.25;
          shotZeta = 0.82;
          zArcBoost = 210;
        }
      }

      waypoints.push({
        x: curX,
        y: curY,
        z: curZ,
        rot,
        zoom,
        pitch,
        yaw,
        shotFreq,
        shotZeta,
        zArcBoost,
        echoAngle: (rand() > 0.3 ? 1 : -1) * (3.0 + rand() * 3.2),
        echoDir: rand() > 0.5 ? 1 : -1,
        autoEcho,
      });
    } else if (mode === 'random_drift') {
      // TRUE 8-ARCHETYPE ANTI-REPEAT CINEMATIC RANDOM DIRECTOR!
      // Zero homogeneity: every single cut picks a genuinely different movement language, speed, direction & lens!
      let rot = 0;
      let zoom = 1.0;
      let pitch = 0;
      let yaw = 0;
      let shotFreq = 1.15;
      let shotZeta = 0.88;
      let zArcBoost = 60;

      if (i > 0) {
        if (deck.length === 0) deck = createShuffledDeck(rand, lastArchetype);
        const arch = deck.shift()!;
        lastArchetype = arch;

        switch (arch) {
          case 'dive_push':
            curX += (rand() - 0.5) * 170 * trScale;
            curY += (50 + rand() * 110) * trScale;
            curZ -= (220 + rand() * 150) * trScale;
            pitch = 8 + rand() * 6;
            yaw = (rand() - 0.5) * 12;
            rot = ((rand() - 0.5) * 3.2) * tiltScale;
            zoom = 1.05 + rand() * 0.08;
            shotFreq = 1.28 + rand() * 0.22;
            shotZeta = 0.84;
            zArcBoost = 120;
            break;
          case 'pull_reveal':
            curX += (rand() - 0.5) * 260 * trScale;
            curY -= (40 + rand() * 100) * trScale;
            curZ += (200 + rand() * 160) * trScale;
            pitch = -(6 + rand() * 5);
            yaw = (rand() - 0.5) * 18;
            rot = ((rand() - 0.5) * 2.8) * tiltScale;
            zoom = 0.89 + rand() * 0.06;
            shotFreq = 0.88 + rand() * 0.2;
            shotZeta = 0.94;
            zArcBoost = -95;
            break;
          case 'orbit_left':
            curX -= (340 + rand() * 210) * trScale;
            curY += (rand() - 0.5) * 160 * trScale;
            curZ += (rand() - 0.5) * 160 * trScale;
            yaw = 14 + rand() * 8;
            pitch = (rand() - 0.5) * 7;
            rot = -(3.4 + rand() * 2.4) * tiltScale;
            zoom = 0.96 + rand() * 0.07;
            shotFreq = 1.08 + rand() * 0.22;
            shotZeta = 0.88;
            zArcBoost = 75;
            break;
          case 'orbit_right':
            curX += (340 + rand() * 210) * trScale;
            curY += (rand() - 0.5) * 160 * trScale;
            curZ += (rand() - 0.5) * 160 * trScale;
            yaw = -(14 + rand() * 8);
            pitch = (rand() - 0.5) * 7;
            rot = (3.4 + rand() * 2.4) * tiltScale;
            zoom = 0.96 + rand() * 0.07;
            shotFreq = 1.08 + rand() * 0.22;
            shotZeta = 0.88;
            zArcBoost = 75;
            break;
          case 'crane_up':
            curX += (rand() - 0.5) * 190 * trScale;
            curY -= (260 + rand() * 170) * trScale;
            curZ += (rand() - 0.5) * 140 * trScale;
            pitch = -(10 + rand() * 5);
            yaw = (rand() - 0.5) * 11;
            rot = ((rand() - 0.5) * 2.6) * tiltScale;
            zoom = 0.94 + rand() * 0.08;
            shotFreq = 0.96 + rand() * 0.2;
            shotZeta = 0.92;
            zArcBoost = 65;
            break;
          case 'crane_down':
            curX += (rand() - 0.5) * 190 * trScale;
            curY += (260 + rand() * 170) * trScale;
            curZ -= (40 + rand() * 120) * trScale;
            pitch = 10 + rand() * 5;
            yaw = (rand() - 0.5) * 11;
            rot = ((rand() - 0.5) * 2.6) * tiltScale;
            zoom = 1.01 + rand() * 0.08;
            shotFreq = 1.15 + rand() * 0.22;
            shotZeta = 0.86;
            zArcBoost = 80;
            break;
          case 'diagonal_whip': {
            const sx = rand() > 0.5 ? 1 : -1;
            const sy = rand() > 0.5 ? 1 : -1;
            curX += sx * (320 + rand() * 180) * trScale;
            curY += sy * (210 + rand() * 140) * trScale;
            curZ += (rand() > 0.5 ? -1 : 1) * (140 + rand() * 120) * trScale;
            yaw = sx * (13 + rand() * 7);
            pitch = -sy * (8 + rand() * 5);
            rot = sx * sy * (4.0 + rand() * 2.6) * tiltScale;
            zoom = 0.95 + rand() * 0.1;
            shotFreq = 1.38 + rand() * 0.18;
            shotZeta = 0.82;
            zArcBoost = 110;
            break;
          }
          case 'dutch_drift': {
            const sign = rand() > 0.5 ? 1 : -1;
            curX += (rand() - 0.5) * 140 * trScale;
            curY += (rand() - 0.5) * 120 * trScale;
            curZ -= (110 + rand() * 130) * trScale;
            yaw = sign * (11 + rand() * 7);
            pitch = (rand() - 0.5) * 8;
            rot = sign * (5.2 + rand() * 2.6) * tiltScale;
            zoom = 1.04 + rand() * 0.08;
            shotFreq = 0.82 + rand() * 0.16;
            shotZeta = 0.93;
            zArcBoost = 45;
            break;
          }
        }
      }

      waypoints.push({
        x: curX,
        y: curY,
        z: curZ,
        rot,
        zoom,
        pitch,
        yaw,
        shotFreq,
        shotZeta,
        zArcBoost,
        echoAngle: (rand() > 0.35 ? 1 : -1) * (2.5 + rand() * 3.8),
        echoDir: rand() > 0.5 ? 1 : -1,
        autoEcho,
      });
    } else {
      // 'line_guided' (and fallback): smooth progressive forward S-curve (zero hairpin cusps!)
      if (i > 0) {
        const delta = (0.34 + rand() * 0.44) * turnSign;
        flowAngle = Math.max(-0.88, Math.min(0.88, flowAngle + delta));
        if (Math.abs(flowAngle) > 0.58 || rand() < 0.68) {
          turnSign *= -1;
        }
        const dist = (290 + rand() * 145) * trScale;
        curX += Math.cos(flowAngle) * dist;
        curY += Math.sin(flowAngle) * dist;
        curZ = Math.sin(i * 1.35 + seed * 0.2) * 90 + (rand() - 0.5) * 55;
      }

      waypoints.push({
        x: curX,
        y: curY,
        z: curZ,
        rot: i === 0 ? -0.6 * tiltScale : ((rand() - 0.5) * 3.6) * tiltScale,
        zoom: 0.985 + rand() * 0.04,
        pitch: (rand() - 0.5) * 9.5,
        yaw: (rand() - 0.5) * 16.5,
        shotFreq: 1.18,
        shotZeta: 0.9,
        zArcBoost: 75,
        echoAngle: (rand() > 0.25 ? 1 : -1) * (2.6 + rand() * 2.4),
        echoDir: rand() > 0.2 ? 1 : -1,
        autoEcho,
      });
    }
  }

  // Build smooth 3D Catmull-Rom guiding spine (used by line_guided & 3D silk ribbons)
  const w0 = waypoints[0] ?? { x: 0, y: 0, z: 0 };
  controlPts.push({ x: w0.x - 940, y: w0.y - 240, z: w0.z + 180 });
  controlPts.push({ x: w0.x - 450, y: w0.y + 90, z: w0.z - 60 });

  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    waypointS.push(controlPts.length);
    controlPts.push({ x: wp.x, y: wp.y + 16, z: wp.z });

    if (i < waypoints.length - 1) {
      const next = waypoints[i + 1];
      const dx = next.x - wp.x;
      const dy = next.y - wp.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const side = i % 2 === 0 ? 1 : -1;
      const arch = Math.min(len * 0.3, 68 + rand() * 58) * side;
      controlPts.push({
        x: (wp.x + next.x) * 0.5 + nx * arch,
        y: (wp.y + next.y) * 0.5 + ny * arch + 12,
        z: (wp.z + next.z) * 0.5 + side * (75 + rand() * 45),
      });
    }
  }

  const wLast = waypoints[waypoints.length - 1] ?? { x: 0, y: 0, z: 0 };
  controlPts.push({ x: wLast.x + 480, y: wLast.y + 95, z: wLast.z + 110 });
  controlPts.push({ x: wLast.x + 980, y: wLast.y - 120, z: wLast.z - 90 });

  const samplesPerSeg = 24;
  const rawPts: Array<{ x: number; y: number; z: number; s: number }> = [];
  const segCount = Math.max(1, controlPts.length - 1);

  for (let seg = 0; seg < segCount; seg++) {
    const p0 = controlPts[Math.max(0, seg - 1)];
    const p1 = controlPts[seg];
    const p2 = controlPts[Math.min(controlPts.length - 1, seg + 1)];
    const p3 = controlPts[Math.min(controlPts.length - 1, seg + 2)];

    const steps = seg === segCount - 1 ? samplesPerSeg : samplesPerSeg - 1;
    for (let k = 0; k <= steps; k++) {
      const u = k / samplesPerSeg;
      const pt = catmullRom3(p0, p1, p2, p3, u);
      rawPts.push({ x: pt.x, y: pt.y, z: pt.z, s: seg + u });
    }
  }

  const spine: SampledPathPoint[] = rawPts.map((pt, idx) => {
    const prev = rawPts[Math.max(0, idx - 1)];
    const next = rawPts[Math.min(rawPts.length - 1, idx + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const tx = dx / len;
    const ty = dy / len;
    return {
      x: pt.x,
      y: pt.y,
      z: pt.z,
      tx,
      ty,
      nx: -ty,
      ny: tx,
      s: pt.s,
    };
  });

  return {
    mode,
    waypoints,
    spine,
    waypointS,
    totalS: segCount,
  };
}

export function sampleSpineAtS(plan: ShotPlan, s: number): SampledPathPoint {
  const { spine, totalS } = plan;
  if (spine.length === 0) {
    return { x: 0, y: 0, z: 0, tx: 1, ty: 0, nx: 0, ny: 1, s: 0 };
  }
  const clamped = Math.max(0, Math.min(totalS, s));
  const fIdx = (clamped / Math.max(1e-6, totalS)) * (spine.length - 1);
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(spine.length - 1, i0 + 1);
  const frac = fIdx - i0;
  const a = spine[i0];
  const b = spine[i1];
  const tx = a.tx + (b.tx - a.tx) * frac;
  const ty = a.ty + (b.ty - a.ty) * frac;
  const tLen = Math.hypot(tx, ty) || 1;
  return {
    x: a.x + (b.x - a.x) * frac,
    y: a.y + (b.y - a.y) * frac,
    z: a.z + (b.z - a.z) * frac,
    tx: tx / tLen,
    ty: ty / tLen,
    nx: -ty / tLen,
    ny: tx / tLen,
    s: clamped,
  };
}

export interface ClimaxCameraInput {
  beatPhase: number;
  downbeats?: readonly number[];
  playbackTime?: number;
  climaxWeight: number;
  climaxOnset: number;
  buildup?: number;
  reducedMotion: boolean;
  cardDimFactor: number;
}

function musicalSway(beatPhase: number, bars: readonly number[] | undefined, time: number) {
  const beat = Math.sin(beatPhase * Math.PI * 2);
  if (!bars || bars.length < 2) return beat;
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (bars[mid] <= time) lo = mid + 1;
    else hi = mid;
  }
  if (!lo || lo === bars.length) return beat;
  const span = bars[lo] - bars[lo - 1];
  return span > 0 ? 0.35 * beat + 0.65 * Math.sin(2 * Math.PI * (time - bars[lo - 1]) / span) : beat;
}

// Leave rolls below the knee unchanged and blend the soft ceiling in with the section.
function climaxRoll(roll: number, weight: number) {
  const magnitude = Math.abs(roll);
  if (!weight || magnitude <= 6) return roll;
  const limited = 6 + 1.5 * Math.tanh((magnitude - 6) / 1.5);
  const t = Math.min(1, weight / 0.15);
  return roll + (Math.sign(roll) * limited - roll) * t * t * (3 - 2 * t);
}

/**
 * True 3D Cinematic Steadicam Physics Rig:
 * Supports 4 distinct camera languages:
 *  - spatial_warp: deep Z-corridor shuttle with dramatic Z push-through & orbital slingshots
 *  - random_drift: 8-archetype anti-repeat director with varied spring tempos & 360° angles
 *  - line_guided: C2 ribbon-guided curve gliding
 *  - static: gentle 3D breathing & mouse-look parallax
 */
export class CinematicCameraRig {
  private x = 0;
  private y = 0;
  private z = 0;
  private vx = 0;
  private vy = 0;
  private vz = 0;

  private rot = 0;
  private vRot = 0;

  private zoom = 1;
  private vZoom = 0;

  private pitch = 0;
  private vPitch = 0;

  private yaw = 0;
  private vYaw = 0;

  private ribbonHeadS = 1.6;
  private vHeadS = 0;
  private ribbonCamS = 1.0;
  private vCamS = 0;

  private initialized = false;
  private lastAudioTime = 0;

  reset(plan: ShotPlan): void {
    const w0 = plan.waypoints[0] ?? { x: 0, y: 0, z: 0, rot: 0, zoom: 1, pitch: 0, yaw: 0 };
    const s0 = plan.waypointS[0] ?? 3;
    this.x = w0.x;
    this.y = w0.y;
    this.z = w0.z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.rot = w0.rot;
    this.vRot = 0;
    this.zoom = w0.zoom;
    this.vZoom = 0;
    this.pitch = w0.pitch * 0.45;
    this.vPitch = 0;
    this.yaw = w0.yaw * 0.45;
    this.vYaw = 0;
    this.ribbonCamS = Math.max(0.4, s0 - 0.5);
    this.ribbonHeadS = Math.min(plan.totalS, s0 + 1.4);
    this.vHeadS = 0;
    this.vCamS = 0;
    this.initialized = true;
  }

  step(
    dt: number,
    plan: ShotPlan,
    lines: LyricLine[],
    adjustedTime: number,
    realTimeSec: number,
    settings: TweakSettings,
    islandStage: IslandStage,
    audioEnergy: number,
    beatPulse: number,
    mouseNormX: number,
    mouseNormY: number,
    climax?: ClimaxCameraInput,
  ): CameraPose {
    const safeDt = Math.min(0.04, Math.max(0.001, dt));
    const depth = Math.max(0, settings.spatialDepth);
    const enabled = climax && !climax.reducedMotion && settings.climaxCameraMotion &&
      settings.climaxMode !== 'off' && settings.cameraMode !== 'static';
    const dim = enabled ? Math.max(0, Math.min(1, climax.cardDimFactor)) : 0;
    const weight = dim * (climax?.climaxWeight ?? 0);
    const onset = dim * (climax?.climaxOnset ?? 0);
    const sway = weight && climax ? musicalSway(climax.beatPhase, climax.downbeats, climax.playbackTime ?? adjustedTime) : 0;
    const swayRoll = sway * weight * Math.min(2.5, 2.2 * settings.cameraTilt);
    const swayYaw = sway * weight * 3.6;
    const swayPitch = sway * weight * 1.4;
    const inward = dim * (climax?.buildup ?? 0);
    const pullbackZ = (130 * weight - 44 * inward) * depth * (settings.cameraMode === 'spatial_warp' ? 0.5 : 1);
    const zoomDip = weight * 0.13 + onset * 0.04 - inward * 0.055;

    const springStep = (val: number, vel: number, target: number, freq: number, zeta: number) => {
      const f = freq * Math.PI * 2;
      const acc = f * f * (target - val) - 2 * zeta * f * vel;
      const nextVel = vel + acc * safeDt;
      const nextVal = val + nextVel * safeDt;
      return [nextVal, nextVel] as const;
    };

    if (settings.cameraMode === 'static' || lines.length === 0 || plan.waypoints.length === 0) {
      const staticYaw = (mouseNormX * 7.5 + Math.sin(realTimeSec * 0.42) * 2.8) * depth;
      const staticPitch = (-mouseNormY * 5.2 + Math.cos(realTimeSec * 0.35) * 2.0) * depth;
      const staticZ = (Math.sin(realTimeSec * 0.32) * 26 - beatPulse * 18) * depth;
      [this.x, this.vx] = springStep(this.x, this.vx, 0, 1.1, 0.94);
      [this.y, this.vy] = springStep(this.y, this.vy, 0, 1.1, 0.94);
      [this.z, this.vz] = springStep(this.z, this.vz, (islandStage === 'hidden' ? staticZ : 0) + pullbackZ, 1.0, 0.92);
      [this.rot, this.vRot] = springStep(this.rot, this.vRot, swayRoll, 1.1, 0.94);
      [this.zoom, this.vZoom] = springStep(this.zoom, this.vZoom, 1 - zoomDip, 1.1, 0.94);
      [this.pitch, this.vPitch] = springStep(
        this.pitch,
        this.vPitch,
        (islandStage === 'hidden' ? staticPitch : staticPitch * 0.35) + swayPitch,
        1.05,
        0.9
      );
      [this.yaw, this.vYaw] = springStep(
        this.yaw,
        this.vYaw,
        (islandStage === 'hidden' ? staticYaw : staticYaw * 0.35) + swayYaw,
        1.05,
        0.9
      );

      return {
        x: this.x,
        y: this.y,
        z: this.z,
        rot: climaxRoll(this.rot, weight),
        zoom: this.zoom,
        pitch: this.pitch,
        yaw: this.yaw,
        velX: this.vx,
        velY: this.vy,
        velZ: this.vz,
        velYaw: this.vYaw,
        velPitch: this.vPitch,
        ribbonHeadS: this.ribbonHeadS,
        ribbonCamS: this.ribbonCamS,
        warpIntensity: 0,
      };
    }

    if (!this.initialized) {
      this.reset(plan);
    }

    const isScrub = Math.abs(adjustedTime - this.lastAudioTime) > 1.3;
    this.lastAudioTime = adjustedTime;

    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (adjustedTime >= lines[i].startTime - 0.14) {
        idx = i;
      } else {
        break;
      }
    }

    let leadIdx = idx;
    if (idx + 1 < lines.length && adjustedTime >= lines[idx + 1].startTime - 0.65) {
      leadIdx = idx + 1;
    }

    const wp = plan.waypoints[idx];
    const targetCamS = plan.waypointS[idx] ?? 3;
    const nextWpS = plan.waypointS[Math.min(plan.waypointS.length - 1, leadIdx)] ?? targetCamS;

    const curLine = lines[idx];
    const lineDur = Math.max(0.65, curLine.endTime - curLine.startTime);
    const inLineFrac = Math.max(0, Math.min(1, (adjustedTime - curLine.startTime) / lineDur));

    let targetHeadS = targetCamS + 1.35 + inLineFrac * 0.95;
    if (leadIdx > idx) {
      const preT = Math.max(0, Math.min(1, (adjustedTime - (lines[leadIdx].startTime - 0.65)) / 0.65));
      targetHeadS = Math.max(targetHeadS, targetCamS + (nextWpS - targetCamS) * (0.55 + preT * 0.85) + 0.9);
    }
    targetHeadS = Math.min(plan.totalS, targetHeadS);

    const effectiveZ = wp.z * Math.max(0.2, depth);

    if (isScrub) {
      this.x = wp.x;
      this.y = wp.y;
      this.z = effectiveZ;
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;
      this.rot = wp.rot;
      this.vRot = 0;
      this.zoom = wp.zoom;
      this.vZoom = 0;
      this.pitch = wp.pitch * 0.55 * depth;
      this.vPitch = 0;
      this.yaw = wp.yaw * 0.55 * depth;
      this.vYaw = 0;
      this.ribbonCamS = targetCamS;
      this.ribbonHeadS = targetHeadS;
      this.vHeadS = 0;
      this.vCamS = 0;
    }

    [this.ribbonHeadS, this.vHeadS] = springStep(this.ribbonHeadS, this.vHeadS, targetHeadS, 1.65, 0.95);
    [this.ribbonCamS, this.vCamS] = springStep(this.ribbonCamS, this.vCamS, targetCamS, 1.24, 0.92);

    const isWarp = settings.cameraMode === 'spatial_warp';
    const isRandom = settings.cameraMode === 'random_drift';

    let targetX = wp.x;
    let targetY = wp.y;
    let targetZ = effectiveZ;

    if (settings.cameraMode === 'line_guided') {
      const spinePt = sampleSpineAtS(plan, this.ribbonCamS);
      const distToNode = Math.min(1, Math.abs(targetCamS - this.ribbonCamS) * 1.15);
      const curvePull = distToNode * 0.65;
      targetX = wp.x * (1 - curvePull) + spinePt.x * curvePull;
      targetY = wp.y * (1 - curvePull) + (spinePt.y - 16) * curvePull;
      targetZ = (wp.z * (1 - curvePull) + spinePt.z * curvePull) * Math.max(0.2, depth);
    }

    // Continuous living micro-drift while holding on a sentence
    const driftScale = settings.cameraTravel * (islandStage === 'hidden' ? 1 : 0.14);
    if (isWarp) {
      // Gently keeps gliding forward along Z even while reading a lyric line!
      const continuousForwardZ = -inLineFrac * 78 * depth * driftScale;
      targetX += Math.sin(realTimeSec * 0.6 + idx) * 20 * driftScale + mouseNormX * 34 * depth;
      targetY += Math.cos(realTimeSec * 0.48 + idx * 0.7) * 14 * driftScale + mouseNormY * 24 * depth;
      targetZ += continuousForwardZ;
    } else {
      targetX += Math.sin(realTimeSec * 0.52) * 13 * driftScale + mouseNormX * 26 * depth;
      targetY += Math.cos(realTimeSec * 0.42 + 0.8) * 9 * driftScale + mouseNormY * 18 * depth;
    }

    const moveFreq = isRandom || isWarp ? wp.shotFreq : 1.18;
    const moveZeta = isRandom || isWarp ? wp.shotZeta : 0.9;

    [this.x, this.vx] = springStep(this.x, this.vx, targetX, moveFreq, moveZeta);
    [this.y, this.vy] = springStep(this.y, this.vy, targetY, moveFreq, moveZeta);

    const xySpeed = Math.hypot(this.vx, this.vy);
    const beatPushZ = -(beatPulse * (isWarp ? 38 : 24) + audioEnergy * (isWarp ? 22 : 12)) * depth;
    const orbitBreathZ = Math.sin(realTimeSec * 0.44 + idx * 0.9) * (isWarp ? 34 : 20) * depth;
    const transitionArcZ = isWarp
      ? 0
      : Math.min(130, xySpeed * 0.22) * depth * (wp.zArcBoost >= 0 ? 1 : -0.75);

    const finalTargetZ =
      islandStage === 'hidden' ? targetZ + transitionArcZ + beatPushZ + orbitBreathZ : 0;

    // Warp mode gets a lively, flexible Z spring so dives & pullbacks feel effortless and physical!
    const zFreq = isWarp ? moveFreq * 1.06 : isRandom ? moveFreq * 0.98 : 1.12;
    const zZeta = isWarp ? 0.82 : 0.88;
    [this.z, this.vz] = springStep(this.z, this.vz, finalTargetZ + pullbackZ, zFreq, zZeta);

    const totalSpeed = Math.hypot(xySpeed, this.vz);
    const warpIntensity = Math.min(1, Math.abs(this.vz) / 680 + (isWarp ? 0.14 : 0));

    // Banking roll coupled to horizontal & Z glide
    const dynamicBank =
      Math.max(-4.8, Math.min(4.8, (this.vy / (totalSpeed + 240)) * (isWarp ? 5.2 : 3.8))) *
      settings.cameraTilt;
    const targetRot = islandStage === 'hidden' ? wp.rot + dynamicBank : 0;
    [this.rot, this.vRot] = springStep(this.rot, this.vRot, targetRot + swayRoll, 1.02, 0.9);

    // Wide-angle 3D spatial orbit (stronger in spatial_warp & random_drift!)
    const yawLimit = isWarp ? 19 : isRandom ? 17 : 12.5;
    const pitchLimit = isWarp ? 12 : isRandom ? 11 : 7.5;
    const velYaw = Math.max(-yawLimit, Math.min(yawLimit, (this.vx / (totalSpeed + 210)) * (yawLimit + 2)));
    const velPitch = Math.max(-pitchLimit, Math.min(pitchLimit, (-this.vy / (totalSpeed + 220)) * (pitchLimit + 1.5)));
    const wpAngleWeight = isWarp || isRandom ? 0.82 : 0.6;

    const targetYaw =
      islandStage === 'hidden'
        ? (wp.yaw * wpAngleWeight + velYaw + mouseNormX * 8.5 + Math.sin(realTimeSec * 0.46) * 2.8) * depth
        : mouseNormX * 4.5 * depth;
    const targetPitch =
      islandStage === 'hidden'
        ? (wp.pitch * wpAngleWeight + velPitch - mouseNormY * 5.8 + Math.cos(realTimeSec * 0.37) * 2.2) * depth
        : -mouseNormY * 3.2 * depth;

    [this.yaw, this.vYaw] = springStep(this.yaw, this.vYaw, targetYaw + swayYaw, 1.08, 0.87);
    [this.pitch, this.vPitch] = springStep(this.pitch, this.vPitch, targetPitch + swayPitch, 1.08, 0.87);

    const panZoomDip = Math.min(0.085, xySpeed * 0.00012) * (0.7 + 0.35 * depth);
    const beatZoomLift = beatPulse * 0.024 + audioEnergy * 0.012;
    const targetZoom =
      islandStage === 'hidden'
        ? wp.zoom - panZoomDip + beatZoomLift + Math.sin(realTimeSec * 0.36) * 0.012
        : 1.0;
    [this.zoom, this.vZoom] = springStep(this.zoom, this.vZoom, targetZoom - zoomDip, 1.06, 0.92);

    return {
      x: this.x,
      y: this.y,
      z: this.z,
      rot: climaxRoll(this.rot, weight),
      zoom: this.zoom,
      pitch: this.pitch,
      yaw: this.yaw,
      velX: this.vx,
      velY: this.vy,
      velZ: this.vz,
      velYaw: this.vYaw,
      velPitch: this.vPitch,
      ribbonHeadS: this.ribbonHeadS,
      ribbonCamS: this.ribbonCamS,
      warpIntensity,
    };
  }
}
