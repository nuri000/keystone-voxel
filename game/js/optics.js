// Optical light-bending: sun pillars cast beams, mirrors reflect, prisms split gold into cyan,
// amber and violet, lenses amplify, resonators materialise hard-light bridges, and the Sky
// Beacon's three receptors register a matching colour. Pure code (no DOM), so main.ts verifies
// the same propagation the browser renders.

import { WORLD, AIR, WATER, MIRROR, PRISM, LENS, RESONATOR, SPECTRUM, SPECTRUM_ORDER } from './config.js';
import { packKey } from './world.js';

// A mirror's 45-degree plane normal. Twelve orientations cover both diagonals of all three planes.
export const MIRROR_NORMALS = [
  [0, -1, 1], [0, 1, 1], [1, 0, -1], [-1, 0, -1],
  [1, -1, 0], [-1, -1, 0], [1, 1, 0], [-1, 1, 0],
  [0, -1, -1], [0, 1, -1], [1, 0, 1], [-1, 0, 1],
];

const MAX_BEAMS = 96;
const MAX_BOUNCES = 14;
const MAX_SEGMENTS = 420;

function snapAxis(v) {
  const ax = Math.abs(v[0]), ay = Math.abs(v[1]), az = Math.abs(v[2]);
  if (ax >= ay && ax >= az) return [Math.sign(v[0]), 0, 0];
  if (ay >= az) return [0, Math.sign(v[1]), 0];
  return [0, 0, Math.sign(v[2])];
}

/** Reflect an axis-aligned direction off a diagonal mirror plane. */
export function reflect(d, rotation) {
  const n = MIRROR_NORMALS[((rotation % 12) + 12) % 12];
  const dot = (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
  return snapAxis([d[0] - 2 * dot * n[0], d[1] - 2 * dot * n[1], d[2] - 2 * dot * n[2]]);
}

// A prism lets one colour continue straight and throws the other two at right angles: always three
// distinct directions. Its rotation cycles which colour is the straight-through one, which is the
// key to aiming a chosen colour at a Beacon receptor.
export function prismOutputs(d, rotation = 0) {
  const ax = Math.abs(d[0]), ay = Math.abs(d[1]), az = Math.abs(d[2]);
  let dirs;
  if (az >= ax && az >= ay) dirs = [d.slice(), [1, 0, 0], [0, -1, 0]];
  else if (ax >= ay) dirs = [d.slice(), [0, 0, -1], [0, -1, 0]];
  else dirs = [d.slice(), [1, 0, 0], [0, 0, -1]];
  const colors = ['cyan', 'amber', 'violet'];
  const r = ((rotation % 3) + 3) % 3;
  return dirs.map((dir, i) => ({ dir, color: colors[(i + r) % 3] }));
}

export function resonatorFacing(rotation) {
  return [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0]][((rotation % 4) + 4) % 4];
}

/**
 * Trace the whole optical network from the world's sun pillars and optical blocks.
 * Returns beams for the volumetric renderer, bridge cells for collision/rendering, and the
 * three receptor states for the HUD and win condition.
 */
