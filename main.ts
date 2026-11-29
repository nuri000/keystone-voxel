// SOLPRISM's hand-in program (Node 22, standard library only). It copies the browser game in
// game/ and the four real renders in screenshots/ to the output directory, runs a deterministic
// headless simulation of the world + optical network so the submission is verified before it is
// written, and then builds dossier.json with make.fun's vendored library.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import { DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';
import { World } from './game/js/world.js';
import { generateWorld } from './game/js/worldgen.js';
import { traceOptics } from './game/js/optics.js';
import { bakeLight } from './game/js/lighting.js';
import { stageShot } from './game/js/shots.js';
import { createPlayer, stepPlayer } from './game/js/physics.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const SEED = 20261129;

type Checks = { ok: boolean; lines: string[] };

/** Run the exact simulation the browser runs: generate, trace, bake and move a player. */
function simulate(): Checks {
  const lines: string[] = [];
  let ok = true;
  const check = (name: string, pass: boolean, detail: string) => {
    lines.push(`  ${pass ? 'ok  ' : 'FAIL'}  ${name}: ${detail}`);
    if (!pass) ok = false;
  };

  const t0 = performance.now();
  const world = new World(SEED);
  generateWorld(world, SEED);
  let blocks = 0, quartz = 0, shards = 0, water = 0;
  for (const id of world.data) {
    if (id !== 0) blocks++;
    if (id === 5) quartz++;
    if (id === 17) shards++;
    if (id === 6) water++;
  }
  const genMs = performance.now() - t0;

  const starter = traceOptics(world, 0);
  const starterLight = bakeLight(world, starter.seeds);
  let baked = 0;
  for (let i = 0; i < starterLight.r.length; i++) if (starterLight.r[i] | starterLight.g[i] | starterLight.b[i]) baked++;

  check('world', blocks > 400_000, `${blocks.toLocaleString('en-US')} solid blocks, ${quartz.toLocaleString('en-US')} quartz, ${shards.toLocaleString('en-US')} shard ore, ${water.toLocaleString('en-US')} water; ${genMs.toFixed(0)} ms`);
  check('starter optics', starter.beams.length >= 4, `${starter.beams.length} beam segments, ${starter.stats.activations} activations`);
  check('baked light', baked > 10_000, `${baked.toLocaleString('en-US')} lit voxels`);

  // A deterministically dropped player must settle on the spawn shelf and walk without tunnelling.
  const player = createPlayer({ x: 64.5, y: 55, z: 92, yaw: Math.PI, pitch: 0 });
  for (let i = 0; i < 180; i++) stepPlayer(world, player, {}, 1 / 60);
  const landedY = player.pos[1];
  const z0 = player.pos[2];
  for (let i = 0; i < 60; i++) stepPlayer(world, player, { forward: true }, 1 / 60);
  const walked = z0 - player.pos[2];
  const feet = world.get(Math.floor(player.pos[0]), Math.floor(player.pos[1] - 0.2), Math.floor(player.pos[2]));
  check('physics', player.onGround && landedY > 47 && walked > 2 && feet !== 0, `landed at y=${landedY.toFixed(2)}, walked ${walked.toFixed(2)} blocks, feet block ${feet}`);

  // The bridge stage proves a powered resonator materialises its walkway across the chasm.
  const bridgeWorld = new World(SEED);
  generateWorld(bridgeWorld, SEED);
  const bridgeScene = stageShot('bridge', bridgeWorld);
  const bridgeNet = traceOptics(bridgeWorld, bridgeScene.time);
  bakeLight(bridgeWorld, bridgeNet.seeds);
  check('hard-light bridge', bridgeNet.bridges.length === 1 && bridgeNet.stats.hardlight === 27, `${bridgeNet.bridges.length} bridge, ${bridgeNet.stats.hardlight} hard-light cells`);

  // The beacon stage proves all three spectrum receptors can be lit in one network.
  const beaconWorld = new World(SEED);
  generateWorld(beaconWorld, SEED);
  const beaconScene = stageShot('beacon', beaconWorld);
  const beaconNet = traceOptics(beaconWorld, beaconScene.time);
  bakeLight(beaconWorld, beaconNet.seeds);
  check('spectrum receivers', beaconNet.lit.cyan && beaconNet.lit.amber && beaconNet.lit.violet, `cyan=${beaconNet.lit.cyan} amber=${beaconNet.lit.amber} violet=${beaconNet.lit.violet} in ${beaconNet.stats.beams} beam segments`);

  lines.push(`  seed ${SEED}, deterministic; headless simulation ${(performance.now() - t0).toFixed(0)} ms`);
  return { ok, lines };
}

