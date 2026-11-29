// Deterministic generation of SOLPRISM's world: terraced basalt mesas cut by a deep twilight
// canyon, a crystal cavern under the chasm, quartz and shard veins, shimmering water, the Sky
// Beacon landmark and the hand-framed spawn vista (sun shaft, starter mirror, floating prism).
// Pure code: no DOM. main.ts runs this exact generator for its headless check.

import {
  WORLD, AIR, BASALT, SLATE, MESA, OCHRE, QUARTZ, WATER, MIRROR, PRISM, SUNSTONE, BEDROCK,
  CRYSTAL, MOSS, BEACONSTONE, SHARD_ORE, RUST, PILLAR, CHUNK,
} from './config.js';
import { fbm2, fbm3, valueNoise2, hash2, hash3 } from './rng.js';

export const CAVERN = { x: 64, y: 28, z: 52, rx: 25, ry: 15, rz: 21 };
export const STARTER_MIRROR = { x: 64, y: 46, z: 86 };
export const STARTER_PRISM = { x: 64, y: 46, z: 56, rotation: 0 };
export const SUN_VISTA = { x: 64.5, y: 90, z: 86.5 };

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function canyonCenter(x, seed) {
  return 64 + Math.sin(x * 0.058 + 1.3) * 9 + Math.sin(x * 0.021 + 0.4) * 6 + (valueNoise2(x * 0.04, 4.2, seed + 71) - 0.5) * 5;
}

export function baseHeight(x, z, seed) {
  const n = fbm2(x * 0.026, z * 0.026, seed + 11, 4);
  const ridge = fbm2(x * 0.011 + 4.3, z * 0.011, seed + 37, 3);
  let h = 36 + n * 14 + smoothstep(0.54, 0.78, ridge) * 26;
  h = Math.round(h / 3) * 3;
  // Spawn terrace: a generous flat shelf facing down-canyon.
  const dSpawn = Math.max(Math.abs(x - 64), Math.abs(z - 103));
  if (dSpawn < 18) h = Math.round(h + (48 - h) * smoothstep(18, 8, dSpawn));
  // Beacon plateau on the far side of the chasm.
  const dBeacon = Math.max(Math.abs(x - 64) / 26, Math.abs(z - 20) / 16);
  if (dBeacon < 1) h = Math.round(h + (48 - h) * smoothstep(1, 0.55, dBeacon));
  return h;
}