export function traceOptics(world, time = 0) {
  const beams = [];
  const bridges = [];
  const activations = [];
  const lit = { cyan: false, amber: false, violet: false };
  const litDetail = {};
  const hardlight = new Set();
  const seeds = [];
  const seen = new Set();
  let totalBounces = 0;
  let maxBounce = 0;

  const emit = (origin, direction, color, intensity, range) => {
    const queue = [{ p: origin.slice(), d: direction.slice(), color, intensity, range, bounces: 0 }];
    let guard = 0;
    while (queue.length > 0 && guard < MAX_BEAMS) {
      const ray = queue.shift();
      guard++;
      traceRay(world, ray, beams, queue, bridges, hardlight, activations, lit, litDetail, seeds, seen, world.receivers ?? []);
      totalBounces += ray.bounces;
      maxBounce = Math.max(maxBounce, ray.bounces);
    }
  };

  // Each Sun Pillar casts one intense vertical shaft from beyond the skyline.
  for (const pillar of world.sunPillars ?? []) {
    const skyA = [pillar.x, WORLD.y + 2, pillar.z];
    const skyB = [pillar.x, pillar.y, pillar.z];
    beams.push({ a: skyA, b: skyB, color: 'gold', intensity: 0.5, width: 0.125, bounces: 0, sky: true });
    seedBeam(seeds, skyA, skyB, 'gold', 0.72);
    emit([pillar.x, pillar.y, pillar.z], [0, -1, 0], 'gold', 1.0, 190);
  }

  // Ambient spectrum leaking from already-lit receptors, so the Beacon reads as alive.
  for (const r of world.receivers ?? []) {
    if (!lit[r.color]) continue;
  }

  // Build hard-light bridge cells from every activated resonator. Hard light is always the same
  // vivid cyan regardless of the beam colour that powers it, so a bridge reads instantly.
  for (const act of activations) {
    const color = 'cyan';
    const dir = resonatorFacing(act.rotation);
    const side = dir[0] !== 0 ? [0, 0, 1] : [1, 0, 0];
    const cells = [];
    for (let d = 1; d <= 9; d++) {
      for (let w = -1; w <= 1; w++) {
        const x = act.x + dir[0] * d + side[0] * w;
        const y = act.y;
        const z = act.z + dir[2] * d + side[2] * w;
        if (!world.inBounds(x, y, z)) continue;
        if (world.get(x, y, z) !== AIR) continue;
        const key = packKey(x, y, z);
        hardlight.add(key);
        cells.push([x, y, z]);
        seeds.push({ p: [x + 0.5, y + 0.45, z + 0.5], color, level: 0.5 });
      }
    }
    bridges.push({ resonator: act, cells, color, dir, intensity: act.intensity });
  }
  world.setHardlight(hardlight);

  return {
    beams: beams.slice(0, MAX_SEGMENTS),
    bridges,
    activations,
    lit,
    litDetail,
    seeds,
    stats: { beams: beams.length, bounces: totalBounces, maxBounce, activations: activations.length, bridges: bridges.length, hardlight: hardlight.size },
  };
}

