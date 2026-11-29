// SOLPRISM's tuning constants and block catalogue. One place for the world's dimensions, the
// spectrum colours, the player's body and every block's physical and optical behaviour.
// This module is pure: the browser game and main.ts's headless check both import it.

export const CHUNK = 16;
export const WORLD = { x: 128, y: 96, z: 128 };
export const CHUNKS = { x: WORLD.x / CHUNK, y: WORLD.y / CHUNK, z: WORLD.z / CHUNK };
export const STEP = 1 / 60;
export const MAX_FRAME = 0.25;

// Spawn looks down -Z at the chasm, the starter mirror and the Sky Beacon beyond.
export const SPAWN = { x: 64.5, y: 51, z: 92, yaw: Math.PI, pitch: -0.1 };
export const BEACON = { x: 64, z: 18 };
export const ECLIPSE_SECONDS = 420;

export const SPECTRUM = {
  gold: { name: 'Gold', rgb: [1.0, 0.74, 0.28], hex: '#ffc45c' },
  cyan: { name: 'Cyan', rgb: [0.28, 0.92, 1.0], hex: '#5ceaff' },
  amber: { name: 'Amber', rgb: [1.0, 0.53, 0.16], hex: '#ff9a3c' },
  violet: { name: 'Violet', rgb: [0.76, 0.4, 1.0], hex: '#c77cff' },
};
export const SPECTRUM_ORDER = ['cyan', 'amber', 'violet'];

// Block ids. Everything the player can see is one of these.
export const AIR = 0;
export const BASALT = 1;
export const SLATE = 2;
export const MESA = 3;
export const OCHRE = 4;
export const QUARTZ = 5;
export const WATER = 6;
export const MIRROR = 7;
export const PRISM = 8;
export const LENS = 9;
export const RESONATOR = 10;
export const SUNSTONE = 11;
export const BEDROCK = 12;
export const CRYSTAL = 13;
export const MOSS = 14;
export const BEACONSTONE = 15;
export const HARDLIGHT = 16;
export const SHARD_ORE = 17;
export const RUST = 18;
export const PILLAR = 19;

// faces: [top, side, bottom] texture atlas tile indices.
// solid: blocks the player. opaque: blocks light and hides neighbour faces.
// optics: mirror | prism | lens | resonator | receptor | emitter.
export const BLOCKS = [
  { name: 'Air', solid: false, opaque: false, faces: [0, 0, 0] },
  { name: 'Basalt', solid: true, opaque: true, faces: [1, 2, 1], hardness: 1 },
  { name: 'Slate', solid: true, opaque: true, faces: [3, 4, 3], hardness: 1.2 },
  { name: 'Mesa', solid: true, opaque: true, faces: [5, 6, 5], hardness: 0.8 },
  { name: 'Ochre', solid: true, opaque: true, faces: [7, 8, 7], hardness: 0.9 },
  { name: 'Quartz', solid: true, opaque: true, faces: [9, 10, 9], hardness: 1.6, glow: [0.32, 0.75, 0.95], shard: true },
  { name: 'Shimmerwater', solid: false, opaque: false, liquid: true, faces: [11, 11, 11] },
  { name: 'Mirror', solid: true, opaque: false, faces: [12, 12, 12], optics: 'mirror', hardness: 1.4, glow: [0.7, 0.85, 1.0] },
  { name: 'Prism', solid: true, opaque: false, faces: [13, 13, 13], optics: 'prism', hardness: 1.4, glow: [0.9, 0.8, 1.0] },
  { name: 'Focus Lens', solid: true, opaque: false, faces: [14, 14, 14], optics: 'lens', hardness: 1.4, glow: [0.6, 1.0, 0.9] },
  { name: 'Resonator', solid: true, opaque: false, faces: [15, 15, 15], optics: 'resonator', hardness: 1.4, glow: [1.0, 0.5, 0.9] },
  { name: 'Sunstone', solid: true, opaque: true, faces: [16, 17, 16], hardness: 0.7, glow: [1.0, 0.72, 0.3], light: 0.55 },
  { name: 'Bedrock', solid: true, opaque: true, faces: [18, 18, 18], hardness: 99 },
  { name: 'Amethyst', solid: true, opaque: true, faces: [19, 20, 19], hardness: 1.8, glow: [0.55, 0.3, 1.0] },
  { name: 'Moss', solid: true, opaque: true, faces: [21, 22, 21], hardness: 0.6 },
  { name: 'Beaconstone', solid: true, opaque: true, faces: [23, 24, 23], hardness: 1.5, glow: [1.0, 0.78, 0.35] },
  { name: 'Hardlight', solid: true, opaque: false, solidWhenPowered: true, faces: [25, 25, 25], glow: [0.55, 0.95, 1.0] },
  { name: 'Shard Ore', solid: true, opaque: true, faces: [26, 27, 26], hardness: 1.8, glow: [0.28, 0.9, 1.0], shard: true },
  { name: 'Ruststone', solid: true, opaque: true, faces: [28, 29, 28], hardness: 1 },
  { name: 'Sun Pillar', solid: true, opaque: true, faces: [30, 31, 30], hardness: 2, glow: [1.0, 0.8, 0.4] },
];

export const ATLAS_TILES = 8; // 8x8 tiles, each 64px: a 512px atlas with a 2px replicated border.
export const TILE_PIXELS = 64;
export const TILE_PAD = 2;
export const ATLAS_SIZE = ATLAS_TILES * TILE_PIXELS;

/** UV inside one atlas tile, with a padded content area to stop mip bleeding. */
export function tileUV(tile, u, v) {
  const col = tile % ATLAS_TILES;
  const row = Math.floor(tile / ATLAS_TILES);
  const inner = TILE_PIXELS - TILE_PAD * 2;
  const x = (col * TILE_PIXELS + TILE_PAD + u * inner) / ATLAS_SIZE;
  const y = 1 - (row * TILE_PIXELS + TILE_PAD + (1 - v) * inner) / ATLAS_SIZE;
  return [x, y];
}

export const PLAYER = {
  width: 0.62,
  height: 1.78,
  eye: 1.62,
  speed: 5.4,
  sprint: 8.2,
  jump: 9.4,
  gravity: 28,
  reach: 6.5,
  radius: 0.31,
};

export const HOTBAR = [BASALT, SLATE, MESA, QUARTZ, MIRROR, PRISM, LENS, RESONATOR, SUNSTONE];
export const OPTICAL = new Set([MIRROR, PRISM, LENS, RESONATOR]);
export const CRAFT_COST = 2;

// Look speed in radians per pixel at sensitivity 1.0. Halved from the original feel, with a pause-menu
// slider spanning 0.6x to 4.2x and single-event spikes above 120 px ignored.
export const MOUSE_SENSITIVITY = 0.0018;
export const MOUSE_SPIKE_PX = 120;
export const SENSITIVITY_MIN = 0.0006;
export const SENSITIVITY_MAX = 0.0042;

export function isSolidBlock(id) {
  return BLOCKS[id] ? BLOCKS[id].solid : false;
}
export function isOpaqueBlock(id) {
  return BLOCKS[id] ? BLOCKS[id].opaque : false;
}
