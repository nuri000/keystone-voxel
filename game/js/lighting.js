// True BFS RGB light propagation. Beams and powered resonators seed red, green and blue voxel
// fields; each channel floods through air and transparent blocks, losing energy with distance, and
// is stopped by opaque stone. The mesher bakes the result onto every vertex, so gold, cyan, amber
// and violet spill across walls and cavern ceilings instead of merely glowing in mid-air.

import { WORLD, BLOCKS, AIR } from './config.js';

const DIMS = WORLD.x * WORLD.y * WORLD.z;
const SEED_COLORS = {
  gold: [1.0, 0.72, 0.26],
  cyan: [0.24, 0.9, 1.0],
  amber: [1.0, 0.5, 0.14],
  violet: [0.72, 0.34, 1.0],
  white: [1.0, 0.94, 0.86],
};

export class LightField {
  constructor() {
    this.r = new Uint8Array(DIMS);
    this.g = new Uint8Array(DIMS);
    this.b = new Uint8Array(DIMS);
    this.version = 0;
  }

  sample(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    if (xi < 0 || yi < 0 || zi < 0 || xi >= WORLD.x || yi >= WORLD.y || zi >= WORLD.z) return [0, 0, 0];
    const i = (yi * WORLD.z + zi) * WORLD.x + xi;
    return [this.r[i] / 255, this.g[i] / 255, this.b[i] / 255];
  }

  /** Light around a point, taking the brightest air cell: this is what a face corner sees. */
  sampleAround(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    let r = 0, g = 0, b = 0;
    for (let dx = -1; dx <= 1; dx += 2) {
      for (let dy = -1; dy <= 1; dy += 2) {
        for (let dz = -1; dz <= 1; dz += 2) {
          const cx = xi + dx, cy = yi + dy, cz = zi + dz;
          if (cx < 0 || cy < 0 || cz < 0 || cx >= WORLD.x || cy >= WORLD.y || cz >= WORLD.z) continue;
          const i = (cy * WORLD.z + cz) * WORLD.x + cx;
          if (r < this.r[i]) r = this.r[i];
          if (g < this.g[i]) g = this.g[i];
          if (b < this.b[i]) b = this.b[i];
        }
      }
    }
    const i = (Math.max(0, Math.min(WORLD.y - 1, yi)) * WORLD.z + Math.max(0, Math.min(WORLD.z - 1, zi))) * WORLD.x + Math.max(0, Math.min(WORLD.x - 1, xi));
    if (r < this.r[i]) r = this.r[i];
    if (g < this.g[i]) g = this.g[i];
    if (b < this.b[i]) b = this.b[i];
    return [r / 255, g / 255, b / 255];
  }

  add(x, y, z, color, level = 1) {
    if (x < 0 || y < 0 || z < 0 || x >= WORLD.x || y >= WORLD.y || z >= WORLD.z) return;
    const rgb = SEED_COLORS[color] ?? [1, 1, 1];
    const i = (y * WORLD.z + z) * WORLD.x + x;
    this.r[i] = Math.min(255, this.r[i] + rgb[0] * level * 255);
    this.g[i] = Math.min(255, this.g[i] + rgb[1] * level * 255);
    this.b[i] = Math.min(255, this.b[i] + rgb[2] * level * 255);
  }
}

/**
 * Bake the optical network's coloured light into a LightField. `seeds` come from traceOptics.
 * Propagation is a six-neighbour BFS per colour channel, with a fixed falloff, over air and
 * transparent voxels only, so shadows behind stone are genuinely unlit.
 */
export function bakeLight(world, seeds, opts = {}) {
  const field = new LightField();
  const decay = opts.decay ?? 23;
  const maxRadius = opts.radius ?? 26;
  const channels = [
    { color: 'r', seed: (s) => (SEED_COLORS[s.color]?.[0] ?? 1) * s.level * 255 },
    { color: 'g', seed: (s) => (SEED_COLORS[s.color]?.[1] ?? 1) * s.level * 255 },
    { color: 'b', seed: (s) => (SEED_COLORS[s.color]?.[2] ?? 1) * s.level * 255 },
  ];

  // Collapse duplicate seeds so the queues stay small.
  const merged = new Map();
  for (const s of seeds) {
    const x = Math.floor(s.p[0]), y = Math.floor(s.p[1]), z = Math.floor(s.p[2]);
    if (x < 0 || y < 0 || z < 0 || x >= WORLD.x || y >= WORLD.y || z >= WORLD.z) continue;
    const key = `${x},${y},${z},${s.color}`;
    const prev = merged.get(key);
    if (!prev || prev.level < s.level) merged.set(key, { x, y, z, color: s.color, level: Math.min(1.6, s.level) });
  }

  for (const channel of channels) {
    const out = field[channel.color];
    const queue = new Int32Array(Math.min(1_200_000, merged.size * 96 + 4096));
    const levels = new Uint8Array(queue.length);
    let head = 0, tail = 0;
    for (const s of merged.values()) {
      const i = (s.y * WORLD.z + s.z) * WORLD.x + s.x;
      const lvl = Math.min(255, channel.seed(s));
      if (lvl > out[i] + 2 && tail < queue.length) {
        out[i] = lvl;
        queue[tail] = i;
        levels[tail] = lvl;
        tail++;
      }
    }
    while (head < tail) {
      const idx = queue[head];
      const lvl = levels[head];
      head++;
      if (lvl <= decay) continue;
      const next = lvl - decay;
      const y = (idx / (WORLD.x * WORLD.z)) | 0;
      const rem = idx - y * WORLD.x * WORLD.z;
      const z = (rem / WORLD.x) | 0;
      const x = rem - z * WORLD.x;
      for (let k = 0; k < 6; k++) {
        const nx = x + NEI[k][0], ny = y + NEI[k][1], nz = z + NEI[k][2];
        if (nx < 0 || ny < 0 || nz < 0 || nx >= WORLD.x || ny >= WORLD.y || nz >= WORLD.z) continue;
        const nid = world.get(nx, ny, nz);
        if (BLOCKS[nid].opaque) continue;
        const ni = idx + NEI_OFFSET[k];
        if (next > out[ni] + 1) {
          out[ni] = next;
          if (tail >= queue.length) continue;
          queue[tail] = ni;
          levels[tail] = next;
          tail++;
        }
      }
    }
    void maxRadius;
  }
  field.version++;
  return field;
}

const NEI = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const NEI_OFFSET = [1, -1, WORLD.x * WORLD.z, -WORLD.x * WORLD.z, WORLD.x, -WORLD.x];

/** Twilight skylight at a point: bright at the surface, falling to cave darkness below it. */
export function skyAt(world, x, y, z) {
  if (x < 0 || z < 0 || x >= WORLD.x || z >= WORLD.z) return 0.2;
  const surface = world.surface[z * WORLD.x + x];
  if (y >= surface) return 1;
  const depth = surface - y;
  return Math.max(0.06, 1 - depth / 18);
}

export function emptyField() {
  return new LightField();
}

export { SEED_COLORS };
