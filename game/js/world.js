// The mutable voxel world: flat typed-array storage, chunk dirty tracking, solid/opaque queries,
// and a DDA voxel raycaster used for mining, placing and optical ray propagation.

import { WORLD, CHUNK, CHUNKS, AIR, BASALT, BEDROCK, BLOCKS, HARDLIGHT } from './config.js';

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.data = new Uint8Array(WORLD.x * WORLD.y * WORLD.z);
    this.dirty = new Set();
    this.version = 0;
    this.surface = new Int16Array(WORLD.x * WORLD.z);
    // Ephemeral hard-light cells, keyed "x,y,z". They are collidable and rendered, but never
    // stored in the voxel array, so a blocked beam removes a bridge completely.
    this.hardlight = new Set();
    this.receivers = [];
    this.beacon = null;
    this.sunPillars = [];
    // Per-block orientation for mirrors (12 diagonal planes) and resonators (4 bridge directions).
    this.rotations = new Map();
  }

  rotationAt(x, y, z) {
    return this.rotations.get(`${x},${y},${z}`) ?? 0;
  }

  setRotation(x, y, z, rotation) {
    this.rotations.set(`${x},${y},${z}`, ((rotation % 12) + 12) % 12);
  }

  inBounds(x, y, z) {
    return x >= 0 && y >= 0 && z >= 0 && x < WORLD.x && y < WORLD.y && z < WORLD.z;
  }

  index(x, y, z) {
    return (y * WORLD.z + z) * WORLD.x + x;
  }

  get(x, y, z) {
    if (y < 0) return BEDROCK;
    if (y >= WORLD.y) return AIR;
    if (x < 0 || z < 0 || x >= WORLD.x || z >= WORLD.z) return BASALT;
    return this.data[(y * WORLD.z + z) * WORLD.x + x];
  }

  setRaw(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return;
    this.data[(y * WORLD.z + z) * WORLD.x + x] = id;
  }

  set(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return false;
    const i = (y * WORLD.z + z) * WORLD.x + x;
    if (this.data[i] === id) return false;
    this.data[i] = id;
    this.rotations.delete(`${x},${y},${z}`);
    this.touch(x, y, z);
    return true;
  }

  touch(x, y, z) {
    const cx = (x / CHUNK) | 0, cy = (y / CHUNK) | 0, cz = (z / CHUNK) | 0;
    this.dirty.add(`${cx},${cy},${cz}`);
    for (const [dx, dy, dz] of NEIGHBOURS) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= WORLD.x || nz >= WORLD.z || ny < 0 || ny >= WORLD.y) continue;
      if ((nx / CHUNK | 0) !== cx || (ny / CHUNK | 0) !== cy || (nz / CHUNK | 0) !== cz) {
        this.dirty.add(`${nx / CHUNK | 0},${ny / CHUNK | 0},${nz / CHUNK | 0}`);
      }
    }
    this.version++;
  }

  isOpaque(x, y, z) {
    return BLOCKS[this.get(x, y, z)].opaque;
  }

  isSolid(x, y, z) {
    const id = this.get(x, y, z);
    if (id === AIR) return this.hardlight.has(packKey(x, y, z));
    if (id === HARDLIGHT) return this.hardlight.has(packKey(x, y, z));
    return BLOCKS[id].solid === true;
  }

  isWater(x, y, z) {
    return this.get(x, y, z) === 6;
  }

  /** Column surface height written by worldgen, used for the title camera and ambient spawns. */
  surfaceAt(x, z) {
    if (x < 0 || z < 0 || x >= WORLD.x || z >= WORLD.z) return 0;
    return this.surface[z * WORLD.x + x];
  }

  setHardlight(cells) {
    this.hardlight = cells;
    this.version++;
  }

  /**
   * Amanatides-Woo DDA. Returns { x, y, z, id, nx, ny, nz, distance, point } for the first voxel
   * satisfying `hit`, or null. `solid` hits blocks; `optical` additionally treats air as passable
   * but stops at any non-air block.
   */
  raycast(ox, oy, oz, dx, dy, dz, maxDistance, mode = 'solid') {
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
    const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    const tDeltaX = dx === 0 ? Infinity : Math.abs(1 / dx);
    const tDeltaY = dy === 0 ? Infinity : Math.abs(1 / dy);
    const tDeltaZ = dz === 0 ? Infinity : Math.abs(1 / dz);
    let tMaxX = dx === 0 ? Infinity : (dx > 0 ? (x + 1 - ox) : (ox - x)) * tDeltaX;
    let tMaxY = dy === 0 ? Infinity : (dy > 0 ? (y + 1 - oy) : (oy - y)) * tDeltaY;
    let tMaxZ = dz === 0 ? Infinity : (dz > 0 ? (z + 1 - oz) : (oz - z)) * tDeltaZ;
    let nx = 0, ny = 0, nz = 0, distance = 0;
    for (let guard = 0; guard < 512; guard++) {
      const id = this.get(x, y, z);
      const hit = mode === 'optical'
        ? id !== AIR
        : (BLOCKS[id].solid === true || this.hardlight.has(packKey(x, y, z)));
      if (hit) {
        return { x, y, z, id, nx, ny, nz, distance, point: { x: ox + dx * distance, y: oy + dy * distance, z: oz + dz * distance } };
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX; distance = tMaxX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        y += stepY; distance = tMaxY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ; distance = tMaxZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
      }
      if (distance > maxDistance) break;
      if (y < -1) break;
    }
    return null;
  }
}

const NEIGHBOURS = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

export function packKey(x, y, z) {
  return (x + 1024) | ((y + 1024) << 11) | ((z + 1024) << 22);
}

export function chunkIndex(cx, cy, cz) {
  return (cy * CHUNKS.z + cz) * CHUNKS.x + cx;
}
