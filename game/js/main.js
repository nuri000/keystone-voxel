// SOLPRISM's boot and loop: generate the canyon, bake the optical network, then run title, play,
// pause, victory and eclipse states. Owns input, mining, placing, rotating, crafting, the eclipse
// timer and the screenshot runner used for the four real renders in screenshots/.

import {
  WORLD, SPAWN, BEACON, STEP, MAX_FRAME, ECLIPSE_SECONDS, HOTBAR, OPTICAL, BLOCKS,
  AIR, WATER, MIRROR, PRISM, LENS, RESONATOR, QUARTZ, SHARD_ORE, SPECTRUM, CRAFT_COST,
  BASALT, SLATE, MESA, SUNSTONE, MOUSE_SENSITIVITY, MOUSE_SPIKE_PX, SENSITIVITY_MIN, SENSITIVITY_MAX,
} from './config.js';
import { World, packKey } from './world.js';
import { generateWorld } from './worldgen.js';
import { traceOptics } from './optics.js';
import { bakeLight } from './lighting.js';
import { createRenderer } from './renderer.js';
import { createPlayer, stepPlayer, eyePosition, playerAABB, overlapsSolid } from './physics.js';
import { createAudio } from './audio.js';
import { createUI } from './ui.js';
import { stageShot } from './shots.js';
import { directionFromAngles, viewProjection } from './math.js';

const params = new URLSearchParams(window.location.search);
const shotName = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const SEED = Number.isInteger(seedParam) ? seedParam : 20261129;

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
const audio = createAudio();
const ui = createUI(document.getElementById('ui'), { start: startGame, resume: resumeGame, restart: restartGame, sensitivity: setSensitivity });

let world;
let light;
let network;
let player;
let particles = [];
let mining = { x: -1, y: -1, z: -1, progress: 0, active: false };
let shotScene = null;
let shotFrames = 0;

const state = {
  mode: 'title',
  elapsed: 0,
  shards: 2,
  placed: 0,
  selected: 0,
  overlay: false,
  titleTime: 0,
  time: 0,
  flash: 0,
  victoryT: 0,
  winStarted: false,
  placeRot: { [MIRROR]: 0, [PRISM]: 0, [RESONATOR]: 0 },
  lastHud: 0,
  eclipseBeat: 0,
  frame: 0,
  sensitivity: MOUSE_SENSITIVITY,
  swing: 0,
  swingKind: 'place',
};

try {
  const saved = Number(localStorage.getItem('solprism.sensitivity'));
  if (Number.isFinite(saved) && saved >= SENSITIVITY_MIN && saved <= SENSITIVITY_MAX) state.sensitivity = saved;
} catch { /* storage is optional */ }

// A usable starting kit: structural stock for bridging and building, plus enough optics to experiment.
function freshInventory() {
  return {
    [BASALT]: 32, [SLATE]: 32, [MESA]: 24, [QUARTZ]: 8,
    [MIRROR]: 4, [PRISM]: 2, [LENS]: 1, [RESONATOR]: 2, [SUNSTONE]: 8,
  };
}
const inventory = freshInventory();

const PARTICLE_COLORS = {
  1: [0.16, 0.18, 0.26], 2: [0.24, 0.28, 0.38], 3: [0.5, 0.31, 0.19], 4: [0.6, 0.42, 0.24],
  5: [0.55, 0.95, 0.98], 7: [0.6, 0.9, 1.0], 8: [0.85, 0.7, 1.0], 9: [0.4, 0.95, 0.85],
  10: [1.0, 0.5, 0.9], 11: [1.0, 0.8, 0.35], 13: [0.7, 0.45, 1.0], 14: [0.4, 0.55, 0.4],
  15: [1.0, 0.8, 0.35], 17: [0.45, 1.0, 1.0], 19: [1.0, 0.8, 0.4],
};

boot();

