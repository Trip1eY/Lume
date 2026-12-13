// All fronts follow playback seconds, independent of the frame rate and ribbon speed.
export function matrixFront(buildup: number, buildupPower: number, age: number, power: number) {
  if (power > 0 && age < 1.85) {
    const u = Math.max(0, age / 1.85);
    return { radius: 1220 * u * (1.48 - 0.48 * u), gain: power * (1 - u ** 3) };
  }
  return { radius: 960 * (1 - buildup), gain: buildup * buildupPower };
}

// Bounded support keeps the pulse local to a few rows of the mesh.
export function crestAt(distance: number, radius: number, halfWidth: number) {
  const u = (distance - radius) / halfWidth;
  return Math.max(0, 1 - u * u) ** 2;
}

// Banked shots can expose only one end of a distant strip. Fit each flank
// after projection, keeping the middle fixed to the original wave.
export function extendProjectedStrip(points: { x: number }[], width: number, count = points.length) {
  if (count < 2) return;
  const margin = Math.max(64, width * 0.075);
  const left = Math.max(0, points[0].x + margin);
  const right = Math.max(0, width + margin - points[count - 1].x);
  if (!left && !right) return;
  for (let i = 0; i < count; i++) {
    const u = 2 * i / (count - 1) - 1;
    points[i].x += u * u * (u < 0 ? -left : right);
  }
}

export function ringOpening(age: number, ring: number) {
  const t = (age - ring * 0.075) / 1.2;
  if (!(t > 0 && t < 1)) return 0;
  const wave = Math.sin(Math.PI * t);
  return wave * wave;
}

// Only the glass delays its entrance. Use media seconds, so changing speed,
// pausing, seeking or changing scenes never leaves a timer behind.
const glassDelay = 0.5;
export function gratingEntrance(remaining: number, buildup: number, power: number,
  releaseAge: number, releasePower: number, previousAge: number) {
  const natural = releasePower > 0 && Number.isFinite(releaseAge);
  const age = natural ? releaseAge - glassDelay : Infinity;
  const until = natural ? -age : remaining + glassDelay;
  const p = Math.max(0, Math.min(1, 1 - until / 3));
  const lead = natural ? 1 : buildup;
  const progress = Math.min(lead, p * p * (3 - 2 * p));
  const gather = natural ? releasePower * progress * Math.exp(-13 * Math.max(0, age)) : progress * power;
  const travel = age >= 0 ? Math.min(1, age / 1.65) : 1;
  const opening = 1 - (1 - travel) ** 2;
  return {
    age, gather, travel, opening,
    entry: previousAge < 0 && age >= 0 && age < 0.25,
    burst: releasePower * (1 - travel ** 3),
    front: travel < 1 ? 0.68 * opening : -0.49 * (1 - progress),
  };
}

// The empty scene only moves the existing light and mist away from the words.
export function quietAperture(gather: number, age: number, power: number, weight: number, tail: number) {
  const progress = Math.min(1, Math.max(0, age / 2.4));
  const opening = progress * (2 - progress);
  const release = power * (1 - progress ** 3);
  return {
    offset: 0.38 - 0.24 * gather + 0.16 * release * opening + 0.09 * weight,
    light: Math.max(gather * 0.36, release * opening, weight * 0.48, tail * 0.68),
    hush: Math.max(gather, release * (1 - opening), weight * 0.42, tail * 0.57),
  };
}
