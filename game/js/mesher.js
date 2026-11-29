// Face-culled chunk meshing with baked per-vertex ambient occlusion and coloured light. One mesh
// for opaque terrain, one for translucent shimmerwater. The output is plain arrays, so the
// renderer owns all WebGL state and this module stays testable and DOM-free.

import { WORLD, CHUNK, AIR, WATER, BLOCKS, ATLAS_TILES, TILE_PIXELS, TILE_PAD, ATLAS_SIZE, tileUV } from './config.js';

// face: normal, u tangent, v tangent, base corner, texture face slot.
// u x v = normal, and vertices run (0,0) (1,0) (1,1) (0,1): counter-clockwise from outside.
export const FACES = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], b: [1, 0, 1], slot: 1 },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], b: [0, 0, 0], slot: 1 },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], b: [0, 1, 1], slot: 0 },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], b: [0, 0, 0], slot: 2 },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], b: [0, 0, 1], slot: 1 },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], b: [1, 0, 0], slot: 1 },
];

const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]];
const STRIDE = 14; // x y z nx ny nz u v ao r g b sky emissive

export function buildChunkMesh(world, light, cx, cy, cz) {
  const opaque = { verts: [], idx: [] };
  const water = { verts: [], idx: [] };
  const x0 = cx * CHUNK, y0 = cy * CHUNK, z0 = cz * CHUNK;

  for (let ly = 0; ly < CHUNK; ly++) {
    for (let lz = 0; lz < CHUNK; lz++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const x = x0 + lx, y = y0 + ly, z = z0 + lz;
        const id = world.get(x, y, z);
        if (id === AIR) continue;
        const def = BLOCKS[id];
        if (id === WATER) {
          buildWaterFaces(world, light, x, y, z, def, water);
          continue;
        }
        buildBlockFaces(world, light, x, y, z, id, def, opaque);
      }
    }
  }
  return {
    opaque: pack(opaque),
    water: pack(water),
    cx, cy, cz,
  };
}

function buildBlockFaces(world, light, x, y, z, id, def, out) {
  for (let f = 0; f < 6; f++) {
    const face = FACES[f];
    const nx = x + face.n[0], ny = y + face.n[1], nz = z + face.n[2];
    const neighbour = world.get(nx, ny, nz);
    if (neighbour !== AIR && BLOCKS[neighbour].opaque) continue;
    if (neighbour === id && !def.opaque) continue;
    const tile = def.faces[face.slot] ?? def.faces[1] ?? 0;
    const ao = faceAO(world, x, y, z, face);
    const emissive = def.glow ? Math.max(def.glow[0], def.glow[1], def.glow[2]) * 0.85 : 0;
    const vbase = out.verts.length / STRIDE;
    for (let v = 0; v < 4; v++) {
      const [su, sv] = CORNERS[v];
      const px = x + face.b[0] + face.u[0] * su + face.v[0] * sv;
      const py = y + face.b[1] + face.u[1] * su + face.v[1] * sv;
      const pz = z + face.b[2] + face.u[2] * su + face.v[2] * sv;
      const lx = px + face.n[0] * 0.55;
      const ly = py + face.n[1] * 0.55;
      const lz = pz + face.n[2] * 0.55;
      const col = light.sampleAround(lx, ly, lz);
      const sky = skyExposure(world, lx, ly, lz);
      const [tu, tv] = tileUV(tile, su, sv);
      out.verts.push(px, py, pz, face.n[0], face.n[1], face.n[2], tu, tv, ao[v], col[0], col[1], col[2], sky, emissive);
    }
    // Flip the quad's diagonal on dark AO corners to keep interpolation even.
    if (ao[0] + ao[2] < ao[1] + ao[3]) {
      out.idx.push(vbase, vbase + 2, vbase + 1, vbase, vbase + 3, vbase + 2);
    } else {
      out.idx.push(vbase, vbase + 1, vbase + 2, vbase, vbase + 2, vbase + 3);
    }
  }
}