function boot() {
  world = new World(SEED);
  generateWorld(world, SEED);
  const spawnY = world.surfaceAt(Math.floor(SPAWN.x), Math.floor(SPAWN.z)) + 1.05;
  player = createPlayer({ x: SPAWN.x, y: spawnY, z: SPAWN.z, yaw: SPAWN.yaw, pitch: SPAWN.pitch });
  refreshOptics();
  renderer.updateChunks(world, light, player.pos, true);
  ui.setHotbar(state.selected);
  ui.setCounts(inventory);
  ui.setSpectrum(network.lit);
  ui.setEclipse(0, ECLIPSE_SECONDS, state.shards);
  ui.setSensitivity(state.sensitivity);
  ui.setMode('title');

  if (shotName) runShot(shotName);
  else {
    requestAnimationFrame(frame);
    setTimeout(() => ui.hideBoot(), 120);
  }
}

function refreshOptics() {
  const prevLit = network ? { ...network.lit } : {};
  const prevBridges = network ? network.bridges.length : 0;
  network = traceOptics(world, state.time);
  light = bakeLight(world, network.seeds);
  renderer.setNetwork(world, network);
  for (const c of ['cyan', 'amber', 'violet']) {
    if (network.lit[c] && !prevLit[c]) audio.chime(network.stats.bounces, c);
  }
  if (network.bridges.length > prevBridges) audio.bridge();
  ui.setSpectrum(network.lit);
}

function lockPointer() {
  try {
    const p = canvas.requestPointerLock?.();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* pointer lock is optional; the mouse just stays free */ }
}

function startGame() {
  audio.start();
  state.mode = 'play';
  ui.setMode('play');
  lockPointer();
}

function resumeGame() {
  state.mode = 'play';
  ui.setMode('play');
  lockPointer();
}

function restartGame() {
  world = new World(SEED);
  generateWorld(world, SEED);
  const spawnY = world.surfaceAt(Math.floor(SPAWN.x), Math.floor(SPAWN.z)) + 1.05;
  player = createPlayer({ x: SPAWN.x, y: spawnY, z: SPAWN.z, yaw: SPAWN.yaw, pitch: SPAWN.pitch });
  particles = [];
  mining = { x: -1, y: -1, z: -1, progress: 0, active: false };
  network = null;
  Object.assign(state, {
    mode: 'play', elapsed: 0, shards: 2, placed: 0, overlay: false, selected: 0,
    flash: 0, victoryT: 0, winStarted: false, time: 0,
    placeRot: { [MIRROR]: 0, [PRISM]: 0, [RESONATOR]: 0 },
  });
  for (const k of Object.keys(inventory)) delete inventory[k];
  Object.assign(inventory, freshInventory());
  refreshOptics();
  renderer.updateChunks(world, light, player.pos, true);
  ui.setHotbar(state.selected);
  ui.setCounts(inventory);
  ui.setEclipse(0, ECLIPSE_SECONDS, state.shards);
  ui.setOverlay(false);
  ui.setMode('play');
  audio.start();
  lockPointer();
}

function restartFromTitle() {
  restartGame();
}

function restartGameFromMenu() {
  restartGame();
}

// Two names are used by the UI; keep the exported callbacks simple.

const listener = { jump: false, forward: false, back: false, left: false, right: false, sprint: false };
let miningHeld = false;

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
  if (state.mode === 'title' && (e.code === 'Enter' || e.code === 'Space')) { startGame(); return; }
  if (state.mode === 'won' || state.mode === 'lost') {
    if (e.code === 'KeyR' || e.code === 'Enter') restartGame();
    return;
  }
  if (e.code === 'Escape') {
    if (state.mode === 'play') pauseGame();
    else if (state.mode === 'pause') resumeGame();
    return;
  }
  if (e.code === 'KeyW') listener.forward = true;
  if (e.code === 'KeyS') listener.back = true;
  if (e.code === 'KeyA') listener.left = true;
  if (e.code === 'KeyD') listener.right = true;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') listener.sprint = true;
  if (e.code === 'Space') listener.jump = true;
  if (state.mode !== 'play') return;
  if (e.repeat) return;
  if (/^Digit[1-9]$/.test(e.code)) selectSlot(Number(e.code.slice(5)) - 1);
  if (e.code === 'KeyV') {
    state.overlay = !state.overlay;
    ui.setOverlay(state.overlay);
    ui.toast(state.overlay ? 'optical overlay on' : 'optical overlay off');
  }
  if (e.code === 'KeyR') rotateOptical();
  if (e.code === 'KeyC') craft();
});

