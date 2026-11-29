// `?shot=title|cavern|bridge|beacon&seed=N` stages a real, playable scene for screenshots. Each
// stage edits the same generated world, uses the same optical propagation and lighting as play,
// and only fixes the camera. window.__shotReady is set after the frame is painted.

import { MIRROR, PRISM, RESONATOR, SLATE, BASALT, SUNSTONE, CRYSTAL, QUARTZ, AIR, BEACONSTONE, WATER, PILLAR } from './config.js';

export function stageShot(name, world) {
  const scene = { mode: 'play', camera: null, time: 2.2, selected: 4, overlay: false, eclipse: 0.04, shards: 2 };
  if (name === 'cavern') stageCavern(world, scene);
  else if (name === 'bridge') stageBridge(world, scene);
  else if (name === 'beacon') stageBeacon(world, scene);
  else stageTitle(world, scene);
  return scene;
}

function put(world, x, y, z, id, rotation) {
  world.set(x, y, z, id);
  if (rotation !== undefined) world.setRotation(x, y, z, rotation);
}

function clearBox(world, x0, y0, z0, x1, y1, z1) {
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) world.set(x, y, z, AIR);
    }
  }
}

function aim(pos, target) {
  const dx = target[0] - pos[0], dy = target[1] - pos[1], dz = target[2] - pos[2];
  const dist = Math.hypot(dx, dy, dz);
  return { yaw: Math.atan2(dx, dz), pitch: Math.asin(dy / dist) };
}