console.log('solprism: headless world + optics check');
const sim = simulate();
console.log(sim.lines.join('\n'));
if (!sim.ok) {
  console.error('solprism: simulation check failed; refusing to write a dossier for an unverified build.');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });

// The scorer's caps (reference/gate.json): only text_max_bytes shapes the dossier bytes; the other
// caps refuse here what the scorer would refuse (more than 4 screenshots or one over 256 KiB; more
// than 993 entries or 48 MiB under game/, or a path over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log(`solprism: dossier written to ${join(out, 'dossier.json')}`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(refusalReport(out, 'game', caps, err));
  process.exitCode = 1;
}

function dossierRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const cap = (k: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined => (caps as unknown as Record<string, number | undefined>)[`${root}_${k}`];
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const listing = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      found.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };
  const treeDir = join(dir, root);
  const maxEntries = cap('max_files') ?? Infinity;
  const maxTreeBytes = cap('max_bytes') ?? Infinity;
  const maxPathBytes = cap('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  if (!isDirectory(treeDir)) found.push(`dossier: ${root}/ is missing or not a directory`);
  else {
    const files: { path: string; bytes: number }[] = [];
    let entries = 0;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of listing(rel === '' ? treeDir : join(treeDir, rel), rel === '' ? `${root}/` : `${root}/${rel}/`)) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        const pathBytes = Buffer.byteLength(path);
        if (pathBytes > maxPathBytes) found.push(`dossier cap: ${root}/${path} is a path of ${n(pathBytes)} bytes (max ${n(maxPathBytes)})`);
        entries++;
        const st = lstatSync(join(treeDir, path));
        if (st.isDirectory()) stack.push(path);
        else if (st.isFile()) files.push({ path, bytes: st.size });
        else found.push(`dossier: ${root}/${path} is a symbolic link or special file`);
      }
    }
    if (entries > maxEntries) found.push(`dossier cap: ${root}/ has ${n(entries)} files and directories (max ${n(maxEntries)})`);
    const total = files.reduce((sum, f) => sum + f.bytes, 0);
    if (total > maxTreeBytes) found.push(`dossier cap: ${root}/'s files come to ${n(total)} bytes (max ${n(maxTreeBytes)})`);
    const index = files.find((f) => f.path === 'index.html');
    if (index === undefined) found.push(`dossier: ${root}/index.html is missing`);
    else if (index.bytes > INDEX_HTML_MAX_BYTES) found.push(`dossier cap: ${root}/index.html is ${n(index.bytes)} bytes (max ${n(INDEX_HTML_MAX_BYTES)})`);
  }
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) found.push('dossier: screenshots/ is missing or not a directory');
  else {
    const shots = listing(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image');
    if (shots.length > maxShots) found.push(`dossier cap: screenshots/ has ${n(shots.length)} files (max ${n(maxShots)})`);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) found.push(`dossier: screenshots/${name}: invalid file name`);
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) found.push(`dossier cap: screenshots/${name} is ${n(bytes)} bytes (max ${n(maxShotBytes)})`);
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG`);
      }
    }
  }
  return found;
}

function refusalReport(dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, root, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words still name what it refused.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length} reason${found.length === 1 ? '' : 's'}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}