function traceRay(world, ray, beams, queue, bridges, hardlight, activations, lit, litDetail, seeds, seen, receivers) {
  const step = 0.16;
  let p = ray.p.slice();
  const d = ray.d;
  let travelled = 0;
  let lastSegmentStart = p.slice();
  let lastVoxel = null;
  let lensBoost = 1;
  let intensity = ray.intensity;
  const maxLen = Math.min(ray.range, 200);

  while (travelled < maxLen) {
    const x = Math.floor(p[0]), y = Math.floor(p[1]), z = Math.floor(p[2]);
    if (!world.inBounds(x, y, z) || y < 0 || y >= WORLD.y) break;
    const id = world.get(x, y, z);

    if (id !== AIR) {
      const kind = id === MIRROR ? 'mirror' : id === PRISM ? 'prism' : id === LENS ? 'lens' : id === RESONATOR ? 'resonator' : 'solid';
      const hit = [x + 0.5, y + 0.5, z + 0.5];
      // End the travelling segment just before the block face for a clean look.
      const face = [p[0] - d[0] * step * 1.2, p[1] - d[1] * step * 1.2, p[2] - d[2] * step * 1.2];
      pushBeam(beams, lastSegmentStart, face, ray.color, intensity * lensBoost, ray.bounces);
      seedBeam(seeds, lastSegmentStart, face, ray.color, intensity * lensBoost);

      if (id === WATER) {
        intensity *= 0.82;
        lastSegmentStart = face;
        p = [p[0] + d[0] * 0.5, p[1] + d[1] * 0.5, p[2] + d[2] * 0.5];
        travelled += 0.5;
        continue;
      }
      if (kind === 'mirror') {
        const rotation = world.rotationAt(x, y, z);
        const nd = reflect(d, rotation);
        const key = `${x},${y},${z},${nd.join(',')},${ray.color},${ray.bounces}`;
        if (!seen.has(key) && ray.bounces < MAX_BOUNCES) {
          seen.add(key);
          seeds.push({ p: hit, color: ray.color, level: 0.7 });
          queue.push({ p: [hit[0] + nd[0] * 0.58, hit[1] + nd[1] * 0.58, hit[2] + nd[2] * 0.58], d: nd, color: ray.color, intensity: intensity * 0.98, range: maxLen - travelled, bounces: ray.bounces + 1 });
        }
        return;
      }
      if (kind === 'prism') {
        seeds.push({ p: hit, color: 'gold', level: 0.9 });
        if (ray.color === 'gold') {
          const outputs = prismOutputs(d, world.rotationAt(x, y, z));
          for (const { dir: nd, color } of outputs) {
            const key = `${x},${y},${z},${nd.join(',')},${color},${ray.bounces}`;
            if (seen.has(key)) continue;
            seen.add(key);
            queue.push({ p: [hit[0] + nd[0] * 0.58, hit[1] + nd[1] * 0.58, hit[2] + nd[2] * 0.58], d: nd, color, intensity: 1.0 * intensity, range: maxLen - travelled, bounces: ray.bounces + 1 });
          }
        } else {
          const key = `${x},${y},${z},${d.join(',')},${ray.color},${ray.bounces}`;
          if (!seen.has(key)) {
            seen.add(key);
            queue.push({ p: [hit[0] + d[0] * 0.58, hit[1] + d[1] * 0.58, hit[2] + d[2] * 0.58], d: d.slice(), color: ray.color, intensity: intensity * 0.9, range: maxLen - travelled, bounces: ray.bounces + 1 });
          }
        }
        return;
      }
      if (kind === 'lens') {
        lensBoost = Math.min(1.8, lensBoost * 1.45);
        intensity = Math.min(1.8, intensity * 1.3);
        seeds.push({ p: hit, color: ray.color, level: 1.0 });
        lastSegmentStart = [hit[0] + d[0] * 0.6, hit[1] + d[1] * 0.6, hit[2] + d[2] * 0.6];
        p = lastSegmentStart.slice();
        travelled += 0.9;
        continue;
      }
      if (kind === 'resonator') {
        const rotation = world.rotationAt(x, y, z);
        const key = `${x},${y},${z},${ray.color}`;
        if (!activations.some((a) => a.x === x && a.y === y && a.z === z)) {
          activations.push({ x, y, z, rotation, color: ray.color, intensity: intensity });
        }
        seeds.push({ p: hit, color: ray.color, level: 1.1 });
        return;
      }
      // Sky Beacon receptors are addressed by coordinate and only accept their own colour.
      const rec = receivers.find((r) => r.x === x && r.y === y && r.z === z);
      if (rec) {
        if (rec.color === ray.color) {
          lit[rec.color] = true;
          litDetail[rec.color] = { beam: true, bounces: ray.bounces };
          seeds.push({ p: hit, color: rec.color, level: 1.4 });
        }
        return;
      }
      seeds.push({ p: face, color: ray.color, level: 0.55 });
      return;
    }

    p = [p[0] + d[0] * step, p[1] + d[1] * step, p[2] + d[2] * step];
    travelled += step;
    if (lastVoxel !== `${x},${y},${z}` && travelled > 1.2) {
      lastVoxel = `${x},${y},${z}`;
      seeds.push({ p: [p[0], p[1], p[2]], color: ray.color, level: 0.34 * intensity * lensBoost });
    }
  }
  pushBeam(beams, lastSegmentStart, p, ray.color, intensity * lensBoost, ray.bounces);
  seedBeam(seeds, lastSegmentStart, p, ray.color, intensity * lensBoost);
}

function pushBeam(beams, a, b, color, intensity, bounces) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.08) return;
  beams.push({ a: [a[0], a[1], a[2]], b: [b[0], b[1], b[2]], color, intensity: Math.min(1.6, intensity), width: 0.12 + Math.min(1, intensity) * 0.08, bounces });
}

function seedBeam(seeds, a, b, color, intensity) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const n = Math.min(24, Math.max(1, Math.ceil(len / 0.7)));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    seeds.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], color, level: 0.55 * intensity });
  }
}

export function spectrumRgb(color) {
  return SPECTRUM[color]?.rgb ?? [1, 1, 1];
}

export { SPECTRUM_ORDER };
