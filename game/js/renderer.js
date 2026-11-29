// WebGL2 renderer: a twilight sky shader, chunked terrain with baked AO + RGB light, glassy water,
// volumetric additive beams, hard-light bridges, optical gizmos, particles and a bloom/tonemap post
// chain. All art is procedural; the only texture is the atlas blocks.js paints in code.

import { WORLD, CHUNK, CHUNKS, BLOCKS, MIRROR, PRISM, LENS, RESONATOR, HARDLIGHT, SPECTRUM, tileUV } from './config.js';
import { createAtlas } from './blocks.js';
import { buildChunkMesh } from './mesher.js';
import { MIRROR_NORMALS, prismOutputs, resonatorFacing, reflect } from './optics.js';
import { viewProjection, invert, frustumPlanes, boxInFrustum, directionFromAngles } from './math.js';

const VIEW_RADIUS = 5;
const TERRAIN_STRIDE = 14;

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  if (!gl) throw new Error('SOLPRISM needs WebGL2');
  const extFloat = gl.getExtension('EXT_color_buffer_float');
  const programs = {
    terrain: makeProgram(gl, TERRAIN_VERT, TERRAIN_FRAG),
    sky: makeProgram(gl, FULL_VERT, SKY_FRAG),
    beam: makeProgram(gl, BEAM_VERT, BEAM_FRAG),
    glow: makeProgram(gl, GLOW_VERT, GLOW_FRAG),
    particle: makeProgram(gl, PARTICLE_VERT, PARTICLE_FRAG),
    bright: makeProgram(gl, FULL_VERT, BRIGHT_FRAG),
    blur: makeProgram(gl, FULL_VERT, BLUR_FRAG),
    composite: makeProgram(gl, FULL_VERT, COMPOSITE_FRAG),
  };
  const atlas = createAtlas();
  const atlasTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const fullVao = gl.createVertexArray();
  const chunks = new Map();
  let beamData = { halo: null, glow: null, core: null, motes: null };
  let glowTris = null;
  let glowLines = null;
  let hardlightData = null;
  let hardlightLines = null;
  const viewmodel = makeViewmodel();
  let scene = null;
  let width = 1, height = 1, dpr = 1;
  let lastNetwork = null;
  let lastWorld = null;

  function makeMesh(data) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.verts, gl.STATIC_DRAW);
    const stride = TERRAIN_STRIDE * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 3, gl.FLOAT, false, stride, 36);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 1, gl.FLOAT, false, stride, 48);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 1, gl.FLOAT, false, stride, 52);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vbo, ibo, count: data.count, vertices: data.verts.length / TERRAIN_STRIDE };
  }

  function disposeMesh(gpu) {
    for (const m of [gpu.opaque, gpu.water]) {
      if (!m) continue;
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vbo);
      gl.deleteBuffer(m.ibo);
    }
  }

  function updateChunks(world, light, pos, force = false) {
    if (!world) return;
    lastWorld = world;
    const pcx = Math.floor(pos[0] / CHUNK);
    const pcz = Math.floor(pos[2] / CHUNK);
    if (force) {
      for (const [key, gpu] of chunks) {
        disposeMesh(gpu);
        chunks.delete(key);
      }
    }
    const dirty = new Set(world.dirty);
    world.dirty.clear();
    for (let cz = Math.max(0, pcz - VIEW_RADIUS); cz <= Math.min(CHUNKS.z - 1, pcz + VIEW_RADIUS); cz++) {
      for (let cx = Math.max(0, pcx - VIEW_RADIUS); cx <= Math.min(CHUNKS.x - 1, pcx + VIEW_RADIUS); cx++) {
        const dist = Math.hypot(cx - pcx, cz - pcz);
        if (dist > VIEW_RADIUS + 0.6) continue;
        for (let cy = 0; cy < CHUNKS.y; cy++) {
          const key = `${cx},${cy},${cz}`;
          if (!force && chunks.has(key) && !dirty.has(key)) continue;
          const mesh = buildChunkMesh(world, light, cx, cy, cz);
          const old = chunks.get(key);
          if (old) disposeMesh(old);
          chunks.set(key, { opaque: makeMesh(mesh.opaque), water: makeMesh(mesh.water) });
        }
      }
    }
  }

  function setNetwork(world, network) {
    lastNetwork = network;
    lastWorld = world;
    disposeDyn(beamData.halo); disposeDyn(beamData.glow); disposeDyn(beamData.core); disposeDyn(beamData.motes);
    disposeDyn(glowTris); disposeDyn(glowLines); disposeDyn(hardlightData); disposeDyn(hardlightLines);
    const halo = [], glow = [], core = [], idx = [], motes = [];
    for (const beam of network.beams) {
      addBeamQuads(halo, idx, beam, beam.sky ? 5.2 : 4.8, beam.sky ? 0.11 : 0.12);
      addBeamQuads(glow, idx, beam, 2.2, 0.55);
      addBeamQuads(core, idx, beam, 0.72, 0.5);
      const len = Math.hypot(beam.b[0] - beam.a[0], beam.b[1] - beam.a[1], beam.b[2] - beam.a[2]);
      const count = Math.min(28, Math.max(2, Math.ceil(len * 0.9)));
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const jitter = Math.sin(i * 12.9898 + beam.b[0] * 4.1) * 0.5 + 0.5;
        motes.push(
          beam.a[0] + (beam.b[0] - beam.a[0]) * t + (jitter - 0.5) * 0.34,
          beam.a[1] + (beam.b[1] - beam.a[1]) * t + (Math.sin(i * 7.7) * 0.5) * 0.3,
          beam.a[2] + (beam.b[2] - beam.a[2]) * t + (jitter - 0.5) * 0.34,
          ...SPECTRUM[beam.color].rgb,
          i * 1.7 + beam.a[2] * 0.4,
          0.4 + jitter * 0.5,
        );
      }
    }
    beamData.halo = makeIndexed(halo, idx, 9);
    beamData.glow = makeIndexed(glow, idx, 9);
    beamData.core = makeIndexed(core, idx, 9);
    beamData.motes = makeArray(motes, 8);

    const gt = [], gi = [], gls = [];
    for (const [key, rot] of world.rotations) {
      const [x, y, z] = key.split(',').map(Number);
      const id = world.get(x, y, z);
      if (id) addGizmo(gt, gi, gls, x, y, z, id, rot);
    }
    // A glowing impact flare wherever a real (non-sky) beam ends on stone or an optic.
    const flares = new Set();
    for (const beam of network.beams) {
      if (beam.sky) continue;
      const key = `${beam.b[0].toFixed(1)},${beam.b[1].toFixed(1)},${beam.b[2].toFixed(1)}`;
      if (flares.has(key)) continue;
      flares.add(key);
      addImpactFlare(gt, gi, gls, beam.b, SPECTRUM[beam.color].rgb, 0.2 + Math.min(0.12, beam.intensity * 0.08));
    }
    for (const r of world.receivers) addReceiverGlyph(gt, gi, gls, r, network.lit[r.color]);
    glowTris = makeIndexed(gt, gi, 7);
    glowLines = makeArray(gls, 7);

    const hv = [], hi = [], hl = [];
    for (const bridge of network.bridges) addBridgeBoxes(hv, hi, hl, bridge);
    hardlightData = makeIndexed(hv, hi, 7);
    hardlightLines = makeArray(hl, 7);
  }

  function disposeDyn(d) {
    if (!d) return;
    gl.deleteVertexArray(d.vao);
    gl.deleteBuffer(d.vbo);
    if (d.ibo) gl.deleteBuffer(d.ibo);
  }

  function addBeamQuads(out, idx, beam, widthScale, alphaScale = 1) {
    const a = beam.a, b = beam.b;
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    let sx, sy, sz;
    if (Math.abs(dy) > 0.9) { sx = 1; sy = 0; sz = 0; } else { sx = -dz; sy = 0; sz = dx; }
    let l = Math.hypot(sx, sy, sz) || 1;
    sx /= l; sy /= l; sz /= l;
    let tx = dy * sz - dz * sy, ty = dz * sx - dx * sz, tz = dx * sy - dy * sx;
    l = Math.hypot(tx, ty, tz) || 1;
    tx /= l; ty /= l; tz /= l;
    const w = beam.width * widthScale;
    const rgb = SPECTRUM[beam.color].rgb;
    const intens = Math.min(1, beam.intensity) * (widthScale < 0.8 ? 1.5 : 1) * alphaScale;
    for (const [ox, oy, oz] of [[sx * w, sy * w, sz * w], [tx * w, ty * w, tz * w]]) {
      const base = out.length / 9;
      out.push(
        a[0] - ox, a[1] - oy, a[2] - oz, rgb[0], rgb[1], rgb[2], intens * 0.75, 0, 0,
        a[0] + ox, a[1] + oy, a[2] + oz, rgb[0], rgb[1], rgb[2], intens * 0.75, 1, 0,
        b[0] + ox, b[1] + oy, b[2] + oz, rgb[0], rgb[1], rgb[2], intens * 0.45, 1, 1,
        b[0] - ox, b[1] - oy, b[2] - oz, rgb[0], rgb[1], rgb[2], intens * 0.45, 0, 1,
      );
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  function addGizmo(gt, gi, gls, x, y, z, id, rot) {
    const cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
    if (id === MIRROR) {
      const nRaw = MIRROR_NORMALS[rot % 12];
      const nl = Math.hypot(...nRaw) || 1;
      const n = nRaw.map((k) => k / nl);
      let u = Math.abs(n[1]) > 0.5 ? [1, 0, 0] : [0, 1, 0];
      let v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const ul = Math.hypot(...u) || 1, vl = Math.hypot(...v) || 1;
      u = u.map((k) => k / ul); v = v.map((k) => k / vl);
      const p = (su, sv, s) => [
        cx + u[0] * su * s + v[0] * sv * s + n[0] * 0.01,
        cy + u[1] * su * s + v[1] * sv * s + n[1] * 0.01,
        cz + u[2] * su * s + v[2] * sv * s + n[2] * 0.01,
      ];
      // A beveled mirror sheet: a wide cool pane, an inset bright crystal core, and a silver seam.
      const a = p(-1, -1, 0.62), b = p(1, -1, 0.62), c = p(1, 1, 0.62), d = p(-1, 1, 0.62);
      tri(gt, gi, a, b, c, [0.5, 0.94, 1.0], 0.42);
      tri(gt, gi, a, c, d, [0.3, 0.76, 1.0], 0.34);
      line(gls, a, b, [0.9, 1, 1], 0.9); line(gls, b, c, [0.9, 1, 1], 0.9);
      line(gls, c, d, [0.9, 1, 1], 0.9); line(gls, d, a, [0.9, 1, 1], 0.9);
      const ia = p(-1, -1, 0.44), ib = p(1, -1, 0.44), ic = p(1, 1, 0.44), id2 = p(-1, 1, 0.44);
      tri(gt, gi, ia, ib, ic, [0.92, 1.0, 1.0], 0.62);
      tri(gt, gi, ia, ic, id2, [0.62, 0.95, 1.0], 0.5);
      const seam = p(0, 0, 0.66);
      const arrow = [cx + n[0] * 0.6, cy + n[1] * 0.6, cz + n[2] * 0.6];
      line(gls, seam, arrow, [1, 0.95, 0.8], 0.95);
      line(gls, arrow, [arrow[0] - n[0] * 0.14 + u[0] * 0.09, arrow[1] - n[1] * 0.14 + u[1] * 0.09, arrow[2] - n[2] * 0.14 + u[2] * 0.09], [1, 0.95, 0.8], 0.95);
      line(gls, arrow, [arrow[0] - n[0] * 0.14 - u[0] * 0.09, arrow[1] - n[1] * 0.14 - u[1] * 0.09, arrow[2] - n[2] * 0.14 - u[2] * 0.09], [1, 0.95, 0.8], 0.95);
    } else if (id === PRISM) {
      const cols = [[0.3, 0.95, 1.0], [1.0, 0.55, 0.2], [0.8, 0.45, 1.0]];
      const top = [cx, cy + 0.68, cz], bottom = [cx, cy - 0.68, cz];
      const ring = [];
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        ring.push([cx + Math.cos(a) * 0.5, cy, cz + Math.sin(a) * 0.5]);
      }
      for (let i = 0; i < 4; i++) {
        tri(gt, gi, top, ring[i], ring[(i + 1) % 4], cols[i % 3], 0.5);
        tri(gt, gi, bottom, ring[i], ring[(i + 1) % 4], cols[(i + 1) % 3], 0.4);
      }
      for (let i = 0; i < 4; i++) {
        line(gls, top, ring[i], [0.82, 0.95, 1.0], 0.55);
        line(gls, bottom, ring[i], [0.82, 0.95, 1.0], 0.5);
        line(gls, top, ring[(i + 1) % 4], cols[i % 3], 0.85);
      }
      // A hot inner core: a smaller bipyramid inside the outer facets.
      const itop = [cx, cy + 0.36, cz], ibot = [cx, cy - 0.36, cz];
      const iring = ring.map((p) => [cx + (p[0] - cx) * 0.52, cy, cz + (p[2] - cz) * 0.52]);
      for (let i = 0; i < 4; i++) {
        tri(gt, gi, itop, iring[i], iring[(i + 1) % 4], [0.96, 0.98, 1.0], 0.9);
        tri(gt, gi, ibot, iring[i], iring[(i + 1) % 4], [1.0, 0.8, 0.95], 0.7);
      }
    } else if (id === LENS) {
      for (const plane of [0, 1]) {
        for (let i = 0; i < 24; i++) {
          const a0 = (i / 24) * Math.PI * 2, a1 = ((i + 1) / 24) * Math.PI * 2;
          const r = 0.56;
          const p0 = plane === 0 ? [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cz] : [cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r];
          const p1 = plane === 0 ? [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, cz] : [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r];
          line(gls, p0, p1, [0.55, 1.0, 0.88], 0.7);
        }
      }
      tri(gt, gi, [cx, cy + 0.25, cz], [cx - 0.22, cy - 0.2, cz], [cx + 0.22, cy - 0.2, cz], [0.7, 1, 0.95], 0.5);
    } else if (id === RESONATOR) {
      const s = 0.4;
      for (const [ox, oy, oz] of CORNERS) {
        const p = [cx + ox * s, cy + oy * s, cz + oz * s];
        if (ox < 0) line(gls, p, [p[0] + 2 * s, p[1], p[2]], [1.0, 0.55, 0.9], 0.75);
        if (oy < 0) line(gls, p, [p[0], p[1] + 2 * s, p[2]], [1.0, 0.55, 0.9], 0.75);
        if (oz < 0) line(gls, p, [p[0], p[1], p[2] + 2 * s], [1.0, 0.55, 0.9], 0.75);
      }
      const top = [cx, cy + 0.35, cz], bottom = [cx, cy - 0.35, cz];
      const ring = [[cx - 0.3, cy, cz], [cx, cy, cz + 0.3], [cx + 0.3, cy, cz], [cx, cy, cz - 0.3]];
      for (let i = 0; i < 4; i++) {
        tri(gt, gi, top, ring[i], ring[(i + 1) % 4], [1, 0.4, 0.85], 0.5);
        tri(gt, gi, bottom, ring[i], ring[(i + 1) % 4], [1, 0.85, 0.95], 0.36);
      }
    }
  }

  function addReceiverGlyph(gt, gi, gls, r, active) {
    const cx = r.x + 0.5, cy = r.y + 0.5, cz = r.z + 1.35;
    const col = SPECTRUM[r.color].rgb;
    const pulse = active ? 1.0 : 0.35;
    const size = active ? 0.34 : 0.27;
    for (let i = 0; i < 4; i++) {
      const a0 = (i / 4) * Math.PI * 2 + Math.PI / 4, a1 = a0 + Math.PI / 2;
      const p0 = [cx + Math.cos(a0) * size, cy + Math.sin(a0) * size, cz];
      const p1 = [cx + Math.cos(a1) * size, cy + Math.sin(a1) * size, cz];
      line(gls, p0, p1, col, pulse);
      if (!active) line(gls, p0, [cx, cy, cz], col, pulse * 0.4);
    }
    if (active) tri(gt, gi, [cx, cy + size, cz], [cx - size, cy, cz], [cx + size, cy, cz], col, 0.55);
  }

  function addBridgeBoxes(out, idx, lines, bridge) {
    // A saturated cyan body with near-white grid seams: maximum separation from the warm canyon.
    const col = SPECTRUM.cyan.rgb;
    const edge = [0.62, 1.0, 1.0];
    for (const [x, y, z] of bridge.cells) {
      const s = 0.5;
      const c = [x + 0.5, y + 0.5, z + 0.5];
      for (const face of CUBE_FACES) {
        const base = out.length / 7;
        for (const [ox, oy, oz] of face.corners) {
          out.push(c[0] + ox * s, c[1] + oy * s, c[2] + oz * s, col[0], col[1], col[2], 0.42);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
      // A bright per-cell energy grid so the walkway reads as constructed light, not glass.
      const top = y + 1.004;
      const e = 0.5;
      const corners = [
        [x + 0.5 - e, top, z + 0.5 - e], [x + 0.5 + e, top, z + 0.5 - e],
        [x + 0.5 + e, top, z + 0.5 + e], [x + 0.5 - e, top, z + 0.5 + e],
      ];
      for (let i = 0; i < 4; i++) line(lines, corners[i], corners[(i + 1) % 4], edge, 1.0);
      line(lines, [c[0] - e, top, c[2]], [c[0] + e, top, c[2]], [1, 1, 1], 0.62);
      line(lines, [c[0], top, c[2] - e], [c[0], top, c[2] + e], [1, 1, 1], 0.62);
      for (const [ox, oz] of [[-e, -e], [e, -e], [e, e], [-e, e]]) {
        line(lines, [c[0] + ox, y + 0.06, c[2] + oz], [c[0] + ox, top, c[2] + oz], col, 0.6);
      }
    }
  }

  function addImpactFlare(gt, gi, gls, p, col, scale) {
    const top = [p[0], p[1] + scale, p[2]], bot = [p[0], p[1] - scale, p[2]];
    const ring = [
      [p[0] + scale * 0.7, p[1], p[2]], [p[0], p[1], p[2] + scale * 0.7],
      [p[0] - scale * 0.7, p[1], p[2]], [p[0], p[1], p[2] - scale * 0.7],
    ];
    for (let i = 0; i < 4; i++) {
      tri(gt, gi, top, ring[i], ring[(i + 1) % 4], col, 0.55);
      tri(gt, gi, bot, ring[i], ring[(i + 1) % 4], col, 0.45);
      tri(gt, gi, p, ring[i], ring[(i + 1) % 4], [1, 1, 1], 0.16);
    }
    for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
      line(gls, [p[0] - axis[0] * scale * 1.7, p[1] - axis[1] * scale * 1.7, p[2] - axis[2] * scale * 1.7],
        [p[0] + axis[0] * scale * 1.7, p[1] + axis[1] * scale * 1.7, p[2] + axis[2] * scale * 1.7], [1, 1, 1], 0.4);
    }
  }

  function addTargetOverlay(tris, triIdx, lines, target, camera) {
    const hit = target.hit;
    const gold = [1, 0.8, 0.38];
    // 1. A crisp, face-hugging highlight on the voxel under the crosshair.
    if (hit && (hit.nx || hit.ny || hit.nz)) {
      const n = [hit.nx, hit.ny, hit.nz];
      const a = Math.abs(n[0]) ? [0, 1, 0] : [1, 0, 0];
      const b = Math.abs(n[2]) ? [0, 1, 0] : [0, 0, 1];
      const c = [hit.x + 0.5 + n[0] * 0.503, hit.y + 0.5 + n[1] * 0.503, hit.z + 0.5 + n[2] * 0.503];
      const corner = (sa, sb) => [
        c[0] + a[0] * sa * 0.502 + b[0] * sb * 0.502,
        c[1] + a[1] * sa * 0.502 + b[1] * sb * 0.502,
        c[2] + a[2] * sa * 0.502 + b[2] * sb * 0.502,
      ];
      const q = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
      tri(tris, triIdx, q[0], q[1], q[2], gold, 0.24);
      tri(tris, triIdx, q[0], q[2], q[3], gold, 0.16);
      const border = (scale, color, alpha) => {
        const r = [corner(-scale * 2, -scale * 2), corner(scale * 2, -scale * 2), corner(scale * 2, scale * 2), corner(-scale * 2, scale * 2)];
        for (let i = 0; i < 4; i++) line(lines, r[i], r[(i + 1) % 4], color, alpha);
      };
      border(0.534, [0, 0, 0], 0.5);
      for (const scale of [0.502, 0.478, 0.454]) border(scale, gold, 0.95);
      // A dark under-shell plus bright cages keeps the targeted voxel legible on any ground.
      for (const e of [0.03, 0.042]) outlineCube(lines, hit.x, hit.y, hit.z, e, [0, 0, 0], 0.42);
      for (const e of [0.004, 0.018]) outlineCube(lines, hit.x, hit.y, hit.z, e, gold, 0.5);
    }

    // 2. Placement ghost: a dim solid volume with bright edges, plus direction arrows for optics.
    const place = target;
    if (!place || place.x === undefined) return;
    const col = place.valid ? (PLACE_TINTS[place.id] ?? [1, 0.86, 0.5]) : [1, 0.26, 0.2];
    const gx = place.x + 0.5, gy = place.y + 0.5, gz = place.z + 0.5;
    const s = 0.5;
    for (const face of CUBE_FACES) {
      const b = tris.length / 7;
      for (const [ox, oy, oz] of face.corners) {
        tris.push(gx + ox * s, gy + oy * s, gz + oz * s, col[0], col[1], col[2], place.valid ? 0.16 : 0.2);
      }
      triIdx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    for (const e of [0.03, 0.042]) outlineCube(lines, place.x, place.y, place.z, e, [0, 0, 0], 0.42);
    for (const e of [0.004, 0.014, 0.026]) outlineCube(lines, place.x, place.y, place.z, e, col, place.valid ? 0.95 : 1.0);
    if (!place.valid) return;

    const view = directionFromAngles(camera.yaw, camera.pitch);
    const arrows = [];
    if (place.id === MIRROR) {
      const nRaw = MIRROR_NORMALS[place.rot % 12];
      const nl = Math.hypot(...nRaw) || 1;
      const n = nRaw.map((k) => k / nl);
      // Show where the falling sun would bounce: the arrow stays above ground where players can read it.
      arrows.push({ dir: reflect([0, -1, 0], place.rot), color: [1, 0.94, 0.7], len: 1.02 });
      let u = Math.abs(n[1]) > 0.5 ? [1, 0, 0] : [0, 1, 0];
      const ul = Math.hypot(...u) || 1;
      u = u.map((k) => k / ul);
      const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const planePt = (su, sv) => [gx + u[0] * su * 0.5 + v[0] * sv * 0.5, gy + u[1] * su * 0.5 + v[1] * sv * 0.5, gz + u[2] * su * 0.5 + v[2] * sv * 0.5];
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        line(lines, planePt(su, sv), planePt(-su, -sv), [0.85, 0.98, 1.0], 0.45);
      }
    } else if (place.id === PRISM) {
      const snap = view.map((v) => (Math.abs(v) > 0.5 ? Math.sign(v) : 0));
      if (!snap[0] && !snap[1] && !snap[2]) snap[2] = 1;
      for (const out of prismOutputs(snap, place.rot)) {
        arrows.push({ dir: out.dir, color: SPECTRUM[out.color].rgb, len: 0.92 });
      }
    } else if (place.id === RESONATOR) {
      arrows.push({ dir: resonatorFacing(place.rot), color: [1, 0.55, 0.9], len: 0.95 });
    } else if (place.id === LENS) {
      arrows.push({ dir: view, color: [0.55, 1.0, 0.88], len: 0.8 });
    }
    for (const a of arrows) addArrow(lines, [gx, gy, gz], a.dir, a.len, a.color);
  }

  function outlineCube(lines, x, y, z, e, color, alpha) {
    const p = [
      [x - e, y - e, z - e], [x + 1 + e, y - e, z - e],
      [x + 1 + e, y - e, z + 1 + e], [x - e, y - e, z + 1 + e],
      [x - e, y + 1 + e, z - e], [x + 1 + e, y + 1 + e, z - e],
      [x + 1 + e, y + 1 + e, z + 1 + e], [x - e, y + 1 + e, z + 1 + e],
    ];
    for (const [i, j] of CUBE_EDGES) line(lines, p[i], p[j], color, alpha);
  }

  function addArrow(lines, from, dir, length, color) {
    const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const d = [dir[0] / l, dir[1] / l, dir[2] / l];
    const end = [from[0] + d[0] * length, from[1] + d[1] * length, from[2] + d[2] * length];
    line(lines, from, end, color, 1);
    let side = Math.abs(d[1]) > 0.7 ? [1, 0, 0] : [0, 1, 0];
    const sl = Math.hypot(...side) || 1;
    side = side.map((k) => k / sl);
    const other = [d[1] * side[2] - d[2] * side[1], d[2] * side[0] - d[0] * side[2], d[0] * side[1] - d[1] * side[0]];
    const back = 0.15, spread = 0.09;
    line(lines, end, [end[0] - d[0] * back + side[0] * spread, end[1] - d[1] * back + side[1] * spread, end[2] - d[2] * back + side[2] * spread], color, 1);
    line(lines, end, [end[0] - d[0] * back + other[0] * spread, end[1] - d[1] * back + other[1] * spread, end[2] - d[2] * back + other[2] * spread], color, 1);
  }

  function makeViewmodel() {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, 24 * 14 * 4, gl.DYNAMIC_DRAW);
    const bytes = 14 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, bytes, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, bytes, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, bytes, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, bytes, 32);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 3, gl.FLOAT, false, bytes, 36);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 1, gl.FLOAT, false, bytes, 48);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 1, gl.FLOAT, false, bytes, 52);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    const idx = new Uint32Array(36);
    for (let f = 0; f < 6; f++) {
      const b = f * 4;
      idx.set([b, b + 1, b + 2, b, b + 2, b + 3], f * 6);
    }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vbo, data: new Float32Array(24 * 14) };
  }

  function drawViewmodel(held, camera, viewProj, eclipse) {
    const def = BLOCKS[held.id];
    if (!def) return;
    const f = directionFromAngles(camera.yaw, camera.pitch);
    let r = [-Math.cos(camera.yaw), 0, Math.sin(camera.yaw)];
    const rl = Math.hypot(...r) || 1;
    r = r.map((k) => k / rl);
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const ul = Math.hypot(...u) || 1;
    const up = u.map((k) => k / ul);
    // Hold the block at a three-quarter angle so three shaded faces read, not one flat square.
    const yaw = 0.52, pitch = 0.24;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const ax = [r[0] * cy - f[0] * sy, r[1] * cy - f[1] * sy, r[2] * cy - f[2] * sy];
    const z0 = [r[0] * sy + f[0] * cy, r[1] * sy + f[1] * cy, r[2] * sy + f[2] * cy];
    const ay = [up[0] * cp - z0[0] * sp, up[1] * cp - z0[1] * sp, up[2] * cp - z0[2] * sp];
    const az = [up[0] * sp + z0[0] * cp, up[1] * sp + z0[1] * cp, up[2] * sp + z0[2] * cp];
    const swing = held.swing ?? 0;
    const angle = Math.sin(swing * Math.PI) * 0.9;
    const bob = Math.sin(held.bobPhase ?? 0) * 0.012 + (held.sprint ? 0.006 : 0);
    const drop = Math.sin(swing * Math.PI) * 0.1;
    const base = [
      camera.pos[0] + f[0] * 0.62 + r[0] * 0.325 - up[0] * (0.215 - bob) - up[0] * drop,
      camera.pos[1] + f[1] * 0.62 + r[1] * 0.325 - up[1] * (0.215 - bob) - up[1] * drop,
      camera.pos[2] + f[2] * 0.62 + r[2] * 0.325 - up[2] * (0.215 - bob) - up[2] * drop,
    ];
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const scale = 0.072;
    const data = viewmodel.data;
    data.fill(0);
    const glow = def.glow ?? null;
    const light = glow ? [glow[0] * 0.62, glow[1] * 0.62, glow[2] * 0.62] : [0.32, 0.29, 0.35];
    for (let fi = 0; fi < 6; fi++) {
      const tile = fi === 4 ? def.faces[0] : fi === 5 ? def.faces[2] : def.faces[1];
      const fn = FACE_NORMALS[fi];
      const rn0 = fn[1] * ca - fn[2] * sa;
      const rz0 = fn[1] * sa + fn[2] * ca;
      const n = [
        ax[0] * fn[0] + ay[0] * rn0 + az[0] * rz0,
        ax[1] * fn[0] + ay[1] * rn0 + az[1] * rz0,
        ax[2] * fn[0] + ay[2] * rn0 + az[2] * rz0,
      ];
      const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
      CUBE_FACES[fi].corners.forEach((corner, vi) => {
        const lx = corner[0] * scale, ly = corner[1] * scale, lz = corner[2] * scale;
        const ry = ly * ca - lz * sa, rz2 = ly * sa + lz * ca;
        const o = (fi * 4 + vi) * 14;
        data[o] = base[0] + ax[0] * lx + ay[0] * ry + az[0] * rz2;
        data[o + 1] = base[1] + ax[1] * lx + ay[1] * ry + az[1] * rz2;
        data[o + 2] = base[2] + ax[2] * lx + ay[2] * ry + az[2] * rz2;
        data[o + 3] = n[0]; data[o + 4] = n[1]; data[o + 5] = n[2];
        const uv = tileUV(tile, uvs[vi][0], uvs[vi][1]);
        data[o + 6] = uv[0]; data[o + 7] = uv[1];
        data[o + 8] = 2.4;
        data[o + 9] = light[0]; data[o + 10] = light[1]; data[o + 11] = light[2];
        data[o + 12] = 0.7;
        data[o + 13] = glow ? 0.1 : 0.0;
      });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.main.fbo);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.useProgram(programs.terrain.program);
    const T = programs.terrain.u;
    gl.uniformMatrix4fv(T.uViewProj, false, viewProj);
    gl.uniform3fv(T.uCamPos, camera.pos);
    gl.uniform3fv(T.uFogColor, [0, 0, 0]);
    gl.uniform3fv(T.uSunDir, [0.3, 0.8, 0.4]);
    gl.uniform1f(T.uTime, performance.now() / 1000);
    gl.uniform1f(T.uEclipse, eclipse);
    gl.uniform1f(T.uWater, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.uniform1i(T.uAtlas, 0);
    gl.bindVertexArray(viewmodel.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, viewmodel.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.CULL_FACE);
  }

  function setupAttribs(stride) {
    const bytes = stride * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, bytes, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, bytes, 12);
    if (stride >= 8) {
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, bytes, 24);
      if (stride === 9) { gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, bytes, 32); }
    } else {
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, bytes, 24);
    }
  }

  function makeIndexed(verts, idx, stride) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    setupAttribs(stride);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vbo, ibo, count: idx.length };
  }

  function makeArray(verts, stride) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    setupAttribs(stride);
    gl.bindVertexArray(null);
    return { vao, vbo, count: verts.length / stride };
  }

  function resize() {
    const scale = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor(canvas.clientWidth * scale));
    const h = Math.max(1, Math.floor(canvas.clientHeight * scale));
    if (w === width && h === height && scene) return;
    width = w; height = h; dpr = scale;
    canvas.width = w; canvas.height = h;
    if (scene) destroyTargets();
    scene = createTargets(width, height, extFloat);
  }

  function createTargets(w, h, floatOK) {
    const fmt = floatOK ? gl.RGBA16F : gl.RGBA8;
    const type = floatOK ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const main = makeTarget(w, h, fmt, type, true);
    const hw = Math.max(1, Math.floor(w / 2)), hh = Math.max(1, Math.floor(h / 2));
    return {
      main,
      bright: makeTarget(hw, hh, fmt, type, false),
      blurA: makeTarget(hw, hh, fmt, type, false),
      blurB: makeTarget(hw, hh, fmt, type, false),
      hw, hh, fmt, type,
    };
  }

  function makeTarget(w, h, fmt, type, depth) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let rb = null;
    if (depth) {
      rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete ' + status);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, rb, w, h };
  }

  function destroyTargets() {
    for (const t of [scene.main, scene.bright, scene.blurA, scene.blurB]) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
      if (t.rb) gl.deleteRenderbuffer(t.rb);
    }
    scene = null;
  }

  function fullscreen() {
    gl.bindVertexArray(fullVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  let lastRender = null;

  function render(frame) {
    const { world, camera, time, eclipse, network, overlay, target, held, selection, particles } = frame;
    lastRender = {
      held: held?.id ?? null,
      target: Boolean(target && target.valid),
      targetCell: target ? [target.x, target.y, target.z] : null,
      overlay: Boolean(overlay),
    };
    resize();
    const { viewProj, dir } = viewProjection(camera.pos, camera.yaw, camera.pitch, camera.fov ?? 1.22, width / height);
    const invVP = invert(viewProj);
    const planes = frustumPlanes(viewProj);
    const fog = [0.20 + eclipse * -0.08, 0.14, 0.26];

    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.main.fbo);
    gl.viewport(0, 0, width, height);
    gl.clearColor(fog[0], fog[1], fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);

    // Sky.
    gl.useProgram(programs.sky.program);
    gl.uniformMatrix4fv(programs.sky.u.uInvViewProj, false, invVP);
    gl.uniform3fv(programs.sky.u.uCamPos, camera.pos);
    gl.uniform1f(programs.sky.u.uTime, time);
    gl.uniform1f(programs.sky.u.uEclipse, eclipse);
    fullscreen();

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);

    // Terrain.
    gl.useProgram(programs.terrain.program);
    const T = programs.terrain.u;
    gl.uniformMatrix4fv(T.uViewProj, false, viewProj);
    gl.uniform3fv(T.uCamPos, camera.pos);
    gl.uniform3fv(T.uFogColor, fog);
    gl.uniform3fv(T.uSunDir, [0.25, 0.32, 0.91]);
    gl.uniform1f(T.uTime, time);
    gl.uniform1f(T.uEclipse, eclipse);
    gl.uniform1f(T.uWater, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.uniform1i(T.uAtlas, 0);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    for (const [key, gpu] of chunks) {
      const [cx, cy, cz] = key.split(',').map(Number);
      const min = [cx * CHUNK, cy * CHUNK, cz * CHUNK];
      const max = [min[0] + CHUNK, min[1] + CHUNK, min[2] + CHUNK];
      if (!boxInFrustum(planes, min, max)) continue;
      if (!gpu.opaque.count) continue;
      gl.bindVertexArray(gpu.opaque.vao);
      gl.drawElements(gl.TRIANGLES, gpu.opaque.count, gl.UNSIGNED_INT, 0);
    }

    // Water.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.uniform1f(T.uWater, 1);
    for (const [key, gpu] of chunks) {
      if (!gpu.water.count) continue;
      const [cx, cy, cz] = key.split(',').map(Number);
      const min = [cx * CHUNK, cy * CHUNK, cz * CHUNK];
      if (!boxInFrustum(planes, min, [min[0] + CHUNK, min[1] + CHUNK, min[2] + CHUNK])) continue;
      gl.bindVertexArray(gpu.water.vao);
      gl.drawElements(gl.TRIANGLES, gpu.water.count, gl.UNSIGNED_INT, 0);
    }

    // Hard-light bridges.
    gl.useProgram(programs.glow.program);
    const G = programs.glow.u;
    gl.uniformMatrix4fv(G.uViewProj, false, viewProj);
    gl.uniform3fv(G.uCamPos, camera.pos);
    gl.uniform1f(G.uTime, time);
    gl.uniform1f(G.uMode, 1);
    gl.uniform1f(G.uPulse, 0.82 + Math.sin(time * 2) * 0.1);
    if (hardlightData && hardlightData.count) {
      gl.bindVertexArray(hardlightData.vao);
      gl.drawElements(gl.TRIANGLES, hardlightData.count, gl.UNSIGNED_INT, 0);
    }
    gl.blendFunc(gl.ONE, gl.ONE);
    if (hardlightLines && hardlightLines.count) {
      gl.bindVertexArray(hardlightLines.vao);
      gl.drawArrays(gl.LINES, 0, hardlightLines.count);
    }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // Optical gizmos.
    gl.uniform1f(G.uMode, 0);
    if (glowTris && glowTris.count) {
      gl.bindVertexArray(glowTris.vao);
      gl.drawElements(gl.TRIANGLES, glowTris.count, gl.UNSIGNED_INT, 0);
    }
    if (glowLines && glowLines.count) {
      gl.bindVertexArray(glowLines.vao);
      gl.drawArrays(gl.LINES, 0, glowLines.count);
    }

    // Beams, additive and depth-tested but not depth-writing.
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(programs.beam.program);
    const B = programs.beam.u;
    gl.uniformMatrix4fv(B.uViewProj, false, viewProj);
    gl.uniform3fv(B.uCamPos, camera.pos);
    gl.uniform1f(B.uTime, time);
    gl.uniform1f(B.uCore, 0);
    if (beamData.halo && beamData.halo.count) {
      gl.bindVertexArray(beamData.halo.vao);
      gl.drawElements(gl.TRIANGLES, beamData.halo.count, gl.UNSIGNED_INT, 0);
    }
    if (beamData.glow && beamData.glow.count) {
      gl.bindVertexArray(beamData.glow.vao);
      gl.drawElements(gl.TRIANGLES, beamData.glow.count, gl.UNSIGNED_INT, 0);
    }
    gl.uniform1f(B.uCore, 1);
    if (beamData.core && beamData.core.count) {
      gl.bindVertexArray(beamData.core.vao);
      gl.drawElements(gl.TRIANGLES, beamData.core.count, gl.UNSIGNED_INT, 0);
    }
    gl.useProgram(programs.particle.program);
    const P = programs.particle.u;
    gl.uniformMatrix4fv(P.uViewProj, false, viewProj);
    gl.uniform3fv(P.uCamPos, camera.pos);
    gl.uniform1f(P.uTime, time);
    gl.uniform1f(P.uMotes, 1);
    if (beamData.motes && beamData.motes.count) {
      gl.bindVertexArray(beamData.motes.vao);
      gl.drawArrays(gl.POINTS, 0, beamData.motes.count);
    }
    if (particles && particles.length) {
      const data = [];
      for (const p of particles) {
        data.push(p.x, p.y, p.z, p.color[0], p.color[1], p.color[2], p.phase ?? 0, p.life / p.maxLife);
      }
      const dyn = makeArray(data, 8);
      gl.uniform1f(P.uMotes, 0);
      gl.bindVertexArray(dyn.vao);
      gl.drawArrays(gl.POINTS, 0, dyn.count);
      gl.deleteVertexArray(dyn.vao);
      gl.deleteBuffer(dyn.vbo);
    }

    // Targeted face, placement ghost, direction arrows and mining cracks.
    if (target || selection) {
      gl.useProgram(programs.glow.program);
      gl.uniformMatrix4fv(G.uViewProj, false, viewProj);
      gl.uniform3fv(G.uCamPos, camera.pos);
      gl.uniform1f(G.uTime, time);
      gl.uniform1f(G.uMode, 0);
      gl.uniform1f(G.uPulse, 1.0);
      const trisOut = [], idxOut = [], linesOut = [];
      if (target) addTargetOverlay(trisOut, idxOut, linesOut, target, camera);
      if (selection) selectionLines(linesOut, selection);
      gl.depthMask(false);
      if (trisOut.length) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const dyn = makeIndexed(trisOut, idxOut, 7);
        gl.bindVertexArray(dyn.vao);
        gl.drawElements(gl.TRIANGLES, dyn.count, gl.UNSIGNED_INT, 0);
        gl.deleteVertexArray(dyn.vao);
        gl.deleteBuffer(dyn.vbo);
        gl.deleteBuffer(dyn.ibo);
      }
      if (linesOut.length) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const dyn = makeArray(linesOut, 7);
        gl.bindVertexArray(dyn.vao);
        gl.drawArrays(gl.LINES, 0, dyn.count);
        gl.deleteVertexArray(dyn.vao);
        gl.deleteBuffer(dyn.vbo);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // First-person held block, drawn last in its own depth slice so it never clips the world.
    if (held && held.id) drawViewmodel(held, camera, viewProj, eclipse);

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Bloom: bright pass, separable blur, composite.
    gl.useProgram(programs.bright.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.bright.fbo);
    gl.viewport(0, 0, scene.hw, scene.hh);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.main.tex);
    gl.uniform1i(programs.bright.u.uTex, 0);
    gl.uniform1f(programs.bright.u.uThreshold, 0.95);
    gl.disable(gl.DEPTH_TEST);
    fullscreen();

    gl.useProgram(programs.blur.program);
    const bl = programs.blur.u;
    gl.uniform1i(bl.uTex, 0);
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.blurA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, scene.bright.tex);
      gl.uniform2f(bl.uDir, 1 / scene.hw, 0);
      gl.uniform1f(bl.uRadius, 1.4);
      fullscreen();
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.blurB.fbo);
      gl.bindTexture(gl.TEXTURE_2D, scene.blurA.tex);
      gl.uniform2f(bl.uDir, 0, 1 / scene.hh);
      gl.uniform1f(bl.uRadius, 1.4);
      fullscreen();
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.bright.fbo);
      gl.bindTexture(gl.TEXTURE_2D, scene.blurB.tex);
      gl.uniform2f(bl.uDir, 1 / scene.hw, 0);
      gl.uniform1f(bl.uRadius, 2.4);
      fullscreen();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.blurA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, scene.bright.tex);
    gl.uniform2f(bl.uDir, 0, 1 / scene.hh);
    gl.uniform1f(bl.uRadius, 2.4);
    fullscreen();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(programs.composite.program);
    const C = programs.composite.u;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.main.tex);
    gl.uniform1i(C.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, scene.blurA.tex);
    gl.uniform1i(C.uBloom, 1);
    gl.uniform1f(C.uBloomAmt, 0.38);
    gl.uniform1f(C.uTime, time);
    gl.uniform1f(C.uEclipse, eclipse);
    gl.uniform1f(C.uFlash, frame.flash ?? 0);
    fullscreen();
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST);
    void lastNetwork;
  }

  return {
    gl,
    updateChunks,
    setNetwork,
    render,
    resize,
    get size() { return [width, height]; },
    get stats() {
      let nonEmpty = 0, water = 0, tris = 0;
      for (const g of chunks.values()) { if (g.opaque.count) nonEmpty++; if (g.water.count) water++; tris += g.opaque.count / 3; }
      return { chunks: chunks.size, nonEmpty, water, tris: Math.round(tris) };
    },
    _scene: () => scene,
    getDebug: () => lastRender,
  };
}