export function generateWorld(world, seed = 20261129) {
  const data = world.data;
  const sx = WORLD.x, sz = WORLD.z, sy = WORLD.y;
  const heights = new Int16Array(sx * sz);
  const seedA = seed >>> 0;
  const cavern = CAVERN;

  for (let z = 0; z < sz; z++) {
    for (let x = 0; x < sx; x++) {
      let h = baseHeight(x, z, seedA);
      const cz = canyonCenter(x, seedA);
      const width = 11 + valueNoise2(x * 0.08, 9.1, seedA + 55) * 7;
      const d = Math.abs(z - cz);
      let water = false;
      if (d < width) {
        h = 9 + Math.pow(d / width, 3.2) * 7;
        water = true;
      } else if (d < width + 13) {
        const t = smoothstep(width, width + 13, d);
        const target = Math.max(13, h);
        h = 12 + Math.round(((target - 12) * t) / 3) * 3;
      }
      heights[z * sx + x] = h;

      const spawnShelf = Math.max(Math.abs(x - 64), Math.abs(z - 103)) < 20;
      for (let y = 0; y < sy; y++) {
        const i = (y * sz + z) * sx + x;
        if (y === 0 || (y < 3 && hash3(x, y, z, seedA + 3) < 0.75)) {
          data[i] = BEDROCK;
          continue;
        }
        if (y > h) {
          data[i] = AIR;
          continue;
        }
        if (water && y <= 11 && y > h) {
          data[i] = WATER;
          continue;
        }
        // Stepped sedimentary strata, with a dark basalt cap on the high shelves.
        const band = (y + Math.round(fbm2(x * 0.05, z * 0.05, seedA + 5, 2) * 6)) % 11;
        let id = SLATE;
        if (band < 2) id = MESA;
        else if (band < 4) id = OCHRE;
        else if (band < 5) id = RUST;
        else if (y > h - 3 && spawnShelf) id = MOSS;
        else if (y > h - 2 && !spawnShelf) id = BASALT;
        if (y < 7) id = BASALT;
        data[i] = id;
      }

      // Water fills the canyon floor up to the shimmer line.
      if (water) {
        for (let y = Math.max(0, Math.floor(h) + 1); y <= 11; y++) {
          const i = (y * sz + z) * sx + x;
          if (data[i] === AIR) data[i] = WATER;
        }
      }
    }
  }

  // Caves: broad cavern under the chasm plus winding 3D-noise tunnels through the mesas.
  for (let z = 2; z < sz - 2; z++) {
    for (let x = 2; x < sx - 2; x++) {
      const h = heights[z * sx + x];
      for (let y = 6; y < h - 2; y++) {
        const i = (y * sz + z) * sx + x;
        if (data[i] === BEDROCK || data[i] === WATER) continue;
        const dx = (x - cavern.x) / cavern.rx;
        const dy = (y - cavern.y) / cavern.ry;
        const dz = (z - cavern.z) / cavern.rz;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const edge = dist + (fbm3(x * 0.07, y * 0.08, z * 0.07, seedA + 91, 2) - 0.5) * 0.55;
        if (edge < 1) { data[i] = AIR; continue; }
        const tunnel = fbm3(x * 0.055, y * 0.07, z * 0.055, seedA + 133, 3);
        const vein = Math.abs(tunnel - 0.5);
        if (vein < 0.035 && y > 10) data[i] = AIR;
      }
    }
  }

  // Ores and crystal growth. Veins follow a 3D ridge noise so they look geological, not random.
  for (let z = 1; z < sz - 1; z++) {
    for (let x = 1; x < sx - 1; x++) {
      const h = heights[z * sx + x];
      for (let y = 4; y < h - 1; y++) {
        const i = (y * sz + z) * sx + x;
        if (data[i] !== SLATE && data[i] !== BASALT && data[i] !== MESA && data[i] !== OCHRE && data[i] !== RUST) continue;
        const q = fbm3(x * 0.1, y * 0.13, z * 0.1, seedA + 211, 3);
        if (q > 0.735) data[i] = QUARTZ;
        else if (q > 0.705) data[i] = SHARD_ORE;
        const cd = Math.sqrt(((x - cavern.x) / cavern.rx) ** 2 + ((y - cavern.y) / cavern.ry) ** 2 + ((z - cavern.z) / cavern.rz) ** 2);
        if (cd > 0.72 && cd < 1.04 && fbm3(x * 0.15, y * 0.18, z * 0.15, seedA + 307, 2) > 0.62) data[i] = CRYSTAL;
      }
      // Cave floor crystal spires, deterministic and clustered.
      for (let y = 8; y < h; y++) {
        const i = (y * sz + z) * sx + x;
        if (data[i] !== AIR || data[(y - 1) * sz * sx + z * sx + x] === AIR) continue;
        const cd = Math.sqrt(((x - cavern.x) / cavern.rx) ** 2 + ((y - cavern.y) / cavern.ry) ** 2 + ((z - cavern.z) / cavern.rz) ** 2);
        if (cd < 0.95 && hash3(x, y, z, seedA + 401) > 0.94 && y < 26) {
          const tall = 2 + ((hash3(x, y, z, seedA + 17) * 5) | 0);
          for (let k = 0; k < tall && world.get(x, y + k, z) === AIR; k++) data[((y + k) * sz + z) * sx + x] = CRYSTAL;
        }
      }
    }
  }

  // Clear the optical corridor from the starter mirror to the prism, and the prism's light well:
  // a broad open shaft down into the crystal cavern so all three split beams have room to travel.
  for (let z = 55; z <= 88; z++) {
    for (let x = 62; x <= 66; x++) {
      for (let y = 45; y <= 48; y++) world.setRaw(x, y, z, AIR);
    }
  }
  for (let y = 20; y <= 47; y++) {
    for (let x = 55; x <= 73; x++) {
      for (let z = 45; z <= 65; z++) {
        const dx = (x - 64) / 9, dz = (z - 56) / 10;
        const r = Math.sqrt(dx * dx + dz * dz) + (valueNoise2(x * 0.2, z * 0.2 + y * 0.3, seedA + 77) - 0.5) * 0.3;
        if (r < 1) world.setRaw(x, y, z, AIR);
      }
    }
  }

  decorateVista(world, seedA);
  buildBeacon(world, seedA);
  placeSunPillars(world, seedA);

  // Recompute the visible surface column (topmost non-air) for camera framing and ambient motes.
  for (let z = 0; z < sz; z++) {
    for (let x = 0; x < sx; x++) {
      let top = 0;
      for (let y = sy - 1; y >= 0; y--) {
        if (world.get(x, y, z) !== AIR) { top = y; break; }
      }
      world.surface[z * sx + x] = top;
    }
  }
  world.version++;
  return heights;
}