function selectSlot(index) {
  if (state.mode !== 'play') return;
  const next = ((index % HOTBAR.length) + HOTBAR.length) % HOTBAR.length;
  if (next === state.selected) return;
  state.selected = next;
  ui.setHotbar(next);
}

window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyW') listener.forward = false;
  if (e.code === 'KeyS') listener.back = false;
  if (e.code === 'KeyA') listener.left = false;
  if (e.code === 'KeyD') listener.right = false;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') listener.sprint = false;
  if (e.code === 'Space') listener.jump = false;
});

function setSensitivity(value) {
  const v = Math.max(SENSITIVITY_MIN, Math.min(SENSITIVITY_MAX, Number(value) || MOUSE_SENSITIVITY));
  state.sensitivity = v;
  ui.setSensitivity(v);
  try { localStorage.setItem('solprism.sensitivity', String(v)); } catch { /* storage is optional */ }
}

window.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas || state.mode !== 'play') return;
  // Ignore pointer-lock spikes (Alt-Tab resets, browser jumps) and clamp each event.
  const mx = Math.max(-MOUSE_SPIKE_PX, Math.min(MOUSE_SPIKE_PX, e.movementX || 0));
  const my = Math.max(-MOUSE_SPIKE_PX, Math.min(MOUSE_SPIKE_PX, e.movementY || 0));
  player.yaw -= mx * state.sensitivity;
  player.pitch -= my * state.sensitivity;
  player.pitch = Math.max(-1.52, Math.min(1.52, player.pitch));
});

canvas.addEventListener('wheel', (e) => {
  if (state.mode !== 'play') return;
  e.preventDefault();
  const dir = Math.sign(e.deltaY);
  if (dir !== 0) selectSlot(state.selected + dir);
}, { passive: false });

// Right-click never opens the browser menu anywhere in the game.
window.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (state.mode === 'title') { startGame(); return; }
  if (state.mode === 'pause') return;
  if (document.pointerLockElement !== canvas) {
    if (state.mode === 'play') lockPointer();
    return;
  }
  if (e.button === 0) miningHeld = true;
  if (e.button === 2) {
    e.preventDefault();
    placeBlock();
  }
});
document.addEventListener('pointerdown', (e) => {
  // Some browsers deliver the click on the locked document instead of the canvas.
  if (e.button === 2 && e.target !== canvas && state.mode === 'play' && document.pointerLockElement === canvas) placeBlock();
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) miningHeld = false;
});
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== canvas && state.mode === 'play') pauseGame();
});

function pauseGame() {
  if (state.mode !== 'play') return;
  state.mode = 'pause';
  miningHeld = false;
  ui.setMode('pause');
  if (document.pointerLockElement === canvas) document.exitPointerLock?.();
}

function currentHit(reach = 6.5) {
  const eye = eyePosition(player);
  const dir = directionFromAngles(player.yaw, player.pitch);
  const hit = world.raycast(eye[0], eye[1], eye[2], dir[0], dir[1], dir[2], reach, 'solid');
  if (!hit) return null;
  if (world.hardlight.has(packKey(hit.x, hit.y, hit.z))) return null;
  return hit;
}

function breakAt(hit) {
  const id = world.get(hit.x, hit.y, hit.z);
  if (id === AIR || id === WATER) return;
  const def = BLOCKS[id];
  world.set(hit.x, hit.y, hit.z, AIR);
  spawnParticles(hit.x, hit.y, hit.z, id, 16);
  audio.breakBlock();
  inventory[id] = Math.min(99, (inventory[id] ?? 0) + 1);
  state.swing = 1;
  state.swingKind = 'mine';
  if (def.shard) {
    state.shards += 1;
    state.elapsed = Math.max(0, state.elapsed - 14);
    audio.shard();
    ui.toast('quartz shard +1 · +14s of light');
  }
  refreshOptics();
  ui.setCounts(inventory);
}

