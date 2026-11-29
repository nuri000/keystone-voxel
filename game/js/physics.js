// First-person movement: gravity, jump with coyote time, swimming, and rock-solid axis-separated
// AABB collision against voxels (and powered hard-light cells) with zero edge snagging.

import { PLAYER, WATER } from './config.js';

const EPS = 0.0015;
const SUBSTEP = 0.2;

export function createPlayer(spawn) {
  return {
    pos: [spawn.x, spawn.y, spawn.z],
    vel: [0, 0, 0],
    yaw: spawn.yaw ?? Math.PI,
    pitch: spawn.pitch ?? 0,
    onGround: false,
    inWater: false,
    coyote: 0,
    jumpBuffer: 0,
    bob: 0,
    bobPhase: 0,
    sprint: false,
    distance: 0,
  };
}

export function playerAABB(pos, width = PLAYER.width, height = PLAYER.height) {
  const r = width / 2;
  return {
    min: [pos[0] - r, pos[1], pos[2] - r],
    max: [pos[0] + r, pos[1] + height, pos[2] + r],
  };
}

export function overlapsSolid(world, min, max) {
  const x0 = Math.floor(min[0] + EPS), x1 = Math.floor(max[0] - EPS);
  const y0 = Math.floor(min[1] + EPS), y1 = Math.floor(max[1] - EPS);
  const z0 = Math.floor(min[2] + EPS), z1 = Math.floor(max[2] - EPS);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (world.isSolid(x, y, z)) return true;
      }
    }
  }
  return false;
}

/** Move one axis and clamp against the nearest blocking voxel plane. */
function moveAxis(world, player, axis, delta) {
  const p = player.pos;
  const r = PLAYER.width / 2;
  const h = PLAYER.height;
  if (delta === 0) return false;
  const steps = Math.max(1, Math.ceil(Math.abs(delta) / SUBSTEP));
  const step = delta / steps;
  let hit = false;
  for (let s = 0; s < steps; s++) {
    p[axis] += step;
    const min = [p[0] - r, p[1], p[2] - r];
    const max = [p[0] + r, p[1] + h, p[2] + r];
    if (!overlapsSolid(world, min, max)) continue;
    hit = true;
    if (axis === 0) {
      if (step > 0) {
        const vx = Math.floor(max[0] - EPS);
        p[0] = Math.min(p[0], vx - r - EPS);
      } else {
        const vx = Math.floor(min[0] + EPS);
        p[0] = Math.max(p[0], vx + 1 + r + EPS);
      }
      player.vel[0] = 0;
    } else if (axis === 1) {
      if (step > 0) {
        const vy = Math.floor(max[1] - EPS);
        p[1] = Math.min(p[1], vy - h - EPS);
      } else {
        const vy = Math.floor(min[1] + EPS);
        p[1] = Math.max(p[1], vy + 1 + EPS);
        player.onGround = true;
      }
      player.vel[1] = 0;
    } else {
      if (step > 0) {
        const vz = Math.floor(max[2] - EPS);
        p[2] = Math.min(p[2], vz - r - EPS);
      } else {
        const vz = Math.floor(min[2] + EPS);
        p[2] = Math.max(p[2], vz + 1 + r + EPS);
      }
      player.vel[2] = 0;
    }
    break;
  }
  return hit;
}

export function stepPlayer(world, player, input, dt) {
  const p = player.pos;
  const v = player.vel;
  const feetBlock = world.get(Math.floor(p[0]), Math.floor(p[1] + 0.2), Math.floor(p[2]));
  player.inWater = feetBlock === WATER || world.get(Math.floor(p[0]), Math.floor(p[1] + 1.0), Math.floor(p[2])) === WATER;

  // Desired horizontal velocity in the yaw frame.
  const forward = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
  const strafe = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  // The camera's right vector is (-cos yaw, 0, sin yaw), so D (strafe +1) must move along that
  // vector: +X while facing -Z, -X while facing +Z.
  let wx = sin * forward - cos * strafe;
  let wz = cos * forward + sin * strafe;
  const wl = Math.hypot(wx, wz);
  if (wl > 0) { wx /= wl; wz /= wl; }
  player.sprint = Boolean(input.sprint) && forward > 0;
  let speed = player.sprint ? PLAYER.sprint : PLAYER.speed;
  if (player.inWater) speed *= 0.62;
  const targetX = wx * speed;
  const targetZ = wz * speed;
  const accel = player.onGround ? 16 : 6;
  const k = 1 - Math.exp(-accel * dt);
  v[0] += (targetX - v[0]) * k;
  v[2] += (targetZ - v[2]) * k;

  if (player.inWater) {
    v[1] -= PLAYER.gravity * 0.28 * dt;
    v[1] = Math.max(v[1], -3.2);
    if (input.jump) v[1] = Math.min(v[1] + 22 * dt, 3.0);
    v[0] *= 1 - 2.5 * dt;
    v[2] *= 1 - 2.5 * dt;
  } else {
    v[1] -= PLAYER.gravity * dt;
    if (v[1] < -40) v[1] = -40;
    if (input.jump) player.jumpBuffer = 0.14;
  }

  player.coyote = player.onGround ? 0.1 : Math.max(0, player.coyote - dt);
  // Spend the buffered jump before ageing it: at a low frame rate dt alone can exceed the
  // 0.14 s buffer, which would otherwise swallow a perfectly timed Space press.
  if (player.jumpBuffer > 0 && player.coyote > 0) {
    v[1] = PLAYER.jump;
    player.jumpBuffer = 0;
    player.coyote = 0;
    player.onGround = false;
  }
  player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);

  player.onGround = false;
  moveAxis(world, player, 0, v[0] * dt);
  moveAxis(world, player, 2, v[2] * dt);
  moveAxis(world, player, 1, v[1] * dt);

  // Ground probe, so standing still still counts as grounded.
  if (!player.onGround && v[1] <= 0) {
    const min = [p[0] - PLAYER.width / 2, p[1] - 0.06, p[2] - PLAYER.width / 2];
    const max = [p[0] + PLAYER.width / 2, p[1] - 0.001, p[2] + PLAYER.width / 2];
    if (overlapsSolid(world, min, max)) {
      player.onGround = true;
      if (v[1] < 0) v[1] = 0;
    }
  }

  const horizontalSpeed = Math.hypot(v[0], v[2]);
  player.distance += horizontalSpeed * dt;
  if (player.onGround && horizontalSpeed > 0.4) {
    player.bobPhase += dt * (player.sprint ? 13 : 9);
    player.bob += (Math.sin(player.bobPhase) * 0.035 * Math.min(1, horizontalSpeed / 4) - player.bob) * Math.min(1, dt * 14);
  } else {
    player.bob += (0 - player.bob) * Math.min(1, dt * 8);
  }
  if (p[1] < -2) {
    p[1] = 96;
    v[1] = 0;
  }
}

export function eyePosition(player) {
  return [player.pos[0], player.pos[1] + PLAYER.eye + player.bob, player.pos[2]];
}