function noise(x, z, s = 0) {
  const v = Math.sin(x * 127.1 + z * 311.7 + s * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

function stageTitle(world, scene) {
  scene.mode = 'title';
  // The spawn column keeps both canyon walls symmetrical, so the two sun pillars frame the
  // wordmark while the beacon's crown glow stays behind the title scrim. A slightly wider lens
  // opens the foreground so the dark walls sit inside the frame instead of crowding its edges.
  const pos = [64.5, 50.6, 92];
  const target = [64.5, 43.0, 52];
  scene.camera = { pos, fov: 1.52, ...aim(pos, target) };
}

/**
 * A stepped, grounded basalt pedestal under the shrine prism. The prism's downward split is
 * caught by a relay mirror one course below and thrown horizontally, so all three spectrum
 * colours rake the hall instead of one vanishing into the floor.
 */
function stageCavern(world, scene) {
  const x0 = 50, x1 = 80, z0 = 86, z1 = 110, y0 = 21, y1 = 37;
  clearBox(world, x0, y0, z0, x1, y1, z1);

  // Floor: cut slate flagstones with sunstone inlays and a low central dais.
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const inlay = (x * 3 + z * 5) % 17 === 0 || (x === 66 && z > 100);
      put(world, x, y0, z, inlay ? SUNSTONE : ((x + z) % 7 < 2 ? BASALT : SLATE));
    }
  }

  // Sculpted shell: cavern walls, a broad arched ceiling and a few deliberate overhangs.
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const wall = x === x0 || x === x1 || z === z0 || z === z1;
      if (wall) {
        for (let y = y0 + 1; y <= y1; y++) {
          const band = y % 7 === 0;
          const id = band ? SUNSTONE : (y % 3 === 0 ? SLATE : BASALT);
          put(world, x, y, z, id);
        }
        continue;
      }
      // The hall arches from a low shoulder at the walls to a high stepped crown.
      const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z);
      const arch = 3.2 * Math.min(1, edge / 8) + 1.1 * Math.sin(x * 0.18) * Math.cos(z * 0.15);
      const ceil = Math.max(29, Math.min(y1 - 1, Math.round(30.8 + arch)));
      for (let y = ceil; y <= y1; y++) put(world, x, y, z, y === ceil && noise(x, z, 5) > 0.7 ? SLATE : BASALT);
    }
  }

  // Six hanging stalactites, all clear of the two beam aisles (z=98 and x=66).
  for (const [x, z, hang] of [[57, 92, 2], [72, 89, 3], [75, 105, 4], [78, 93, 2], [52, 107, 2], [70, 107, 3]]) {
    for (let k = 0; k <= hang; k++) put(world, x, 33 - k, z, k === hang ? CRYSTAL : SLATE);
  }

  // Three carved stone ledges with a single crystal growth each, never across the beams.
  for (let x = 51; x <= 54; x++) {
    for (let z = 99; z <= 103; z++) put(world, x, 24, z, x === 54 ? SUNSTONE : SLATE);
  }
  put(world, 54, 25, 101, CRYSTAL);
  for (let x = 76; x <= 79; x++) {
    for (let z = 90; z <= 94; z++) put(world, x, 25, z, x === 76 ? SUNSTONE : BASALT);
  }
  put(world, 76, 26, 92, CRYSTAL);
  for (let x = 70; x <= 74; x++) {
    for (let z = 87; z <= 89; z++) put(world, x, 24, z, z === 89 ? SUNSTONE : SLATE);
  }
  put(world, 72, 25, 89, QUARTZ);

  // Three recessed quartz alcoves cut back into the rock, each lit from within.
  for (const [ax, az, alongX] of [[x0, 92, 0], [x1, 104, 0], [58, z0, 1]]) {
    for (let depth = 0; depth < 3; depth++) {
      for (let along = -2; along <= 2; along++) {
        for (let dy = 0; dy <= 2; dy++) {
          const x = alongX ? ax + along : ax + (ax === x0 ? -depth : depth);
          const z = alongX ? az - depth : az + along;
          put(world, x, 23 + dy, z, AIR);
        }
      }
    }
    for (let along = -2; along <= 2; along++) {
      const backX = alongX ? ax + along : ax + (ax === x0 ? -2 : 2);
      const backZ = alongX ? az - 2 : az + along;
      put(world, backX, 23, backZ, (along + 2) % 3 === 0 ? SUNSTONE : QUARTZ);
      put(world, backX, 25, backZ, (along + 2) % 2 === 0 ? CRYSTAL : QUARTZ);
    }
  }

  // Grounded stepped pedestal under the prism.
  const tiers = [[3, 22], [3, 23], [2, 24], [2, 25], [1, 26], [1, 27]];
  for (const [r, y] of tiers) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const trim = Math.max(Math.abs(dx), Math.abs(dz)) === r;
        const inlay = (dx === 0 || dz === 0) && r >= 2 && y === 22;
        put(world, 66 + dx, y, 98 + dz, inlay ? SUNSTONE : (trim ? SLATE : BASALT));
      }
    }
  }
  put(world, 65, 27, 98, BEACONSTONE);
  put(world, 67, 27, 98, BEACONSTONE);

  // Shaft from the surface to the shrine mirror.
  clearBox(world, 53, 33, 96, 57, 60, 100);
  world.sunPillars.push({ x: 55.5, y: 92, z: 98.5, name: 'Shrine Shaft' });
  put(world, 55, 29, 98, MIRROR, 5);
  put(world, 55, 27, 98, SLATE);
  for (let x = 52; x <= 54; x++) for (let z = 96; z <= 100; z++) put(world, x, 29, z, AIR);
  // Prism on the pedestal crown, relay mirror in its shadow catching the downward split.
  put(world, 66, 29, 98, PRISM, 0);
  put(world, 66, 28, 98, MIRROR, 8);

  // A still pool catches the cyan spill, ringed in crystal; the violet lands on a quartz dais.
  for (let z = 94; z <= 100; z++) for (let x = 71; x <= 77; x++) put(world, x, y0 + 1, z, WATER);
  for (const [x, z] of [[70, 93], [78, 97], [70, 101], [74, 92], [74, 102]]) put(world, x, y0 + 1, z, CRYSTAL);
  for (let x = 76; x <= 79; x++) for (let z = 95; z <= 99; z++) put(world, x, y0 + 2, z, (x + z) % 3 === 0 ? SUNSTONE : QUARTZ);
  // A crystal chandelier of growths behind the altar, catching the amber ray.
  for (const [x, z, h] of [[60, 91, 3], [71, 91, 2], [58, 104, 2], [74, 104, 3]]) {
    for (let k = 0; k < h; k++) put(world, x, y0 + 1 + k, z, k === h - 1 ? SUNSTONE : CRYSTAL);
  }

  scene.selected = 5;
  scene.eclipse = (420 - 312) / 420; // 5:12 left on the eclipse clock
  scene.shards = 4;
  // A slightly elevated three-quarter view across the hall: pedestal, prism, and all three rays.
  const pos = [60.5, 30.2, 108.0], target = [66.3, 28.4, 97.8];
  scene.camera = { pos, fov: 1.5, ...aim(pos, target) };
}