/** The cell RMB would fill, with the active block and whether that placement is legal. */
function placementTarget() {
  if (state.mode !== 'play') return null;
  const hit = currentHit();
  if (!hit) return null;
  const x = hit.x + hit.nx, y = hit.y + hit.ny, z = hit.z + hit.nz;
  const id = HOTBAR[state.selected];
  if (!id) return null;
  const rot = id === MIRROR ? state.placeRot[MIRROR] : id === PRISM ? state.placeRot[PRISM] : id === RESONATOR ? state.placeRot[RESONATOR] : 0;
  let reason = '';
  if (y < 0 || y >= WORLD.y) reason = 'out of reach';
  else if (world.hardlight.has(packKey(x, y, z))) reason = 'blocked by hard light';
  else if (world.get(x, y, z) !== AIR && world.get(x, y, z) !== WATER) reason = 'blocked';
  else if ((inventory[id] ?? 0) <= 0) reason = `out of ${BLOCKS[id].name.toLowerCase()} — press C to craft`;
  else if (cellOverlapsPlayer(x, y, z)) reason = 'too close';
  return { x, y, z, id, rot, valid: reason === '', reason, hit };
}

/** True only when the cell intrudes into the player's body, not merely touches its bounding box. */
function cellOverlapsPlayer(x, y, z) {
  const box = playerAABB(player.pos);
  const inset = 0.02;
  return box.min[0] + inset < x + 1 && box.max[0] - inset > x
    && box.min[1] + inset < y + 1 && box.max[1] - inset > y
    && box.min[2] + inset < z + 1 && box.max[2] - inset > z;
}

function placeBlock() {
  const target = placementTarget();
  if (!target) return;
  if (!target.valid) {
    ui.toast(target.reason);
    return;
  }
  const { x, y, z, id, rot } = target;
  world.set(x, y, z, id);
  if (OPTICAL.has(id)) world.setRotation(x, y, z, rot);
  inventory[id] = Math.max(0, (inventory[id] ?? 0) - 1);
  state.placed += 1;
  state.swing = 1;
  state.swingKind = 'place';
  audio.place();
  refreshOptics();
  ui.setCounts(inventory);
}

function rotateOptical() {
  const hit = currentHit();
  if (hit) {
    const id = world.get(hit.x, hit.y, hit.z);
    if (OPTICAL.has(id)) {
      const rot = world.rotationAt(hit.x, hit.y, hit.z) + 1;
      world.setRotation(hit.x, hit.y, hit.z, rot);
      refreshOptics();
      audio.rotate();
      ui.toast(`${BLOCKS[id].name} turned`);
      return;
    }
  }
  const id = HOTBAR[state.selected];
  if (OPTICAL.has(id)) {
    state.placeRot[id] = (state.placeRot[id] ?? 0) + 1;
    audio.rotate();
    ui.toast(`next ${BLOCKS[id].name.toLowerCase()} turned`);
  } else {
    ui.toast('aim at an optic to rotate it');
  }
}

function craft() {
  if (state.shards < CRAFT_COST) {
    ui.toast(`need ${CRAFT_COST} quartz shards — mine glowing veins`);
    return;
  }
  const id = HOTBAR[state.selected];
  const target = OPTICAL.has(id) ? id : MIRROR;
  state.shards -= CRAFT_COST;
  inventory[target] = (inventory[target] ?? 0) + 1;
  audio.rotate();
  ui.toast(`${BLOCKS[target].name.toLowerCase()} crafted`);
  ui.setCounts(inventory);
}

function spawnParticles(x, y, z, id, count) {
  const c = PARTICLE_COLORS[id] ?? [0.8, 0.8, 0.8];
  for (let i = 0; i < count; i++) {
    particles.push({
      x: x + Math.random(), y: y + Math.random(), z: z + Math.random(),
      vx: (Math.random() - 0.5) * 4, vy: 1.5 + Math.random() * 4, vz: (Math.random() - 0.5) * 4,
      life: 0.5 + Math.random() * 0.7, maxLife: 1.2,
      color: [c[0] * (0.8 + Math.random() * 0.5), c[1] * (0.8 + Math.random() * 0.5), c[2] * (0.8 + Math.random() * 0.5)],
      phase: Math.random() * 6,
    });
  }
  if (particles.length > 300) particles = particles.slice(-300);
}

function updateParticles(dt) {
  for (const p of particles) {
    p.life -= dt;
    p.vy -= 16 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.vx *= 0.98;
    p.vz *= 0.98;
  }
  particles = particles.filter((p) => p.life > 0);
}