function buildWaterFaces(world, light, x, y, z, def, out) {
  const topID = world.get(x, y + 1, z);
  if (topID !== WATER && BLOCKS[topID].opaque === false) {
    const face = FACES[2];
    // Lower the surface slightly so the top of the water reads as a liquid plane.
    const yy = y + 0.88;
    const tile = def.faces[0];
    const vbase = out.verts.length / STRIDE;
    for (let v = 0; v < 4; v++) {
      const [su, sv] = CORNERS[v];
      const px = x + face.b[0] + face.u[0] * su + face.v[0] * sv;
      const py = yy;
      const pz = z + face.b[2] + face.u[2] * su + face.v[2] * sv;
      const col = light.sampleAround(px, py + 0.6, pz);
      const sky = skyExposure(world, px, py + 0.6, pz);
      const [tu, tv] = tileUV(tile, su, sv);
      out.verts.push(px, py, pz, 0, 1, 0, tu, tv, 1, col[0], col[1], col[2], sky, 0.08);
    }
    pushQuad(out, vbase);
    // Side skirts at the edges of a pool, for a thick, glassy block of water.
    for (const side of [0, 1, 2, 3]) {
      const neighbour = world.get(x + FACES[side].n[0], y, z + FACES[side].n[2]);
      if (neighbour === WATER) continue;
      addWaterSide(out, x, y, z, side, yy, tile, light, world);
    }
  }
}

function addWaterSide(out, x, y, z, side, yy, tile, light, world) {
  const face = FACES[side];
  const vbase = out.verts.length / STRIDE;
  for (let v = 0; v < 4; v++) {
    const [su, sv] = CORNERS[v];
    const px = x + face.b[0] + face.u[0] * su + face.v[0] * sv * (yy - y);
    const py = y + (face.b[1] ? yy - y : sv * (yy - y));
    const pz = z + face.b[2] + face.u[2] * su + face.v[2] * sv * (yy - y);
    const lx = px + face.n[0] * 0.55, ly = py + face.n[1] * 0.55, lz = pz + face.n[2] * 0.55;
    const col = light.sampleAround(lx, ly, lz);
    const sky = skyExposure(world, lx, ly, lz);
    const [tu, tv] = tileUV(tile, su, sv);
    out.verts.push(px, py, pz, face.n[0], face.n[1], face.n[2], tu, tv, 0.85, col[0], col[1], col[2], sky, 0.05);
  }
  pushQuad(out, vbase);
}

function pushQuad(out, base) {
  out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Four corner AO values, 0 (fully occluded) to 3 (open). */
function faceAO(world, x, y, z, face) {
  const ao = [3, 3, 3, 3];
  for (let v = 0; v < 4; v++) {
    const [su, sv] = CORNERS[v];
    const us = su ? 1 : -1;
    const vs = sv ? 1 : -1;
    const ax = x + face.n[0] + face.u[0] * us;
    const ay = y + face.n[1] + face.u[1] * us;
    const az = z + face.n[2] + face.u[2] * us;
    const bx = x + face.n[0] + face.v[0] * vs;
    const by = y + face.n[1] + face.v[1] * vs;
    const bz = z + face.n[2] + face.v[2] * vs;
    const cx = x + face.n[0] + face.u[0] * us + face.v[0] * vs;
    const cy = y + face.n[1] + face.u[1] * us + face.v[1] * vs;
    const cz = z + face.n[2] + face.u[2] * us + face.v[2] * vs;
    const s1 = BLOCKS[world.get(ax, ay, az)].opaque ? 1 : 0;
    const s2 = BLOCKS[world.get(bx, by, bz)].opaque ? 1 : 0;
    const c = BLOCKS[world.get(cx, cy, cz)].opaque ? 1 : 0;
    ao[v] = s1 && s2 ? 0 : 3 - (s1 + s2 + c);
  }
  return ao;
}

/**
 * Cheap open-sky estimate: look at the 3x3 columns around a point. Canyon walls stay bright
 * because the chasm beside them is open to the sky; deep cave cells fall to darkness.
 */
export function skyExposure(world, x, y, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  let best = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx, cz = zi + dz;
      if (cx < 0 || cz < 0 || cx >= WORLD.x || cz >= WORLD.z) continue;
      const surface = world.surface[cz * WORLD.x + cx];
      const d = y - surface;
      const value = d >= 0 ? 1 : Math.max(0, 1 - (-d) / 14);
      if (value > best) best = value;
    }
  }
  return best;
}

function pack(mesh) {
  if (mesh.verts.length === 0) return { verts: new Float32Array(0), idx: new Uint32Array(0), count: 0 };
  return {
    verts: new Float32Array(mesh.verts),
    idx: new Uint32Array(mesh.idx),
    count: mesh.idx.length,
  };
}

export const MESH_STRIDE = STRIDE;
export { ATLAS_TILES, TILE_PIXELS, TILE_PAD, ATLAS_SIZE };