function stageBridge(world, scene) {
  // A resonator on a basalt spire catches a sun shaft; its hard-light bridge spans the chasm.
  world.sunPillars.push({ x: 64.5, y: 91, z: 70.5, name: 'Bridge Pillar' });
  clearBox(world, 63, 53, 69, 65, 90, 71);
  put(world, 64, 52, 70, RESONATOR, 1);
  for (let y = 10; y <= 51; y++) {
    for (let x = 62; x <= 66; x++) {
      for (let z = 68; z <= 72; z++) {
        const edge = Math.max(Math.abs(x - 64), Math.abs(z - 70)) === 2;
        if (y % 7 === 0) put(world, x, y, z, edge ? SUNSTONE : BASALT);
        else if (edge || (y % 11 < 2)) put(world, x, y, z, SLATE);
      }
    }
  }
  put(world, 64, 52, 70, RESONATOR, 1);
  for (const [x, z] of [[62, 68], [66, 68], [62, 72], [66, 72]]) put(world, x, 52, z, BEACONSTONE);
  // A rock landing on the camera side where the hard-light walkway ends.
  for (let z = 79; z <= 84; z++) for (let x = 61; x <= 67; x++) {
    for (let y = 47; y <= 51; y++) put(world, x, y, z, y === 51 ? (((x + z) % 5 === 0) ? SUNSTONE : SLATE) : BASALT);
    put(world, x, 52, z, AIR);
  }
  for (const x of [61, 67]) for (let y = 52; y <= 54; y++) put(world, x, y, 84, BEACONSTONE);
  scene.selected = 7;
  scene.eclipse = (420 - 403) / 420; // 6:43 left
  scene.shards = 2;
  const pos = [77, 56.2, 84.5], target = [64, 52.3, 74.5];
  scene.camera = { pos, fov: 1.3, ...aim(pos, target) };
}

/** A slim masonry pier rising from the plateau to the course below an optic. */
function pier(world, x, y, z) {
  let ground = y - 1;
  while (ground > 20 && world.get(x, ground, z) === AIR) ground--;
  for (let yy = ground + 1; yy < y; yy++) {
    const course = yy - ground;
    put(world, x, yy, z, course % 7 === 0 ? BEACONSTONE : (yy % 4 === 0 ? SLATE : BASALT));
  }
  // A flared stone capital spread one course under the instrument.
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(world, x + dx, y - 1, z + dz, SLATE);
  for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) put(world, x + dx, y - 1, z + dz, BEACONSTONE);
}

function stageBeacon(world, scene) {
  // A three-level optical tower: three sun shafts, six mirrors and three prisms, each prism turned
  // so cyan, amber and violet continue straight into the matching Beacon receptor.
  const shafts = [
    { x: 56.5, y: 92, z: 33.5 },
    { x: 72.5, y: 92, z: 33.5 },
    { x: 80.5, y: 92, z: 43.5 },
  ];
  for (const s of shafts) world.sunPillars.push({ ...s, name: 'Tower Pillar' });
  // Level 1: cyan, y=53.
  put(world, 56, 53, 33, MIRROR, 5);
  put(world, 64, 53, 33, MIRROR, 10);
  put(world, 64, 53, 30, PRISM, 0);
  // Level 2: amber, y=63.
  put(world, 72, 63, 33, MIRROR, 4);
  put(world, 64, 63, 33, MIRROR, 11);
  put(world, 64, 63, 30, PRISM, 1);
  // Level 3: violet, y=73.
  put(world, 80, 73, 43, MIRROR, 4);
  put(world, 64, 73, 43, MIRROR, 11);
  put(world, 64, 73, 38, PRISM, 2);

  // Engineered substructure: every relay stands on a full banded pier down to the plateau, under
  // a flared stone capital, so the monument reads as built rather than floating. Nothing rises
  // above a beam line, so no light is blocked or hidden.
  pier(world, 56, 53, 33);
  pier(world, 64, 53, 33);
  pier(world, 72, 63, 33);
  pier(world, 64, 63, 33);
  pier(world, 80, 73, 43);
  pier(world, 64, 73, 43);
  pier(world, 64, 53, 30);
  pier(world, 64, 63, 30);
  pier(world, 64, 73, 38);
  // Sunstone catch-pans take each prism's downward split and flare against the dark stone.
  for (const [x, y, z] of [[64, 52, 30], [64, 62, 30], [64, 72, 38]]) put(world, x, y, z, SUNSTONE);
  // Processional lamps at the base of the monument.
  for (const [x, z] of [[60, 24], [68, 24], [60, 40], [68, 40]]) {
    put(world, x, 48, z, PILLAR);
    put(world, x, 49, z, BEACONSTONE);
  }

  scene.selected = 4;
  scene.overlay = true;
  scene.eclipse = (420 - 204) / 420; // 3:24 left
  scene.shards = 7;
  scene.camera = { pos: [43, 63, 67], fov: 1.32, ...aim([43, 63, 67], [64, 62, 22]) };
}