function decorateVista(world, seed) {
  const heightAt = (x, z) => {
    for (let y = WORLD.y - 1; y > 0; y--) if (world.get(x, y, z) !== AIR) return y;
    return 0;
  };

  // The starter mirror's pedestal: a basalt plinth framing the sun shaft.
  const mx = STARTER_MIRROR.x, mz = STARTER_MIRROR.z;
  for (let x = mx - 3; x <= mx + 3; x++) {
    for (let z = mz - 3; z <= mz + 3; z++) {
      for (let y = 42; y <= 45; y++) world.setRaw(x, y, z, y === 45 ? SLATE : BASALT);
      const edge = Math.abs(x - mx) === 3 || Math.abs(z - mz) === 3;
      if (edge && (x + z) % 3 === 0) world.setRaw(x, 45, z, SUNSTONE);
    }
  }
  world.setRaw(mx, STARTER_MIRROR.y, mz, MIRROR);
  world.setRotation(mx, STARTER_MIRROR.y, mz, 0);

  // Twin basalt pylons and a lintel make the vista read like a gateway.
  for (const px of [mx - 8, mx + 8]) {
    for (let y = 47; y <= 55; y++) {
      for (let x = px - 1; x <= px + 1; x++) {
        for (let z = mz - 1; z <= mz + 1; z++) {
          if ((x + y + z) % 7 === 0) world.setRaw(x, y, z, SUNSTONE);
          else world.setRaw(x, y, z, y % 4 === 0 ? OCHRE : BASALT);
        }
      }
    }
    world.setRaw(px, 56, mz, SUNSTONE);
  }

  // The floating starter prism above the cavern, on a ring of suspended shards.
  const px = STARTER_PRISM.x, pz = STARTER_PRISM.z;
  world.setRaw(px, STARTER_PRISM.y, pz, PRISM);
  world.setRotation(px, STARTER_PRISM.y, pz, 0);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const x = Math.round(px + Math.cos(a) * 4.2), z = Math.round(pz + Math.sin(a) * 4.2), y = STARTER_PRISM.y + Math.round(Math.sin(a * 2) * 2);
    if (world.get(x, y, z) === AIR) world.setRaw(x, y, z, CRYSTAL);
  }
  for (const [ox, oz, oy] of [[-7, 2, 3], [8, -3, -2], [-5, -6, 6], [6, 7, 1]]) {
    if (world.get(px + ox, STARTER_PRISM.y + oy, pz + oz) === AIR) world.setRaw(px + ox, STARTER_PRISM.y + oy, pz + oz, CRYSTAL);
  }

  // A raw amethyst formation under the prism, lit by the split spectrum.
  for (let i = 0; i < 26; i++) {
    const a = i * 2.399;
    const r = 3 + (i % 7) * 1.6;
    const x = Math.round(CAVERN.x + Math.cos(a) * r);
    const z = Math.round(CAVERN.z + Math.sin(a) * r);
    const base = 12;
    const tall = 2 + ((hash2(i, 3, seed) * 7) | 0);
    for (let k = 0; k < tall; k++) if (world.get(x, base + k, z) === AIR) world.setRaw(x, base + k, z, CRYSTAL);
  }


  // Scattered shelf stones and a slate path lead the eye from spawn to the mirror.
  for (let z = 89; z <= 95; z++) for (let x = 62; x <= 66; x++) {
    if (world.get(x, 48, z) === MOSS) world.setRaw(x, 48, z, SLATE);
  }
  for (let i = 0; i < 46; i++) {
    const x = 54 + ((hash2(i, 7, seed) * 22) | 0);
    const z = 88 + ((hash2(i, 13, seed) * 17) | 0);
    if (Math.abs(x - 64) < 4 && z < 96) continue;
    const top = heightAt(x, z);
    if (top < 47 || top > 49) continue;
    const tall = 1 + ((hash2(i, 19, seed) * 2.4) | 0);
    for (let k = 1; k <= tall; k++) {
      const id = hash2(i, 23, seed) < 0.18 ? QUARTZ : (hash2(i, 29, seed) < 0.5 ? BASALT : SLATE);
      world.setRaw(x, top + k, z, id);
    }
  }

  // A winding stair from the spawn shelf down to the water, for playability.
  let sx = 42, sz = 96;
  for (let step = 0; step < 46; step++) {
    const y = 47 - step;
    for (let x = sx; x < sx + 3; x++) for (let z = sz; z < sz + 3; z++) world.setRaw(x, y, z, step % 6 === 0 ? OCHRE : SLATE);
    for (let x = sx; x < sx + 3; x++) for (let z = sz; z < sz + 3; z++) world.setRaw(x, y + 1, z, AIR);
    if (step % 3 === 2) sz += 1;
    if (step % 5 === 4) sx += 1;
  }
}