const CORNERS = [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]];

function tri(out, idx, a, b, c, color, alpha) {
  const base = out.length / 7;
  for (const p of [a, b, c]) out.push(p[0], p[1], p[2], color[0], color[1], color[2], alpha);
  idx.push(base, base + 1, base + 2);
}
function line(out, a, b, color, alpha) {
  for (const p of [a, b]) out.push(p[0], p[1], p[2], color[0], color[1], color[2], alpha);
}

const PLACE_TINTS = {
  [MIRROR]: [0.22, 0.92, 1.0],
  [PRISM]: [0.78, 0.45, 1.0],
  [LENS]: [0.34, 1.0, 0.72],
  [RESONATOR]: [1.0, 0.3, 0.72],
};

const CUBE_EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const FACE_NORMALS = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];

const CUBE_FACES = [
  { corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { corners: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  { corners: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
  { corners: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { corners: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { corners: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
];

function selectionLines(out, sel) {
  const x = sel.x, y = sel.y, z = sel.z;
  const e = 0.006;
  const col = [1, 0.92, 0.68];
  const a = 0.55 + sel.progress * 0.4;
  const p = [
    [x - e, y - e, z - e], [x + 1 + e, y - e, z - e], [x + 1 + e, y - e, z + 1 + e], [x - e, y - e, z + 1 + e],
    [x - e, y + 1 + e, z - e], [x + 1 + e, y + 1 + e, z - e], [x + 1 + e, y + 1 + e, z + 1 + e], [x - e, y + 1 + e, z + 1 + e],
  ];
  for (const [i, j] of CUBE_EDGES) line(out, p[i], p[j], col, a);
  if (sel.progress > 0.05) {
    for (const face of CUBE_FACES) {
      const c = face.corners;
      const mid = [0, 1, 2].map((k) => (c[0][k] + c[2][k]) / 2);
      const scale = 0.5 - sel.progress * 0.3;
      for (let i = 0; i < 4; i++) {
        const q = [0, 1, 2].map((k) => mid[k] + (c[i][k] - mid[k]) * scale);
        const q2 = [0, 1, 2].map((k) => mid[k] + (c[(i + 1) % 4][k] - mid[k]) * scale);
        if (i % 2 === 0) line(out, [x + mid[0] + 0.5, y + mid[1] + 0.5, z + mid[2] + 0.5], [x + q[0] + 0.5, y + q[1] + 0.5, z + q[2] + 0.5], [1, 0.55, 0.35], a);
        void q2;
      }
    }
  }
}

// ---------- shading programs ----------

const FULL_VERT = `#version 300 es
precision highp float;
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const TERRAIN_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
layout(location=3) in float aAO;
layout(location=4) in vec3 aLight;
layout(location=5) in float aSky;
layout(location=6) in float aEmissive;
uniform mat4 uViewProj;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uWater;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUV;
out vec3 vLight;
out float vSky;
out float vEmissive;
void main() {
  vec3 world = aPos;
  gl_Position = uViewProj * vec4(world, 1.0);
  vWorld = world;
  vNormal = aNormal;
  vUV = aUV;
  float ao = mix(0.38, 1.0, aAO / 3.0);
  float sky = aSky;
  float face = 0.78 + max(dot(aNormal, normalize(vec3(0.2, 0.9, 0.35))), 0.0) * 0.26;
  vec3 ambient = mix(vec3(0.055, 0.065, 0.14), vec3(0.34, 0.33, 0.52), pow(sky, 1.5));
  vec3 sun = vec3(1.0, 0.48, 0.26) * max(dot(aNormal, uSunDir), 0.0) * 0.46 * sky;
  vec3 light = ambient * face + sun + aLight * 1.9;
  if (uWater > 0.5) {
    vUV = aUV + vec2(sin(world.x * 0.35 + uTime * 0.45) * 0.008, cos(world.z * 0.4 - uTime * 0.3) * 0.006);
    light += vec3(0.12, 0.2, 0.25) * sky;
  }
  vLight = light * ao;
  vSky = sky;
  vEmissive = aEmissive;
}`;

const TERRAIN_FRAG = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUV;
in vec3 vLight;
in float vSky;
in float vEmissive;
uniform sampler2D uAtlas;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
uniform float uWater;
uniform float uTime;
uniform float uEclipse;
out vec4 outColor;
void main() {
  vec4 tex = texture(uAtlas, vUV);
  vec3 base = pow(tex.rgb, vec3(1.0)) * 1.06;
  vec3 color = base * vLight * 1.4;
  color += base * vEmissive * vec3(2.1, 1.85, 1.5);
  float dist = length(vWorld - uCamPos);
  float fog = smoothstep(60.0, 156.0, dist) * mix(0.3, 0.92, vSky);
  color = mix(color, uFogColor * (0.45 + 0.55 * vSky), fog);
  float alpha = 1.0;
  if (uWater > 0.5) {
    vec3 viewDir = normalize(uCamPos - vWorld);
    float fres = pow(1.0 - max(dot(vNormal, viewDir), 0.0), 2.0);
    color += vec3(0.45, 0.75, 0.85) * fres * 0.35;
    color += vec3(1.0, 0.55, 0.3) * pow(max(dot(reflect(-viewDir, vNormal), normalize(vec3(0.3, 0.4, 0.86))), 0.0), 24.0) * 0.4;
    alpha = 0.76;
  }
  outColor = vec4(color, alpha);
}`;

const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 vUV;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uEclipse;
out vec4 outColor;
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 ndc = vUV * 2.0 - 1.0;
  vec4 far = uInvViewProj * vec4(ndc, 1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - uCamPos);
  float h = dir.y;
  vec3 zenith = vec3(0.035, 0.045, 0.135);
  vec3 mid = vec3(0.20, 0.14, 0.36);
  vec3 horizon = vec3(0.94, 0.36, 0.33);
  vec3 col = mix(horizon, mid, smoothstep(-0.02, 0.30, h));
  col = mix(col, zenith, smoothstep(0.24, 0.85, h));
  col += vec3(0.95, 0.30, 0.12) * exp(-abs(h) * 11.0) * 0.42;
  vec3 sunDir = normalize(vec3(-0.34, 0.115, -1.0));
  float sd = max(dot(dir, sunDir), 0.0);
  col += vec3(1.0, 0.82, 0.52) * pow(sd, 460.0) * 4.2;
  col += vec3(1.0, 0.62, 0.3) * pow(sd, 26.0) * 0.45;
  col += vec3(0.95, 0.35, 0.18) * pow(sd, 6.0) * 0.22;
  // Stars, only well above the horizon and dimmed by the sun's glow.
  if (h > 0.02) {
    vec3 q = dir * 220.0;
    vec2 cell = floor(q.xz / (1.0 + q.y * 0.2));
    float star = hash21(cell + floor(dir.y * 90.0));
    float twinkle = 0.55 + 0.45 * sin(uTime * 1.7 + star * 30.0);
    col += vec3(0.85, 0.9, 1.0) * step(0.9975, star) * twinkle * smoothstep(0.02, 0.25, h) * 1.5;
  }
  // Layered mountain silhouettes behind the world's edge. Every azimuth-dependent noise sample
  // is taken on the unit circle, so the ridge, aurora and haze meet themselves exactly at the
  // +/-PI wrap and the 360-degree horizon has no vertical seam.
  float ang = atan(dir.x, dir.z);
  vec2 circ = vec2(cos(ang), sin(ang));
  // A faint prismatic aurora, echoing the optical theme.
  float band = exp(-pow((h - 0.30 + 0.045 * sin(ang * 2.6 + uTime * 0.04)) * 7.0, 2.0));
  float weave = 0.45 + 0.55 * noise2(circ * 5.0 + vec2(uTime * 0.05, h * 9.0));
  col += mix(vec3(0.18, 0.55, 0.75), vec3(0.55, 0.28, 0.8), 0.5 + 0.5 * sin(ang * 3.0)) * band * weave * 0.16;
  float ridge = 0.06 + noise2(circ * 3.0 + vec2(4.0, 1.0)) * 0.055;
  float farRidge = 0.035 + noise2(circ * 2.2 + vec2(0.0, 8.0)) * 0.06;
  col = mix(col, vec3(0.16, 0.10, 0.22), smoothstep(ridge + 0.005, ridge - 0.01, h));
  col = mix(col, vec3(0.085, 0.06, 0.14), smoothstep(farRidge + 0.004, farRidge - 0.012, h));
  // Low drifting haze.
  col += vec3(0.5, 0.22, 0.18) * smoothstep(0.14, 0.0, abs(h - 0.02)) * (0.10 + 0.05 * noise2(circ * 8.0 + vec2(uTime * 0.02, uTime * 0.03)));
  col *= mix(1.0, 0.42, uEclipse);
  col = mix(col, vec3(0.16, 0.05, 0.10), uEclipse * 0.35);
  outColor = vec4(col, 1.0);
}`;

const BEAM_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in vec2 aUV;
layout(location=3) in float aAlpha;
uniform mat4 uViewProj;
out vec3 vColor;
out vec2 vUV;
out float vAlpha;
out vec3 vWorld;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vColor = aColor;
  vUV = aUV;
  vAlpha = aAlpha;
  vWorld = aPos;
}`;

const BEAM_FRAG = `#version 300 es
precision highp float;
in vec3 vColor;
in vec2 vUV;
in float vAlpha;
in vec3 vWorld;
uniform float uTime;
uniform float uCore;
out vec4 outColor;
void main() {
  float across = abs(vUV.y * 2.0 - 1.0);
  float edge = pow(max(1.0 - across, 0.0), uCore > 0.5 ? 2.2 : 1.15);
  float pulse = 0.78 + 0.22 * sin(vUV.x * 42.0 - uTime * 5.0 + vWorld.y * 1.7);
  float core = uCore > 0.5 ? 1.25 : 0.7;
  vec3 col = vColor * vAlpha * edge * pulse * core;
  float a = edge * vAlpha * (uCore > 0.5 ? 0.95 : 0.75);
  outColor = vec4(col, a);
}`;

const GLOW_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in float aAlpha;
uniform mat4 uViewProj;
out vec3 vColor;
out float vAlpha;
out vec3 vWorld;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vColor = aColor;
  vAlpha = aAlpha;
  vWorld = aPos;
}`;

const GLOW_FRAG = `#version 300 es
precision highp float;
in vec3 vColor;
in float vAlpha;
in vec3 vWorld;
uniform float uTime;
uniform float uMode;
uniform float uPulse;
out vec4 outColor;
void main() {
  float alpha = vAlpha * uPulse;
  vec3 col = vColor;
  if (uMode > 0.5 && uMode < 1.5) {
    float scan = 0.55 + 0.45 * sin(vWorld.y * 9.0 - uTime * 3.0);
    alpha *= 0.8 + 0.2 * scan;
    col *= 0.9 + scan * 0.45;
  } else if (uMode > 2.5) {
    col *= 1.85;
    alpha *= 0.92 + 0.08 * sin(uTime * 2.2 + vWorld.x + vWorld.z);
  } else if (uMode > 1.5) {
    col *= 1.8;
  }
  outColor = vec4(col * alpha, alpha);
}`;

const PARTICLE_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in vec2 aMeta;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uMotes;
out vec3 vColor;
out float vAlpha;
void main() {
  vec3 p = aPos;
  if (uMotes > 0.5) {
    p.y += sin(uTime * 0.7 + aMeta.x) * 0.22;
    p.x += cos(uTime * 0.5 + aMeta.x * 0.7) * 0.08;
    p.z += sin(uTime * 0.6 + aMeta.x * 0.4) * 0.08;
  }
  gl_Position = uViewProj * vec4(p, 1.0);
  float dist = length(p - uCamPos);
  gl_PointSize = clamp((uMotes > 0.5 ? 220.0 : 180.0) * aMeta.y / max(dist, 0.6), 1.0, uMotes > 0.5 ? 7.0 : 10.0);
  vColor = aColor;
  vAlpha = uMotes > 0.5 ? (0.45 + 0.55 * abs(sin(uTime * 2.0 + aMeta.x))) : aMeta.y;
}`;

const PARTICLE_FRAG = `#version 300 es
precision highp float;
in vec3 vColor;
in float vAlpha;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float glow = exp(-r * r * 3.2);
  float a = glow * vAlpha;
  outColor = vec4(vColor * a * 2.0, a);
}`;

const BRIGHT_FRAG = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform float uThreshold;
out vec4 outColor;
void main() {
  vec3 c = texture(uTex, vUV).rgb;
  float l = max(max(c.r, c.g), c.b);
  float k = max(l - uThreshold, 0.0) / max(l, 0.0001);
  outColor = vec4(c * k, 1.0);
}`;

const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform vec2 uDir;
uniform float uRadius;
out vec4 outColor;
void main() {
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = -5; i <= 5; i++) {
    float w = exp(-float(i * i) / 14.0);
    sum += texture(uTex, vUV + uDir * float(i) * uRadius).rgb * w;
    wsum += w;
  }
  outColor = vec4(sum / wsum, 1.0);
}`;

const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uTime;
uniform float uEclipse;
uniform float uFlash;
uniform float uBloomAmt;
out vec4 outColor;
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec3 c = texture(uScene, vUV).rgb;
  vec3 b = texture(uBloom, vUV).rgb;
  c += b * uBloomAmt;
  c = c / (c + vec3(0.78));
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(lum), c, 1.16);
  c = pow(c, vec3(0.4545));
  // Twilight grade: cooler shadows, warm highlights.
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l) * vec3(0.78, 0.82, 1.12), c, 1.08);
  c += vec3(0.35, 0.55, 0.95) * uFlash * 0.5;
  vec2 q = vUV - 0.5;
  float vig = smoothstep(0.94, 0.24, length(q * vec2(1.0, 1.2)));
  c *= mix(0.60, 1.0, vig);
  c = mix(c, c * vec3(1.05, 0.98, 1.02), 1.0);
  float grain = hash21(vUV * 900.0 + fract(uTime) * 13.0) - 0.5;
  c += grain * 0.011;
  outColor = vec4(c, 1.0);
}`;

function makeProgram(gl, vsSrc, fsSrc) {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    const name = info.name.replace(/\[0\]$/, '');
    u[name] = gl.getUniformLocation(p, name);
  }
  return { program: p, u };
}

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    throw new Error('shader: ' + log + '\n' + src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'));
  }
  return s;
}