function updatePlay(dt) {
  if (state.mode === 'play') {
    stepPlayer(world, player, listener, dt);
    state.elapsed += dt;
    state.time += dt;
    if (player.onGround && Math.hypot(player.vel[0], player.vel[2]) > 1) audio.step(player.sprint);

    if (miningHeld) {
      const hit = currentHit();
      if (hit) {
        const id = world.get(hit.x, hit.y, hit.z);
        const def = BLOCKS[id];
        if (def.solid && id !== AIR) {
          if (mining.x !== hit.x || mining.y !== hit.y || mining.z !== hit.z) {
            mining = { x: hit.x, y: hit.y, z: hit.z, progress: 0, active: true };
          }
          const hardness = Math.max(0.25, def.hardness ?? 1);
          mining.progress += dt / hardness;
          audio.mine(mining.progress);
          if (mining.progress >= 1) {
            breakAt(hit);
            mining = { x: -1, y: -1, z: -1, progress: 0, active: false };
          }
        }
      } else {
        mining.progress = Math.max(0, mining.progress - dt * 2);
      }
    } else {
      mining = { x: -1, y: -1, z: -1, progress: 0, active: false };
    }

    const feet = world.get(Math.floor(player.pos[0]), Math.floor(player.pos[1] + 0.2), Math.floor(player.pos[2]));
    if ((feet === WATER && player.pos[1] < 13) || player.pos[1] < 4) {
      loseGame();
    }
    if (state.elapsed >= ECLIPSE_SECONDS) loseGame();
    if (network.lit.cyan && network.lit.amber && network.lit.violet && !state.winStarted) winSequence();

    const eclipse = state.elapsed / ECLIPSE_SECONDS;
    if (eclipse > 0.72) {
      state.eclipseBeat += dt;
      if (state.eclipseBeat > 1.6 - eclipse * 0.8) {
        state.eclipseBeat = 0;
        audio.heartbeat(eclipse);
      }
    }
    audio.eclipse(eclipse);
  } else if (state.mode === 'victory') {
    state.victoryT += dt;
    state.time += dt;
    state.flash = Math.max(0, state.flash - dt * 0.45);
    const target = [BEACON.x + 0.5, 84, BEACON.z + 0.5];
    const eye = eyePosition(player);
    const dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2];
    const dist = Math.hypot(dx, dy, dz) || 1;
    const wantYaw = Math.atan2(dx, dz);
    const wantPitch = Math.asin(dy / dist);
    player.yaw += Math.atan2(Math.sin(wantYaw - player.yaw), Math.cos(wantYaw - player.yaw)) * Math.min(1, dt * 2.4);
    player.pitch += (wantPitch - player.pitch) * Math.min(1, dt * 2.4);
    if (state.victoryT > 2.4 && state.mode === 'victory') {
      state.mode = 'won';
      ui.setMode('won', endStats());
      audio.win();
      if (document.pointerLockElement === canvas) document.exitPointerLock?.();
    }
  } else if (state.mode === 'won' || state.mode === 'lost') {
    state.time += dt;
    state.flash = Math.max(0, state.flash - dt * 0.3);
  }
  state.swing = Math.max(0, state.swing - dt * 3.6);
  updateParticles(dt);
  if (state.mode === 'title') {
    state.titleTime += dt;
    state.time += dt;
  }
  state.frame++;
}

function winSequence() {
  state.winStarted = true;
  state.mode = 'victory';
  state.victoryT = 0;
  state.flash = 1.6;
  miningHeld = false;
  if (document.pointerLockElement === canvas) document.exitPointerLock?.();
  const cx = BEACON.x + 0.5, cz = BEACON.z + 0.5;
  network.beams.push(
    { a: [cx, 94, cz], b: [cx, 220, cz], color: 'gold', intensity: 1.6, width: 0.55, bounces: 0 },
    { a: [cx - 0.7, 94, cz], b: [cx - 0.7, 190, cz], color: 'cyan', intensity: 1.1, width: 0.22, bounces: 0 },
    { a: [cx + 0.7, 94, cz], b: [cx + 0.7, 190, cz], color: 'amber', intensity: 1.1, width: 0.22, bounces: 0 },
    { a: [cx, 94, cz - 0.7], b: [cx, 180, cz - 0.7], color: 'violet', intensity: 1.1, width: 0.22, bounces: 0 },
  );
  renderer.setNetwork(world, network);
  audio.win();
  ui.toast('the beacon ignites');
}