function buildBeacon(world, seed) {
  const cx = 64, cz = 18;
  const rings = [
    { y0: 47, y1: 58, r: 4 },
    { y0: 58, y1: 70, r: 3 },
    { y0: 70, y1: 80, r: 2 },
    { y0: 80, y1: 88, r: 1 },
  ];
  for (const ring of rings) {
    for (let y = ring.y0; y < ring.y1; y++) {
      for (let x = cx - ring.r; x <= cx + ring.r; x++) {
        for (let z = cz - ring.r; z <= cz + ring.r; z++) {
          const dx = x - cx, dz = z - cz;
          const d = Math.max(Math.abs(dx), Math.abs(dz));
          if (d > ring.r) continue;
          const shell = d === ring.r;
          if (!shell) {
            // Solid core, with a gold service band every ninth course.
            world.setRaw(x, y, z, y % 9 === 0 ? BEACONSTONE : BASALT);
            continue;
          }
          const gold = y % 8 === 0 || (Math.abs(dx) + Math.abs(dz) + y) % 13 === 0 || ((dx === dz || dx === -dz) && y % 5 === 0);
          world.setRaw(x, y, z, gold ? BEACONSTONE : (y % 3 === 0 ? SLATE : BASALT));
        }
      }
    }
  }
  // Three receptor sockets facing the spawn side. The optics module reads these positions.
  const receivers = [
    { x: cx, y: 53, z: cz + 5, color: 'cyan' },
    { x: cx, y: 63, z: cz + 4, color: 'amber' },
    { x: cx, y: 73, z: cz + 3, color: 'violet' },
  ];
  for (const r of receivers) {
    world.setRaw(r.x, r.y, r.z, BEACONSTONE);
    world.setRaw(r.x, r.y + 1, r.z, AIR);
    world.setRaw(r.x, r.y - 1, r.z, BEACONSTONE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) if (dx || dy) world.setRaw(r.x + dx, r.y + dy, r.z + 1, AIR);
    }
  }
  // Beacon crown and counterweight fins: a strong silhouette from spawn.
  for (let y = 88; y <= 93; y++) {
    const r = Math.max(0, 3 - (y - 88));
    for (let x = cx - r; x <= cx + r; x++) {
      for (let z = cz - r; z <= cz + r; z++) world.setRaw(x, y, z, y === 93 ? BEACONSTONE : SLATE);
    }
  }
  for (const dz of [-1, 1]) {
    for (let i = 1; i <= 6; i++) {
      for (let k = 0; k < 2; k++) world.setRaw(cx + (dz < 0 ? -i : i), 77 + k, cz, k === 1 && i % 2 === 0 ? BEACONSTONE : BASALT);
    }
  }
  for (let k = 0; k < 3; k++) world.setRaw(cx, 94 + k, cz, k === 2 ? SUNSTONE : CRYSTAL);
  world.beacon = { x: cx, y: 74, z: cz, top: 97 };
  world.receivers = receivers;

  // A processional bridge stub and brazier pair on the plateau.
  for (const bx of [cx - 10, cx + 10]) {
    for (let y = 48; y <= 52; y++) {
      for (let x = bx - 1; x <= bx + 1; x++) for (let z = cz + 8; z <= cz + 10; z++) world.setRaw(x, y, z, y === 52 ? BEACONSTONE : BASALT);
    }
  }
}

function placeSunPillars(world, seed) {
  const pillars = [
    { x: 64, z: 86, y: 90, name: 'Vista Pillar', vista: true },
    { x: 34, z: 36, y: 86, name: 'West Pillar' },
    { x: 96, z: 50, y: 88, name: 'East Pillar' },
    { x: 26, z: 14, y: 84, name: 'Beacon Pillar' },
    { x: 100, z: 104, y: 86, name: 'Shelf Pillar' },
  ];
  for (const p of pillars) {
    // A thin mineral stalk reaching toward the sun, so the beam has a visible source.
    if (!p.vista) {
      const gy = world.surfaceAt ? 0 : 0;
      let ground = 0;
      for (let y = WORLD.y - 1; y > 0; y--) if (world.get(p.x, y, p.z) !== AIR) { ground = y; break; }
      for (let y = ground; y < p.y - 18; y++) {
        const taper = y > p.y - 30 ? 1 : 0;
        for (let x = p.x - taper; x <= p.x + taper; x++) for (let z = p.z - taper; z <= p.z + taper; z++) {
          if ((x + y + z) % 9 === 0) world.setRaw(x, y, z, SUNSTONE);
          else if (taper === 0 || (x === p.x && z === p.z)) world.setRaw(x, y, z, PILLAR);
        }
      }
    }
    world.sunPillars.push({ x: p.x + 0.5, y: p.y, z: p.z + 0.5, name: p.name });
  }
}

export function chunkOf(x, y, z) {
  return [(x / CHUNK) | 0, (y / CHUNK) | 0, (z / CHUNK) | 0];
}
