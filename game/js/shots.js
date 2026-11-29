// `?shot=title|cavern|bridge|beacon&seed=N` stages a real, playable scene for screenshots. Each
// stage edits the same generated world, uses the same optical propagation and lighting as play,
// and only fixes the camera. window.__shotReady is set after the frame is painted.

import { MIRROR, PRISM, RESONATOR, SLATE, BASALT, SUNSTONE, CRYSTAL, AIR, BEACONSTONE, WATER } from './config.js';

export function stageShot(name, world) {
  const scene = { mode: 'play', camera: null, time: 2.2, selected: 4, overlay: false, eclipse: 0.04 };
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

function stageTitle(world, scene) {
  scene.mode = 'title';
  // The spawn column keeps both canyon walls symmetrical, so the two sun pillars frame the
  // wordmark while the beacon's crown glow stays behind the title scrim.
  const pos = [64.5, 50.4, 92];
  const target = [64.5, 43.0, 52];
  scene.camera = { pos, fov: 1.3, ...aim(pos, target) };
}

function stageCavern(world, scene) {
  // A sealed shrine below the spawn shelf. One sun shaft falls on a mirror, the mirror sends gold
  // into a centred prism, and the split spectrum rakes the dark hall in three directions.
  const x0 = 52, x1 = 78, z0 = 88, z1 = 108, y0 = 21, y1 = 34;
  clearBox(world, x0, y0, z0, x1, y1, z1);
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const edge = x === x0 || x === x1 || z === z0 || z === z1 || y === y1;
    if (y === y0) put(world, x, y, z, ((x * 7 + z * 3) % 11 === 0) ? SUNSTONE : SLATE);
    else if (edge) put(world, x, y, z, (y % 7 < 2) ? SLATE : BASALT);
  }
  // Shaft from the surface to the mirror.
  clearBox(world, 53, 33, 96, 57, 60, 100);
  world.sunPillars.push({ x: 55.5, y: 92, z: 98.5, name: 'Shrine Shaft' });
  put(world, 55, 29, 98, MIRROR, 5);
  put(world, 55, 28, 98, SLATE);
  for (let x = 52; x <= 54; x++) for (let z = 96; z <= 100; z++) put(world, x, 29, z, AIR);
  put(world, 66, 29, 98, PRISM, 0);
  put(world, 66, 28, 98, SLATE);
  // The violet ray lands on a crystal dais; the cyan ray crosses a shallow mirror pool.
  for (let x = 63; x <= 69; x++) for (let z = 95; z <= 101; z++) {
    if ((Math.abs(x - 66) + Math.abs(z - 98)) <= 2) put(world, x, y0 + 1, z, ((x + z) % 3 === 0) ? SUNSTONE : CRYSTAL);
  }
  put(world, 66, y0 + 2, 98, SUNSTONE);
  for (const [x, z, h] of [[60, 91, 3], [71, 91, 2], [58, 105, 2], [73, 105, 2]]) {
    for (let k = 0; k < h; k++) put(world, x, y0 + 1 + k, z, k === h - 1 ? SUNSTONE : CRYSTAL);
  }
  // A still pool catches the cyan ray, with a low crystal rim.
  for (let z = 94; z <= 99; z++) for (let x = 71; x <= 76; x++) put(world, x, y0 + 1, z, WATER);
  for (const [x, z] of [[70, 93], [77, 96], [70, 100], [73, 92]]) put(world, x, y0 + 1, z, CRYSTAL);
  scene.selected = 5;
  const pos = [64.5, 27.4, 106.4], target = [66, 28.7, 97];
  scene.camera = { pos, fov: 1.44, ...aim(pos, target) };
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
  const pos = [81, 58.5, 82], target = [64, 52.4, 74];
  scene.camera = { pos, fov: 1.26, ...aim(pos, target) };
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
  // Slender crystal brackets under the optics (never on a beam path).
  for (const [x, y, z] of [[56, 53, 33], [64, 53, 33], [72, 63, 33], [64, 63, 33], [80, 73, 43], [64, 73, 43], [64, 53, 30], [64, 63, 30], [64, 73, 38]]) {
    for (let k = 1; k <= 3; k++) put(world, x, y - k - 0, z + 0, k === 3 ? SUNSTONE : SLATE);
  }
  scene.selected = 4;
  scene.overlay = true;
  scene.camera = { pos: [43, 63, 67], fov: 1.32, ...aim([43, 63, 67], [64, 62, 22]) };
}