function loseGame() {
  if (state.mode !== 'play' && state.mode !== 'victory') return;
  state.mode = 'lost';
  miningHeld = false;
  audio.lose();
  ui.setMode('lost', endStats());
  if (document.pointerLockElement === canvas) document.exitPointerLock?.();
}

function endStats() {
  return {
    time: formatTime(state.elapsed),
    shards: state.shards,
    bounces: network?.stats.bounces ?? 0,
    placed: state.placed,
    lit: network?.lit ?? {},
  };
}

function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function titleCamera() {
  // A slow orbit around the spawn shelf: the two sun pillars frame the wordmark at the edges while
  // the beacon's crown glow sits behind the title scrim.
  const a = state.titleTime * 0.08 + 0.9;
  const pos = [64.5 + Math.sin(a) * 0.9, 50.4 + Math.sin(a * 0.7) * 0.3, 92.5 + Math.cos(a) * 0.7];
  const target = [64.5, 43.0, 52];
  const dx = target[0] - pos[0], dy = target[1] - pos[1], dz = target[2] - pos[2];
  const dist = Math.hypot(dx, dy, dz);
  return { pos, yaw: Math.atan2(dx, dz), pitch: Math.asin(dy / dist), fov: 1.52 };
}

function playCamera() {
  const pos = eyePosition(player);
  return { pos, yaw: player.yaw, pitch: player.pitch, fov: player.sprint ? 1.3 : 1.24 };
}

function updateHud() {
  ui.setEclipse(state.elapsed, ECLIPSE_SECONDS, state.shards);
  ui.setCounts(inventory);
  ui.setCraft(state.shards >= CRAFT_COST);
  const hit = state.mode === 'play' ? currentHit() : null;
  const id = hit ? world.get(hit.x, hit.y, hit.z) : HOTBAR[state.selected];
  const mode = id === MIRROR ? 'mirror' : id === PRISM ? 'prism' : id === LENS ? 'lens' : id === RESONATOR ? 'resonator' : 'none';
  const rot = hit && OPTICAL.has(id) ? world.rotationAt(hit.x, hit.y, hit.z) : (state.placeRot[id] ?? 0);
  ui.setCrosshair(mode, rot, mining.progress);
  ui.setOverlay(state.overlay);
}

function renderCamera(camera) {
  const live = state.mode === 'play' && !shotName;
  const target = live ? placementTarget() : null;
  const swing = live ? Math.max(state.swing, mining.active ? 0.4 + 0.3 * Math.abs(Math.sin(state.time * 11)) : 0) : 0;
  renderer.render({
    world,
    camera,
    time: state.time,
    eclipse: Math.min(1, Math.max(0, state.elapsed / ECLIPSE_SECONDS)),
    network,
    overlay: state.overlay,
    target,
    held: live ? { id: HOTBAR[state.selected], swing, bobPhase: player.bobPhase, sprint: player.sprint } : null,
    selection: live && mining.active ? { x: mining.x, y: mining.y, z: mining.z, progress: mining.progress } : null,
    particles,
    flash: state.flash,
  });
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(MAX_FRAME, Math.max(0, (now - frame.last) / 1000));
  frame.last = now;
  if (shotName) { renderShot(); return; }
  updatePlay(dt);
  if (state.mode === 'title') renderCamera(titleCamera());
  else renderCamera(playCamera());
  renderer.updateChunks(world, light, player.pos);
  updateHud();
}
frame.last = performance.now();

