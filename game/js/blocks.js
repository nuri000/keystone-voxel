// Every texture in SOLPRISM is painted here, in code: a 512px atlas of 64px pixel-art tiles with
// mip padding, plus hotbar icons. Deterministic hash noise keeps the grain stable between reloads.
// No image files, no external assets.

import { BLOCKS, ATLAS_TILES, TILE_PIXELS, ATLAS_SIZE, SUNSTONE, QUARTZ, CRYSTAL, MIRROR, PRISM, LENS, RESONATOR, SHARD_ORE, BEACONSTONE } from './config.js';
import { hash2 } from './rng.js';

const CELLS = 20;
const CELL = (TILE_PIXELS - 4) / CELLS;
const atlasCache = new Map();
const iconCache = new Map();

function shade(c, k) {
  return [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function rgb(c, a = 255) {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a / 255})`;
}

const PALETTES = {
  basalt: { dark: [20, 24, 36], mid: [41, 47, 64], light: [65, 74, 94], vein: [74, 100, 122] },
  slate: { dark: [30, 37, 51], mid: [57, 68, 88], light: [82, 96, 119], vein: [101, 127, 146] },
  mesa: { dark: [77, 45, 29], mid: [120, 74, 44], light: [157, 104, 60], vein: [186, 137, 78] },
  ochre: { dark: [89, 55, 33], mid: [142, 92, 52], light: [186, 130, 72], vein: [212, 164, 97] },
  rust: { dark: [95, 40, 29], mid: [150, 66, 42], light: [192, 94, 55], vein: [220, 133, 74] },
  moss: { dark: [37, 58, 44], mid: [64, 92, 58], light: [93, 124, 72], vein: [128, 154, 78] },
  quartz: { dark: [32, 73, 89], mid: [83, 177, 196], light: [176, 244, 246], vein: [224, 255, 255] },
  amethyst: { dark: [48, 30, 76], mid: [102, 63, 151], light: [164, 116, 219], vein: [225, 192, 255] },
  gold: { dark: [87, 58, 24], mid: [190, 136, 47], light: [255, 213, 118], vein: [255, 247, 199] },
  beacon: { dark: [43, 37, 36], mid: [84, 70, 58], light: [199, 151, 66], vein: [255, 230, 156] },
  mirror: { dark: [23, 44, 61], mid: [102, 166, 189], light: [203, 245, 255], vein: [255, 255, 255] },
  prism: { dark: [53, 39, 78], mid: [126, 103, 171], light: [228, 222, 255], vein: [255, 255, 255] },
  lens: { dark: [20, 61, 59], mid: [57, 170, 157], light: [169, 255, 234], vein: [255, 255, 255] },
  resonator: { dark: [67, 26, 63], mid: [157, 52, 125], light: [255, 116, 190], vein: [255, 235, 252] },
  hardlight: { dark: [32, 79, 102], mid: [86, 190, 216], light: [190, 246, 255], vein: [255, 255, 255] },
};

/** Grainy stone: a base colour with hash speckles, cracks and thin strata. */
function stoneTile(p, opts = {}) {
  const band = opts.band ?? 0;
  const vein = opts.vein ?? 0.93;
  return (x, y) => {
    const n = hash2(x, y, 31);
    const n2 = hash2(x * 3 + 1, y * 7, 77);
    let c = mix(p.dark, p.mid, 0.28 + n * 0.7);
    if (n2 > 0.86) c = mix(c, p.light, 0.5);
    if (band) {
      const b = Math.sin((y + band * 3) * 0.8) * 0.5 + 0.5;
      if (b > 0.72) c = mix(c, p.light, 0.22);
      if (b < 0.18) c = mix(c, p.dark, 0.4);
    }
    if (n > vein) c = p.vein.slice();
    if (n < 0.035) c = shade(c, 0.5);
    return c;
  };
}

function strataTile(p) {
  return (x, y) => {
    const row = Math.floor(y / 3);
    const n = hash2(x, row, 511);
    let c = mix(p.dark, p.mid, 0.3 + n * 0.65);
    if (row % 4 === 1) c = mix(c, p.light, 0.32);
    if (row % 5 === 3) c = mix(c, p.dark, 0.32);
    if (hash2(x, y, 91) > 0.9) c = mix(c, p.light, 0.4);
    return c;
  };
}

function crystalTile(p, top = false) {
  return (x, y) => {
    const cx = x - 10, cy = y - 10;
    const d = Math.sqrt(cx * cx + cy * cy);
    const facet = Math.atan2(cy, cx);
    let c = mix(p.dark, p.mid, 0.4 + 0.3 * Math.sin(facet * 3 + d));
    if (top) {
      if (d < 8 && (Math.abs(cx) + Math.abs(cy) > 5)) c = mix(c, p.light, 0.7);
      if (d < 4) c = p.vein.slice();
    } else {
      if (Math.abs(Math.sin(facet * 4)) > 0.92) c = mix(c, p.light, 0.8);
      if (x % 7 === 0 && y % 9 < 4) c = mix(c, p.vein, 0.7);
    }
    if (hash2(x, y, 19) > 0.93) c = mix(c, p.vein, 0.6);
    return c;
  };
}

function oreTile(p) {
  return (x, y) => {
    const cx = (x % 7) - 3, cy = (y % 7) - 3;
    const n = hash2(x, y, 41);
    if (cx * cx + cy * cy < 5 && n > 0.2) return mix(p.vein, p.light, 0.5);
    return stoneTile(p)(x, y);
  };
}

function waterTile(p) {
  return (x, y) => {
    const w = Math.sin(x * 0.5 + y * 0.15) * 0.5 + 0.5;
    let c = mix(p.dark, p.mid, 0.35 + w * 0.45);
    if ((x + y * 2) % 13 === 0) c = mix(c, p.light, 0.55);
    return c;
  };
}

function opticalTile(p, kind) {
  return (x, y) => {
    const cx = x - 9.5, cy = y - 9.5;
    let c = mix(p.dark, p.mid, 0.4 + 0.25 * Math.sin(x * 0.4));
    if (kind === 'mirror') {
      const diagonal = Math.abs(x - y - 1);
      if (diagonal < 2) c = p.vein.slice();
      else if (diagonal < 4) c = mix(c, p.light, 0.55);
      if (x < 2 || y < 2) c = p.dark.slice();
    } else if (kind === 'prism') {
      const d = Math.abs(cx) + Math.abs(cy);
      if (d < 8 && d > 5) c = mix(c, p.light, 0.8);
      if (d < 4) c = p.vein.slice();
    } else if (kind === 'lens') {
      const d = Math.sqrt(cx * cx + cy * cy);
      if (Math.abs(d - 7) < 1.1) c = p.vein.slice();
      if (Math.abs(d - 4) < 0.8) c = mix(c, p.light, 0.9);
      if (d < 1.5) c = p.vein.slice();
    } else if (kind === 'resonator') {
      const d = Math.sqrt(cx * cx + cy * cy);
      if (d < 4) c = p.light.slice();
      if (d < 2) c = p.vein.slice();
      if (d > 7 && d < 9) c = mix(c, p.light, 0.7);
    }
    if (hash2(x, y, 13) > 0.94) c = mix(c, p.vein, 0.7);
    return c;
  };
}

function lampTile(p, top = false) {
  return (x, y) => {
    const cx = x - 9.5, cy = y - 9.5;
    const d = Math.sqrt(cx * cx + cy * cy);
    let c = mix(p.dark, p.mid, 0.4);
    if (top) {
      if (d < 6) c = mix(p.mid, p.light, 0.7 + 0.3 * Math.sin(d * 2));
      if (d < 2) c = p.vein.slice();
    } else {
      const r = Math.abs(Math.sin(x * 0.34) * 5 + Math.sin(y * 0.2) * 2);
      if (r > 4.4) c = mix(c, p.light, 0.8);
      if (r > 5.1) c = p.vein.slice();
    }
    return c;
  };
}

function drawTile(canvas, tile, fn) {
  const ctx = canvas.getContext('2d');
  const col = tile % ATLAS_TILES;
  const row = Math.floor(tile / ATLAS_TILES);
  const ox = col * TILE_PIXELS, oy = row * TILE_PIXELS;
  ctx.fillStyle = '#120f1a';
  ctx.fillRect(ox, oy, TILE_PIXELS, TILE_PIXELS);
  for (let y = 0; y < CELLS; y++) {
    for (let x = 0; x < CELLS; x++) {
      const c = fn(x, y);
      ctx.fillStyle = rgb(c);
      ctx.fillRect(ox + 2 + x * CELL, oy + 2 + y * CELL, CELL + 0.35, CELL + 0.35);
    }
  }
  // Replicate the first and last rows into the padding, so mipmaps stay clean.
  ctx.drawImage(canvas, ox + 2, oy + 2, TILE_PIXELS - 4, 1, ox, oy, TILE_PIXELS, 2);
  ctx.drawImage(canvas, ox + 2, oy + TILE_PIXELS - 3, TILE_PIXELS - 4, 1, ox, oy + TILE_PIXELS - 2, TILE_PIXELS, 2);
  ctx.drawImage(canvas, ox + 2, oy + 2, 1, TILE_PIXELS - 4, ox, oy, 2, TILE_PIXELS);
  ctx.drawImage(canvas, ox + TILE_PIXELS - 3, oy + 2, 1, TILE_PIXELS - 4, ox + TILE_PIXELS - 2, oy, 2, TILE_PIXELS);
}

/** The game's one generated texture atlas. */
export function createAtlas(seed = 7) {
  if (atlasCache.has(seed)) return atlasCache.get(seed);
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  void seed;
  const tiles = [
    (x, y) => mix([18, 15, 26], [30, 24, 44], hash2(x, y, 3)), // 0 air / fallback
    stoneTile(PALETTES.basalt), // 1 basalt top
    stoneTile(PALETTES.basalt, { vein: 0.88 }), // 2 basalt side
    stoneTile(PALETTES.slate), // 3 slate top
    stoneTile(PALETTES.slate, { band: 1 }), // 4 slate side
    stoneTile(PALETTES.mesa), // 5 mesa top
    strataTile(PALETTES.mesa), // 6 mesa side
    stoneTile(PALETTES.ochre), // 7 ochre top
    strataTile(PALETTES.ochre), // 8 ochre side
    crystalTile(PALETTES.quartz, true), // 9 quartz top
    crystalTile(PALETTES.quartz), // 10 quartz side
    waterTile({ dark: [12, 56, 74], mid: [25, 107, 124], light: [81, 198, 199] }), // 11 water
    opticalTile(PALETTES.mirror, 'mirror'), // 12 mirror
    opticalTile(PALETTES.prism, 'prism'), // 13 prism
    opticalTile(PALETTES.lens, 'lens'), // 14 lens
    opticalTile(PALETTES.resonator, 'resonator'), // 15 resonator
    lampTile(PALETTES.gold, true), // 16 sunstone top
    lampTile(PALETTES.gold), // 17 sunstone side
    stoneTile({ dark: [12, 12, 18], mid: [27, 26, 36], light: [44, 43, 55], vein: [58, 57, 70] }), // 18 bedrock
    crystalTile(PALETTES.amethyst, true), // 19 amethyst top
    crystalTile(PALETTES.amethyst), // 20 amethyst side
    stoneTile(PALETTES.moss), // 21 moss top
    stoneTile({ dark: [35, 50, 36], mid: [58, 78, 48], light: [84, 105, 62], vein: [122, 143, 70] }), // 22 moss side
    lampTile(PALETTES.beacon, true), // 23 beacon top
    lampTile(PALETTES.beacon), // 24 beacon side
    opticalTile(PALETTES.hardlight, 'lens'), // 25 hardlight
    oreTile({ ...PALETTES.slate, vein: [78, 231, 255], light: [201, 255, 255] }), // 26 shard ore top
    oreTile({ ...PALETTES.slate, vein: [78, 231, 255], light: [201, 255, 255] }), // 27 shard ore side
    stoneTile(PALETTES.rust), // 28 rust top
    strataTile(PALETTES.rust), // 29 rust side
    crystalTile(PALETTES.beacon, true), // 30 pillar top
    lampTile(PALETTES.beacon), // 31 pillar side
  ];
  for (let i = 0; i < tiles.length; i++) drawTile(canvas, i, tiles[i]);
  atlasCache.set(seed, canvas);
  return canvas;
}

const GLYPHS = {
  [MIRROR]: (ctx) => { ctx.strokeStyle = '#eaffff'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(11, 37); ctx.lineTo(37, 11); ctx.stroke(); },
  [PRISM]: (ctx) => { ctx.fillStyle = '#f2ecff'; ctx.beginPath(); ctx.moveTo(24, 9); ctx.lineTo(40, 38); ctx.lineTo(8, 38); ctx.closePath(); ctx.fill(); },
  [LENS]: (ctx) => { ctx.strokeStyle = '#c9fff4'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(24, 24, 12, 0, Math.PI * 2); ctx.stroke(); },
  [RESONATOR]: (ctx) => { ctx.fillStyle = '#ffd6f4'; ctx.beginPath(); ctx.arc(24, 24, 8, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#ff9be2'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(24, 24, 14, 0, Math.PI * 2); ctx.stroke(); },
  [SUNSTONE]: (ctx) => { ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(24, 24, 8, 0, Math.PI * 2); ctx.fill(); },
  [QUARTZ]: (ctx) => { ctx.fillStyle = '#d8feff'; ctx.beginPath(); ctx.moveTo(24, 8); ctx.lineTo(36, 24); ctx.lineTo(24, 40); ctx.lineTo(12, 24); ctx.closePath(); ctx.fill(); },
  [SHARD_ORE]: (ctx) => { ctx.fillStyle = '#a8fbff'; ctx.beginPath(); ctx.moveTo(24, 8); ctx.lineTo(33, 24); ctx.lineTo(24, 40); ctx.lineTo(15, 24); ctx.closePath(); ctx.fill(); },
  [CRYSTAL]: (ctx) => { ctx.fillStyle = '#e2c4ff'; ctx.beginPath(); ctx.moveTo(24, 7); ctx.lineTo(34, 24); ctx.lineTo(24, 41); ctx.lineTo(14, 24); ctx.closePath(); ctx.fill(); },
  [BEACONSTONE]: (ctx) => { ctx.fillStyle = '#ffe8a8'; ctx.fillRect(16, 16, 16, 16); },
};

/** A 48px hotbar icon: the block's own texture under a soft light, with an optical glyph. */
export function blockIcon(id) {
  if (iconCache.has(id)) return iconCache.get(id);
  const def = BLOCKS[id];
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (!def) {
    iconCache.set(id, canvas.toDataURL());
    return canvas.toDataURL();
  }
  const atlas = createAtlas();
  const tile = def.faces[0];
  const col = tile % ATLAS_TILES, row = Math.floor(tile / ATLAS_TILES);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(atlas, col * TILE_PIXELS + 2, row * TILE_PIXELS + 2, TILE_PIXELS - 4, TILE_PIXELS - 4, 2, 2, 44, 44);
  const grad = ctx.createLinearGradient(0, 0, 0, 48);
  grad.addColorStop(0, 'rgba(255,255,255,0.18)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = grad;
  ctx.fillRect(2, 2, 44, 44);
  const glyph = GLYPHS[id];
  if (glyph) glyph(ctx);
  const url = canvas.toDataURL();
  iconCache.set(id, url);
  return url;
}

export function glowColor(id) {
  return BLOCKS[id]?.glow ?? null;
}

export { PALETTES };
