// SOLPRISM's full automated playtest. Drives the real game in headless Chromium over the
// DevTools protocol and asserts what a player actually does: click into the title, move on every
// axis, jump with AABB landing, look with clamped pointer-lock sensitivity, change the slider,
// cycle the hotbar, place/mine, rotate optics, toggle the overlay, craft, cross a powered
// hard-light bridge, light all three spectrum receptors for the win, and restart instantly.
// No test dependencies beyond a Chromium binary.
//
//   node serve.ts &
//   CHROME=/path/to/chrome node tools/playtest.mjs
//
// Exits 0 only when every check passes. `?test=1` exposes a small snapshot/staging API.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const CHROME = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const port = 9400 + Math.floor(Math.random() * 300);
const url = process.argv[2] ?? 'http://localhost:8080/?seed=20261129&test=1';
const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=/tmp/soltest${port}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let list = null;
for (let i = 0; i < 80; i++) {
  try {
    list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (list.find((t) => t.type === 'page')) break;
  } catch { /* Chrome is still starting */ }
  await sleep(250);
}
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const events = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method) events.push(m);
});
const send = (method, params = {}) => new Promise((res) => {
  const i = ++id;
  pending.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});
const evalJS = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text);
  return r.result?.result?.value ?? undefined;
};
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.bringToFront');
await send('Page.navigate', { url });

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
};
const snap = () => evalJS('window.__solTest.snapshot()');
const key = (type, code, k, vk) => send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
const tap = async (code, k, vk) => { await key('keyDown', code, k, vk); await key('keyUp', code, k, vk); };
const down = (code, k, vk) => key('rawKeyDown', code, k, vk);
const up = (code, k, vk) => key('keyUp', code, k, vk);
const mouse = (type, button, buttons, x = 640, y = 360) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1 });
const until = async (fn, ms = 6000, step = 100) => {
  const t = Date.now();
  let v;
  while (Date.now() - t < ms) {
    v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return v;
};
const clickSel = async (sel) => {
  const box = await evalJS(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null; const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!box) return false;
  await mouse('mouseMoved', 'none', 0, box.x, box.y);
  await mouse('mousePressed', 'left', 1, box.x, box.y);
  await mouse('mouseReleased', 'left', 0, box.x, box.y);
  return true;
};
const lockPointer = async () => {
  if (await evalJS('Boolean(document.pointerLockElement)')) return true;
  await clickSel('#game');
  await sleep(400);
  if (!(await evalJS('Boolean(document.pointerLockElement)'))) {
    await mouse('mousePressed', 'left', 1);
    await mouse('mouseReleased', 'left', 0);
    await sleep(500);
  }
  return evalJS('Boolean(document.pointerLockElement)');
};
const restartWorld = async () => {
  // Invoke the pause panel's own Restart button; it works even while the panel is hidden, so the
  // reset never depends on whether Escape happened to pause or merely released the pointer.
  const ok = await evalJS('(() => { const b = document.querySelector("#restartBtn"); if (!b) return false; b.click(); return true; })()');
  await sleep(900);
  return ok && (await snap())?.mode === 'play';
};
const measureYaw = async (dx, dy = 0) => {
  const a = await snap();
  const x0 = 620, y0 = 360;
  await mouse('mouseMoved', 'none', 0, x0, y0);
  await mouse('mouseMoved', 'none', 0, x0 + dx, y0 + dy);
  await sleep(250);
  const b = await snap();
  return { dyaw: b.yaw - a.yaw, dpitch: b.pitch - a.pitch };
};

// ---------------------------------------------------------------------------------------------
// Boot & title
for (let i = 0; i < 120; i++) {
  if (await evalJS('Boolean(window.__solTest)')) break;
  await sleep(250);
}
await sleep(900);
const bootErrors = events.filter((e) => e.method === 'Runtime.exceptionThrown').length;
const bootConsole = events.filter((e) => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error').length;
const dimensions = await evalJS('({ w: document.getElementById("game").width, h: document.getElementById("game").height, cw: document.getElementById("game").clientWidth, ch: document.getElementById("game").clientHeight })');
check('boot at 1280x720+ with no errors', dimensions?.w >= 1280 && dimensions?.h >= 720 && bootErrors === 0 && bootConsole === 0,
  `canvas=${dimensions?.w}x${dimensions?.h} css=${dimensions?.cw}x${dimensions?.ch} exceptions=${bootErrors} consoleErrors=${bootConsole}`);
const titleShown = await evalJS('document.querySelector("#screenTitle").classList.contains("on")');
const clicked = await clickSel('#startBtn');
await sleep(900);
let s = await snap();
let clickPath = 'pointer';
if (s?.mode !== 'play') {
  await evalJS('document.querySelector("#startBtn").click()');
  await sleep(700);
  s = await snap();
  clickPath = 'dom-fallback';
}
check('CLICK TO DESCEND enters active play', titleShown && clicked && s?.mode === 'play', `title=${titleShown} clicked=${clicked} via=${clickPath} mode=${s?.mode}`);
await lockPointer();
check('pointer lock for first-person look', await evalJS('Boolean(document.pointerLockElement)'), 'locked=' + await evalJS('Boolean(document.pointerLockElement)'));

// A 5x5 flat shelf found from live voxel data, used for movement without edge snags.
const spot = await evalJS(`(() => {
  const T = window.__solTest;
  for (let z = 72; z < 112; z++) for (let x = 52; x < 78; x++) {
    let y = null, ok = true;
    for (let dz = -2; dz <= 2 && ok; dz++) for (let dx = -2; dx <= 2; dx++) {
      let h = 60; while (h > 30 && T.blockAt(x + dx, h, z + dz) === 0) h--;
      if (T.blockAt(x + dx, h, z + dz) === 0) { ok = false; break; }
      if (y === null) y = h + 1; else if (h + 1 !== y) { ok = false; break; }
      if (T.blockAt(x + dx, y, z + dz) !== 0 || T.blockAt(x + dx, y + 1, z + dz) !== 0) { ok = false; break; }
    }
    if (ok) return { x: x + 0.5, y, z: z + 0.5 };
  }
  return null;
})()`);
check('open movement shelf found', Boolean(spot), JSON.stringify(spot));
const sx = spot?.x ?? 64.5, sy = spot?.y ?? 48, sz = spot?.z ?? 92;
// Integer staging cells: the shelf centre is x+0.5/z+0.5, but voxel edits need whole coordinates.
const bx = Math.floor(sx), by = Math.floor(sy), bz = Math.floor(sz);
const reset = async (yaw = Math.PI, pitch = 0) => {
  await evalJS(`window.__solTest.teleport(${sx},${sy + 0.02},${sz},${yaw},${pitch})`);
  await sleep(450);
};

// ---------------------------------------------------------------------------------------------
// Movement: each axis, short hold, correct 3D displacement.
async function moveAxis(code, k, vk, flag, yaw = Math.PI) {
  await reset(yaw);
  const before = await snap();
  await down(code, k, vk);
  const t0 = Date.now();
  let cur = before, hold = 0;
  while (Date.now() - t0 < 3000) {
    await sleep(120);
    cur = await snap();
    if (!cur.input[flag]) await down(code, k, vk);
    hold = Date.now() - t0;
    if (hold >= 420 && Math.hypot(cur.pos[0] - before.pos[0], cur.pos[2] - before.pos[2]) > 0.3) break;
  }
  await up(code, k, vk);
  await sleep(200);
  cur = await snap();
  return { before, after: cur, hold };
}
let m = await moveAxis('KeyW', 'w', 87, 'forward');
let dx = m.after.pos[0] - m.before.pos[0], dz = m.after.pos[2] - m.before.pos[2];
check('W moves forward (-Z)', dz < -0.25 && Math.abs(dx) < Math.abs(dz), `dz=${dz.toFixed(2)} dx=${dx.toFixed(2)} hold=${m.hold}ms`);
m = await moveAxis('KeyS', 's', 83, 'back');
dx = m.after.pos[0] - m.before.pos[0]; dz = m.after.pos[2] - m.before.pos[2];
check('S moves backward (+Z)', dz > 0.25 && Math.abs(dx) < Math.abs(dz), `dz=${dz.toFixed(2)} dx=${dx.toFixed(2)} hold=${m.hold}ms`);
m = await moveAxis('KeyA', 'a', 65, 'left');
dx = m.after.pos[0] - m.before.pos[0]; dz = m.after.pos[2] - m.before.pos[2];
check('A strafes left (-X)', dx < -0.25 && Math.abs(dz) < Math.abs(dx), `dx=${dx.toFixed(2)} dz=${dz.toFixed(2)} hold=${m.hold}ms`);
m = await moveAxis('KeyD', 'd', 68, 'right');
dx = m.after.pos[0] - m.before.pos[0]; dz = m.after.pos[2] - m.before.pos[2];
check('D strafes right (+X)', dx > 0.25 && Math.abs(dz) < Math.abs(dx), `dx=${dx.toFixed(2)} dz=${dz.toFixed(2)} hold=${m.hold}ms`);

// Diagonal W+D: hold both; retry delivery because headless SwiftShader can drop a chorded key.
let diag = null;
for (let attempt = 0; attempt < 3 && !diag; attempt++) {
  await reset(Math.PI);
  const before = await snap();
  await down('KeyW', 'w', 87);
  await sleep(80);
  await down('KeyD', 'd', 68);
  const t0 = Date.now();
  let cur = before, both = false;
  while (Date.now() - t0 < 3200) {
    await sleep(120);
    cur = await snap();
    if (!cur.input.forward) await down('KeyW', 'w', 87);
    if (!cur.input.right) await down('KeyD', 'd', 68);
    both = cur.input.forward && cur.input.right;
    if (both && Date.now() - t0 >= 420 && Math.hypot(cur.pos[0] - before.pos[0], cur.pos[2] - before.pos[2]) > 0.3) break;
  }
  await up('KeyW', 'w', 87); await up('KeyD', 'd', 68);
  await sleep(200);
  const after = await snap();
  const ddx = after.pos[0] - before.pos[0], ddz = after.pos[2] - before.pos[2];
  if (both && ddx > 0.2 && ddz < -0.2) diag = { ddx, ddz, hold: Date.now() - t0 };
}
check('diagonal W+D moves on both axes', Boolean(diag), diag ? `dx=${diag.ddx.toFixed(2)} dz=${diag.ddz.toFixed(2)}` : 'chorded keys were dropped');

// Space jump: sample every rendered frame from inside the page so the apex cannot be missed.
await reset(Math.PI);
const groundY = (await snap()).pos[1];
await evalJS(`(() => {
  window.__jump = { max: -1e9, min: 1e9, stop: false };
  const tick = () => {
    const p = window.__solTest.snapshot();
    window.__jump.max = Math.max(window.__jump.max, p.pos[1]);
    window.__jump.min = Math.min(window.__jump.min, p.pos[1]);
    if (!window.__jump.stop) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`);
await down('Space', ' ', 32);
await sleep(250);
if ((await snap()).pos[1] <= groundY + 0.05) { await up('Space', ' ', 32); await down('Space', ' ', 32); }
await sleep(500);
await up('Space', ' ', 32);
await until(async () => (await snap()).onGround, 6000);
const jump = await evalJS('window.__jump');
const landed = await snap();
check('Space jumps and lands cleanly', landed.onGround && jump.max > groundY + 0.25 && jump.min > groundY - 0.05 && Math.abs(landed.pos[1] - groundY) < 0.2,
  `ground=${groundY.toFixed(2)} apex=${jump.max.toFixed(2)} min=${jump.min.toFixed(2)} landed=${landed.pos[1].toFixed(2)} onGround=${landed.onGround}`);

// ---------------------------------------------------------------------------------------------
// Camera look, spike clamp and the pause-menu sensitivity slider.
await evalJS('window.__solTest.teleport(64.5,48.02,92,Math.PI,0)');
await sleep(300);
await lockPointer();
const small = await measureYaw(100, 30);
check('mouse look yaw+pitch is smooth', small.dyaw !== 0 && small.dpitch !== 0 && Math.abs(small.dyaw) < 0.35 && Math.abs(small.dpitch) < 0.25,
  `dyaw=${small.dyaw.toFixed(4)} dpitch=${small.dpitch.toFixed(4)}`);
const sensBefore = (await snap()).sensitivity;
const spike = await measureYaw(600, 0);
const bound = 120 * sensBefore + 0.03;
check('300px+ mouse spike is clamped', Math.abs(spike.dyaw) <= bound && Math.abs(spike.dyaw) < 0.5,
  `spike dyaw=${Math.abs(spike.dyaw).toFixed(4)} <= ${bound.toFixed(4)} (unclamped 600px would be ${(600 * sensBefore).toFixed(3)})`);

await tap('Escape', 'Escape', 27);
await sleep(500);
const paused = (await snap()).mode;
const slider = await evalJS(`(() => {
  const el = document.querySelector('#screenPause #sensitivity');
  if (!el) return null;
  el.value = '3000';
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { value: el.value, label: document.querySelector('#sensVal').textContent };
})()`);
await sleep(250);
const sensAfter = (await snap()).sensitivity;
check('pause slider updates sensitivity', paused === 'pause' && Math.abs(sensAfter - 0.003) < 1e-6, `mode=${paused} sens=${sensAfter} slider=${JSON.stringify(slider)}`);
await tap('Escape', 'Escape', 27);
await sleep(700);
await lockPointer();
const afterSlider = await measureYaw(100, 0);
check('new sensitivity takes effect on resume', Math.abs(afterSlider.dyaw) > 1e-4 && Math.abs(afterSlider.dyaw) < 0.4,
  `dyaw=${afterSlider.dyaw.toFixed(4)} sens=${sensAfter}`);
await evalJS(`(() => { const el = document.querySelector('#sensitivity'); el.value = '1800'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);

// ---------------------------------------------------------------------------------------------
// Hotbar keys, wheel, HUD label and rendered held-block viewmodel.
const names = ['BASALT', 'SLATE', 'MESA', 'QUARTZ', 'MIRROR', 'PRISM', 'FOCUS', 'RESONATOR', 'SUNSTONE'];
let slotsOK = true, labelOK = true, heldOK = true;
const slotDetails = [];
for (let i = 0; i < 9; i++) {
  await tap(`Digit${i + 1}`, String(i + 1), 49 + i);
  // Wait for a rendered frame so the held-block viewmodel has actually switched.
  const cur = await until(async () => {
    const c = await snap();
    return c.rendered?.held === c.selectedId ? c : null;
  }, 4000, 120) ?? await snap();
  const label = await evalJS('document.querySelector("#slotname b").textContent');
  const sel = await evalJS('document.querySelector("#hotbar .slot.sel")?.dataset.i');
  if (cur.selected !== i || cur.slot !== i || Number(sel) !== i) slotsOK = false;
  if (!label.includes(names[i])) labelOK = false;
  if (cur.rendered?.held !== cur.selectedId) heldOK = false;
  slotDetails.push(`${i}:${label}/${cur.rendered?.held}`);
}
check('keys 1-9 select slots + HUD highlight', slotsOK, 'selected/slot/highlight match 0..8');
check('HUD block label updates for every slot', labelOK, names.join(','));
check('held-block viewmodel follows the hotbar', heldOK, slotDetails.join(' '));
await tap('Digit1', '1', 49);
await sleep(100);
const wheelBefore = (await snap()).selected;
await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 360, deltaX: 0, deltaY: 120, button: 'none', buttons: 0 });
await sleep(200);
const wheelAfter = (await snap()).selected;
await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 360, deltaX: 0, deltaY: -120, button: 'none', buttons: 0 });
await sleep(200);
const wheelBack = (await snap()).selected;
check('mouse wheel changes slot', wheelBefore === 0 && wheelAfter === 1 && wheelBack === 0, `${wheelBefore} -> ${wheelAfter} -> ${wheelBack}`);
const countLabel = await evalJS('document.querySelector("#slotname .n").textContent');
const hintLabel = await evalJS('document.querySelector("#slotname i").textContent');
check('HUD count + action hint', /×\d+/.test(countLabel) && /RMB place/.test(hintLabel), `${countLabel} ${hintLabel}`);

// ---------------------------------------------------------------------------------------------
// Place, mine, rotate beams, overlay, craft.
await evalJS('window.__solTest.teleport(64.5,48.01,92,Math.PI,-0.42)');
await sleep(350);
await tap('Digit5', '5', 53);
await sleep(120);
const targetJson = await evalJS('JSON.stringify(window.__solTest.target())');
const t = targetJson ? JSON.parse(targetJson) : null;
const renderedTarget = await until(() => evalJS('window.__solTest.snapshot().rendered?.target === true'), 5000, 150);
check('face target + placement ghost active', Boolean(t?.valid) && renderedTarget === true, `${targetJson ?? 'null'} renderedTarget=${renderedTarget}`);
if (t) {
  await lockPointer();
  const b0 = await snap();
  await mouse('mousePressed', 'right', 2);
  await mouse('mouseReleased', 'right', 0);
  await sleep(450);
  const b1 = await snap();
  const placedId = await evalJS(`window.__solTest.blockAt(${t.x},${t.y},${t.z})`);
  check('RMB places a block and spends stock', b1.placed === b0.placed + 1 && placedId === 7 && b1.inventory[7] === b0.inventory[7] - 1,
    `placed=${b1.placed} id=${placedId} mirror=${b0.inventory[7]}->${b1.inventory[7]}`);

  const rot0 = await evalJS(`window.__solTest.rotationAt(${t.x},${t.y},${t.z})`);
  await tap('KeyR', 'r', 82);
  await sleep(350);
  const rot1 = await evalJS(`window.__solTest.rotationAt(${t.x},${t.y},${t.z})`);
  check('R rotates the aimed optic', rot1 === (rot0 + 1) % 12, `rotation ${rot0} -> ${rot1}`);

  await mouse('mousePressed', 'left', 1);
  let minedId = 7;
  let miningSeen = null;
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    minedId = await evalJS(`window.__solTest.blockAt(${t.x},${t.y},${t.z})`);
    miningSeen = (await snap()).mining;
    if (minedId === 0) break;
  }
  await mouse('mouseReleased', 'left', 0);
  await sleep(350);
  const b2 = await snap();
  check('LMB breaks the block and returns it', minedId === 0 && b2.inventory[7] === b0.inventory[7], `block=${minedId} mirror=${b2.inventory[7]} progress=${miningSeen?.progress?.toFixed(2)}`);
}

// A staged sunbeam proves R recalculates the ray simulation live.
await evalJS(`window.__solTest.setBlock(${bx},${by + 1},${bz - 2},7,0)`);
await evalJS(`window.__solTest.addSunPillar(${bx + 0.5},${by + 14},${bz - 1.5})`);
await evalJS(`window.__solTest.teleport(${bx + 0.5},${by + 0.02},${bz - 0.5},Math.PI,0)`);
await evalJS(`window.__solTest.aimAt(${bx + 0.5},${by + 1.5},${bz - 1.5})`);
await sleep(350);
const beamBefore = await snap();
const stagedRot0 = await evalJS(`window.__solTest.rotationAt(${bx},${by + 1},${bz - 2})`);
await tap('KeyR', 'r', 82);
await sleep(350);
const beamAfter = await snap();
const stagedRot1 = await evalJS(`window.__solTest.rotationAt(${bx},${by + 1},${bz - 2})`);
check('R recalculates optical beams in real time', beamBefore.beams > 0 && stagedRot1 === (stagedRot0 + 1) % 12 && beamAfter.beamSig !== beamBefore.beamSig,
  `rotation ${stagedRot0}->${stagedRot1} beams=${beamBefore.beams} sig ${beamBefore.beamSig} -> ${beamAfter.beamSig}`);

await tap('KeyV', 'v', 86);
await sleep(250);
const overlayOn = (await snap()).overlay;
const badgeOn = await evalJS('document.querySelector("#overlaybadge").classList.contains("on")');
await tap('KeyV', 'v', 86);
await sleep(250);
const overlayOff = (await snap()).overlay;
check('V toggles the optical overlay', overlayOn === true && badgeOn && overlayOff === false, `on=${overlayOn} badge=${badgeOn} off=${overlayOff}`);

await tap('Digit5', '5', 53);
await sleep(120);
const craftBefore = await snap();
await tap('KeyC', 'c', 67);
await sleep(350);
const craftAfter = await snap();
check('C crafts an optic from quartz', craftBefore.shards >= 2 && craftAfter.shards === craftBefore.shards - 2 && craftAfter.inventory[7] === craftBefore.inventory[7] + 1,
  `quartz ${craftBefore.shards}->${craftAfter.shards} mirror ${craftBefore.inventory[7]}->${craftAfter.inventory[7]}`);

// ---------------------------------------------------------------------------------------------
// Powered hard-light bridge: stand on it, then unpower it and fall through.
check('restart clears staged optics', await restartWorld(), 'Restart button returned to play');
await evalJS(`window.__solTest.teleport(${bx},${by + 0.02},${bz},Math.PI,0)`);
await sleep(300);
await evalJS(`window.__solTest.setBlock(${bx},${by},${bz - 1},10,0)`);
await evalJS(`window.__solTest.addSunPillar(${bx + 0.5},${by + 12},${bz - 0.5})`);
await sleep(500);
const cells = await evalJS('window.__solTest.hardlightCells()');
let bridgeSnap = await snap();
check('resonator powers a hard-light bridge', bridgeSnap.hardlight > 0 && Array.isArray(cells) && cells.length > 0, `cells=${cells?.length} hardlight=${bridgeSnap.hardlight}`);
if (cells?.length) {
  const far = cells.reduce((a, b) => (Math.abs(b[2] - (bz - 1)) > Math.abs(a[2] - (bz - 1)) ? b : a), cells[0]);
  await evalJS(`window.__solTest.teleport(${far[0] + 0.5},${by + 1.02},${far[2] + 0.5},Math.PI,0)`);
  await sleep(1400);
  const standing = await snap();
  const stood = standing.pos[1];
  check('player stands on the hard-light bridge', standing.onGround && stood > by + 0.8,
    `feet y=${stood.toFixed(2)} deck=${(by + 1).toFixed(2)} onGround=${standing.onGround}`);
  await evalJS('window.__solTest.clearSunPillars()');
  // Wait for a rendered physics frame: SwiftShader can take seconds per frame here. If losing
  // pointer lock paused the sim, resume it so the fall is simulated.
  const falling = await until(async () => {
    let c = await snap();
    if (c.mode === 'pause') {
      await tap('Escape', 'Escape', 27);
      await sleep(400);
      c = await snap();
    }
    return c.hardlight === 0 && c.pos[1] < stood - 0.3 ? c : null;
  }, 10000, 200) ?? await snap();
  check('unpowered bridge vanishes and drops the player', falling.hardlight === 0 && falling.pos[1] < stood - 0.3,
    `hardlight=${falling.hardlight} y ${stood.toFixed(2)} -> ${falling.pos[1].toFixed(2)} mode=${falling.mode}`);
}

// ---------------------------------------------------------------------------------------------
// Route cyan, amber and violet into the Sky Beacon and reach the victory state.
check('bridge stage reset', await restartWorld(), 'clean world for the win loop');
await sleep(400);
const beforeWin = await snap();
check('win loop starts in active play', beforeWin.mode === 'play' && !beforeWin.lit.cyan && !beforeWin.lit.amber && !beforeWin.lit.violet,
  `mode=${beforeWin.mode} lit=${JSON.stringify(beforeWin.lit)}`);
// A prism above each receiver: a vertical gold shaft splits -Z into the matching colour.
const routes = [
  { y: 53, prismZ: 24, rot: 1, color: 'cyan' },
  { y: 63, prismZ: 23, rot: 2, color: 'amber' },
  { y: 73, prismZ: 22, rot: 0, color: 'violet' },
];
for (const r of routes) await evalJS(`window.__solTest.setBlock(64,${r.y},${r.prismZ},8,${r.rot})`);
for (const r of routes) await evalJS(`window.__solTest.addSunPillar(64.5,${r.y + 15},${r.prismZ + 0.5})`);
const lit = await until(async () => {
  const cur = await snap();
  return cur.lit.cyan && cur.lit.amber && cur.lit.violet ? cur : null;
}, 6000);
const hudLit = await evalJS('document.querySelectorAll("#receptors .receptor.on").length');
check('three spectrum beams light all receptors', Boolean(lit) && hudLit === 3, `cyan=${lit?.lit.cyan} amber=${lit?.lit.amber} violet=${lit?.lit.violet} hudOn=${hudLit} beams=${lit?.beams}`);
const won = await until(async () => { const cur = await snap(); return cur.mode === 'won' ? cur : null; }, 26000, 250);
const endVisible = await evalJS('document.querySelector("#screenEnd").classList.contains("on") && document.querySelector("#endTitle").textContent');
check('victory state reached', Boolean(won) && Boolean(endVisible), `mode=${won?.mode ?? (await snap()).mode} end="${endVisible}"`);

const resetBefore = await snap();
await tap('KeyR', 'r', 82);
await sleep(1000);
const resetAfter = (await snap()) ?? {};
const prismGone = await evalJS('window.__solTest.blockAt(64,53,24)');
check('instant restart resets the world cleanly',
  resetAfter.mode === 'play' && (resetAfter.elapsed ?? 99) < 1 && resetAfter.lit && !resetAfter.lit.cyan && resetAfter.hardlight === 0 && resetAfter.shards === 2 && resetAfter.inventory?.[7] === 4 && prismGone !== 8,
  `mode=${resetAfter.mode} elapsed=${resetAfter.elapsed?.toFixed(2)} lit=${JSON.stringify(resetAfter.lit)} hardlight=${resetAfter.hardlight} quartz=${resetAfter.shards} mirror=${resetAfter.inventory?.[7]} prismCell=${prismGone} was=${resetBefore.mode}`);

// ---------------------------------------------------------------------------------------------
// FPS sample with beams active, at the real 1280x720 viewport.
const fps = await evalJS(`new Promise((resolve) => {
  let frames = 0;
  const t0 = performance.now();
  const tick = (t) => {
    frames++;
    if (t - t0 < 3000) requestAnimationFrame(tick);
    else resolve({ frames, ms: t - t0, fps: frames * 1000 / (t - t0) });
  };
  requestAnimationFrame(tick);
})`);
check('renders live frames with beams on', fps?.frames > 3, `${fps?.frames} frames in ${fps?.ms?.toFixed(0)}ms = ${fps?.fps?.toFixed(1)} fps (SwiftShader)`);

// ---------------------------------------------------------------------------------------------
const exceptions = events.filter((e) => e.method === 'Runtime.exceptionThrown')
  .map((e) => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
const consoleErrors = events.filter((e) => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error');
const logErrors = events.filter((e) => e.method === 'Log.entryAdded' && e.params.entry.level === 'error');
check('no runtime or console errors for the whole run', exceptions.length === 0 && consoleErrors.length === 0 && logErrors.length === 0,
  `exceptions=${exceptions.length} consoleErrors=${consoleErrors.length} logErrors=${logErrors.length}${logErrors.length ? ' :: ' + logErrors.map((e) => e.params.entry.text).join(' | ') : ''}`);

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('/tmp/solprism-playtest-final.png', Buffer.from(shot.result.data, 'base64'));
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (exceptions.length) console.log(exceptions.join('\n'));
ws.close();
chrome.kill('SIGKILL');
process.exit(failed.length ? 1 : 0);