function runShot(name) {
  shotScene = stageShot(name, world);
  // Reset any state inherited from setup.
  state.mode = shotScene.mode;
  state.overlay = shotScene.overlay;
  state.selected = shotScene.selected;
  state.elapsed = ECLIPSE_SECONDS * shotScene.eclipse;
  state.shards = shotScene.shards ?? state.shards;
  state.time = shotScene.time;
  network = null;
  refreshOptics();
  renderer.updateChunks(world, light, shotScene.camera.pos, true);
  ui.setHotbar(state.selected);
  ui.setCounts(inventory);
  ui.setSpectrum(network.lit);
  ui.setEclipse(state.elapsed, ECLIPSE_SECONDS, state.shards);
  ui.setCraft(true);
  ui.setOverlay(state.overlay);
  ui.setMode(shotScene.mode === 'title' ? 'title' : 'play');
  if (shotScene.mode === 'title') {
    state.titleTime = 3.2;
  }
  const paint = () => {
    const camera = shotScene.mode === 'title' ? (shotScene.camera ?? titleCamera()) : playCameraForShot();
    renderCamera(camera);
    updateHud();
    shotFrames++;
    if (shotFrames < 3) requestAnimationFrame(paint);
    else {
      ui.hideBoot();
      window.__shotReady = true;
    }
  };
  requestAnimationFrame(paint);
}

function playCameraForShot() {
  return shotScene.camera;
}

// A tiny read-only surface for the automated Chromium playtest. Only present with ?test=1, and it
// exposes what the test must observe (position, slots, inventory, rotations) rather than controls.
if (params.get('test') === '1') {
  window.__solTest = {
    snapshot: () => ({
      mode: state.mode,
      elapsed: state.elapsed,
      pos: player.pos.slice(),
      vel: player.vel.slice(),
      input: { ...listener },
      yaw: player.yaw,
      pitch: player.pitch,
      onGround: player.onGround,
      overlay: state.overlay,
      beams: network.stats.beams,
      bounces: network.stats.bounces,
      beamSig: Number(network.beams.reduce((sum, b) => sum + b.a[0] * 1.3 + b.a[1] * 7.1 + b.a[2] * 11.7 + b.b[0] * 17.9 + b.b[1] * 23.3 + b.b[2] * 29.1, 0).toFixed(3)),
      rendered: renderer.getDebug(),
      selected: state.selected,
      selectedId: HOTBAR[state.selected],
      slot: [...document.querySelectorAll('#hotbar .slot')].findIndex((n) => n.classList.contains('sel')),
      inventory: { ...inventory },
      placed: state.placed,
      shards: state.shards,
      sensitivity: state.sensitivity,
      lit: { ...network.lit },
      hardlight: world.hardlight.size,
      mining: { ...mining },
    }),
    blockAt: (x, y, z) => world.get(x, y, z),
    rotationAt: (x, y, z) => world.rotationAt(x, y, z),
    hit: () => currentHit(),
    target: () => placementTarget(),
    aimAt: (x, y, z) => {
      const eye = eyePosition(player);
      const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2];
      const dist = Math.hypot(dx, dy, dz) || 1;
      player.yaw = Math.atan2(dx, dz);
      player.pitch = Math.asin(Math.max(-1, Math.min(1, dy / dist)));
    },
    setPitch: (v) => { player.pitch = v; },
    teleport: (x, y, z, yaw = player.yaw, pitch = player.pitch) => {
      player.pos = [x, y, z];
      player.vel = [0, 0, 0];
      player.yaw = yaw;
      player.pitch = pitch;
    },
    // Staging helpers, only under ?test=1: used to verify optics, powered bridges and the win
    // loop without asking the harness to hand-build a puzzle for several minutes.
    setBlock: (x, y, z, id, rot = 0) => {
      world.set(x, y, z, id);
      world.setRotation(x, y, z, rot);
      refreshOptics();
    },
    addSunPillar: (x, y, z) => {
      world.sunPillars.push({ x, y, z, name: 'Test Pillar' });
      refreshOptics();
    },
    clearSunPillars: () => {
      world.sunPillars = world.sunPillars.filter((p) => p.name !== 'Test Pillar');
      refreshOptics();
    },
    hardlightCells: () => {
      // packKey shifts (z + 1024) by 22 bits, so that offset itself overflows 32 bits and the
      // z field stores only z (0..127). Read the fields back with unsigned shifts.
      const out = [];
      for (const k of world.hardlight) {
        out.push([(k & 0x7ff) - 1024, ((k >>> 11) & 0x7ff) - 1024, (k >>> 22) & 0x3ff]);
      }
      return out;
    },
  };
}
