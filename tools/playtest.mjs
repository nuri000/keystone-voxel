// SOLPRISM's automated browser playtest. Drives the real game in headless Chromium over the
// DevTools protocol with trusted key/mouse events and checks what the player sees: strafing,
// diagonal movement, every hotbar input, RMB placement, R rotation, LMB mining, the pause-menu
// sensitivity slider and pointer-lock look. No test dependencies beyond a Chromium binary.
//
//   node serve.ts &
//   CHROME=/path/to/chrome node tools/playtest.mjs
//
// Exits 0 only when all checks pass. `?test=1` exposes a small read-only snapshot API.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const CHROME = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const port = 9301;
const url = process.argv[2] ?? 'http://localhost:8080/?seed=20261129&test=1';
const chrome = spawn(CHROME, ['--headless=new','--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage','--hide-scrollbars',`--remote-debugging-port=${port}`,'--user-data-dir=/tmp/soltest'+port,'about:blank'], {stdio:'ignore'});
const sleep = (ms) => new Promise(r=>setTimeout(r,ms));
let list=null;
for (let i=0;i<60;i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list.find(t=>t.type==='page')) break; } catch {} await sleep(300); }
const page = list.find(t=>t.type==='page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r=>ws.addEventListener('open', r));
let id=0; const pending=new Map(); const events=[];
ws.addEventListener('message', e=>{ const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){ pending.get(m.id)(m); pending.delete(m.id);} else if(m.method){ events.push(m); } });
const send = (method, params={}) => new Promise(res=>{ const i=++id; pending.set(i,res); ws.send(JSON.stringify({id:i,method,params})); });
const evalJS = async (expr) => { const r = await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true}); return r.result?.result?.value ?? undefined; };
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride',{width:720,height:480,deviceScaleFactor:1,mobile:false});
await send('Page.bringToFront');
await send('Page.navigate',{url});
const results = [];
const check = (name, pass, detail) => { results.push({name, pass, detail}); console.log(`${pass?'PASS':'FAIL'}  ${name}  ${detail}`); };
const snap = () => evalJS('window.__solTest.snapshot()');
const key = async (type, code, k, vk) => send('Input.dispatchKeyEvent',{type,code,key:k,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
const tap = async (code, k, vk) => { await key('keyDown',code,k,vk); await key('keyUp',code,k,vk); };
const down = async (code, k, vk) => key('rawKeyDown',code,k,vk);
const up = async (code, k, vk) => key('keyUp',code,k,vk);
const mouse = (type, button, buttons) => send('Input.dispatchMouseEvent',{type,x:640,y:360,button,buttons,clickCount:1});
for (let i=0;i<80;i++){ if (await evalJS('Boolean(window.__solTest)')) break; await sleep(250); }
await sleep(1200);
await tap('Enter','Enter',13);
await sleep(1200);
if (!(await evalJS('Boolean(document.pointerLockElement)'))) {
  await mouse('mousePressed','left',1);
  await mouse('mouseReleased','left',0);
  await sleep(900);
}
let s = await snap();
check('pointer lock', await evalJS('Boolean(document.pointerLockElement)'), 'lock=' + await evalJS('Boolean(document.pointerLockElement)'));
check('play mode', s?.mode === 'play', 'mode=' + s?.mode);

// --- A/D strafing on a genuinely open 5x5 shelf, found from the live voxel data.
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
    if (ok) return { x: x + 0.5, y: y + 0.01, z: z + 0.5 };
  }
  return null;
})()`);
check('open strafe shelf found', Boolean(spot), JSON.stringify(spot));
const sx = spot?.x ?? 64.5, sy = spot?.y ?? 48.01, sz = spot?.z ?? 92;
await evalJS(`window.__solTest.teleport(${sx},${sy},${sz},Math.PI,0)`);
await sleep(400);
async function moveFor(code, k, vk, flag, from, ms = 2400) {
  await down(code, k, vk);
  let cur = from;
  for (let i = 0; i < Math.ceil(ms / 120); i++) {
    await sleep(120);
    cur = await snap();
    if (!cur.input[flag]) await down(code, k, vk);
    if (cur.input[flag] && Math.hypot(cur.pos[0] - from.pos[0], cur.pos[2] - from.pos[2]) > 0.3) break;
  }
  await up(code, k, vk);
  await sleep(250);
  return cur;
}
let a0 = await snap();
let a1 = await moveFor('KeyD','d',68,'right',a0);
const dDx = a1.pos[0]-a0.pos[0], dDz = a1.pos[2]-a0.pos[2];
check('D strafes right', dDx > 0.25 && Math.abs(dDz) < Math.abs(dDx), `dx=${dDx.toFixed(2)} dz=${dDz.toFixed(2)}`);
await evalJS(`window.__solTest.teleport(${sx},${sy},${sz},Math.PI,0)`);
await sleep(300);
a0 = await snap();
a1 = await moveFor('KeyA','a',65,'left',a0);
const aDx = a1.pos[0]-a0.pos[0], aDz = a1.pos[2]-a0.pos[2];
check('A strafes left', aDx < -0.25 && Math.abs(aDz) < Math.abs(aDx), `dx=${aDx.toFixed(2)} dz=${aDz.toFixed(2)}`);
// Diagonal: face 45 degrees between -Z and +X and hold W; a single key must produce motion on both axes.
await evalJS(`window.__solTest.teleport(${sx},${sy},${sz},Math.PI*0.75,0)`);
await sleep(300);
a0 = await snap();
a1 = await moveFor('KeyW','w',87,'forward',a0);
const midDiag2 = null;
const wdDx = a1.pos[0]-a0.pos[0], wdDz = a1.pos[2]-a0.pos[2];
check('diagonal movement (45° W)', wdDx > 0.2 && wdDz < -0.2, `dx=${wdDx.toFixed(2)} dz=${wdDz.toFixed(2)} yaw=0.75π`);

// --- Hotbar digits, wheel and HUD label.
const names = ['BASALT','SLATE','MESA','QUARTZ','MIRROR','PRISM','FOCUS LENS','RESONATOR','SUNSTONE'];
let slotsOK = true, labelOK = true;
for (let i = 0; i < 9; i++) {
  await tap(`Digit${i+1}`, String(i+1), 49+i);
  await sleep(80);
  s = await snap();
  const label = await evalJS('document.querySelector("#slotname b").textContent');
  const sel = await evalJS('document.querySelector("#hotbar .slot.sel")?.dataset.i');
  if (s.selected !== i || s.slot !== i || Number(sel) !== i) slotsOK = false;
  if (!label.includes(names[i].split(' ')[0])) labelOK = false;
}
check('keys 1-9 select slots + HUD highlight', slotsOK, 'selected/slot/highlight match 0..8');
check('HUD shows selected block name', labelOK, 'labels read ' + names.map(n=>n.split(' ')[0]).join(','));
await tap('Digit1','1',49);
await sleep(100);
const wheelBefore = (await snap()).selected;
await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:640,y:360,deltaX:0,deltaY:120,button:'none',buttons:0});
await sleep(200);
const wheelAfter = (await snap()).selected;
await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:640,y:360,deltaX:0,deltaY:-120,button:'none',buttons:0});
await sleep(200);
const wheelBack = (await snap()).selected;
check('mouse wheel changes slot', wheelBefore === 0 && wheelAfter === 1 && wheelBack === 0, `${wheelBefore} -> ${wheelAfter} -> ${wheelBack}`);
const countLabel = await evalJS('document.querySelector("#slotname .n").textContent');
const hintLabel = await evalJS('document.querySelector("#slotname i").textContent');
check('HUD count + action hint', /×\d+/.test(countLabel) && /RMB place/.test(hintLabel), `${countLabel} ${hintLabel}`);

// --- RMB places a mirror from stock and R rotates it.
await evalJS('window.__solTest.teleport(64.5,48.01,92,Math.PI,-0.42)');
await sleep(250);
await tap('Digit5','5',53);
await sleep(150);
const target = await evalJS('JSON.stringify(window.__solTest.target())');
let t = target ? JSON.parse(target) : null;
check('placement target visible', Boolean(t && t.valid), target ?? 'null');
const b0 = await snap();
if (t) {
  await mouse('mouseMoved','none',0);
  await mouse('mousePressed','right',2);
  await mouse('mouseReleased','right',0);
  await sleep(500);
  const b1 = await snap();
  const placedId = await evalJS(`window.__solTest.blockAt(${t.x},${t.y},${t.z})`);
  check('RMB places a block', b1.placed === b0.placed + 1 && placedId === 7 && b1.inventory[7] === b0.inventory[7]-1,
    `placed=${b1.placed} id=${placedId} mirror=${b0.inventory[7]}->${b1.inventory[7]}`);
  const rot0 = await evalJS(`window.__solTest.rotationAt(${t.x},${t.y},${t.z})`);
  await tap('KeyR','r',82);
  await sleep(350);
  const rot1 = await evalJS(`window.__solTest.rotationAt(${t.x},${t.y},${t.z})`);
  check('R rotates optical block', rot1 === (rot0+1)%12, `rotation ${rot0} -> ${rot1}`);
  // --- LMB mines it back into inventory.
  const hitBefore = await evalJS('JSON.stringify(window.__solTest.hit())');
  await mouse('mousePressed','left',1);
  let midMine = null;
  let minedId = 7;
  for (let i = 0; i < 24; i++) {
    await sleep(500);
    midMine = await snap();
    minedId = await evalJS(`window.__solTest.blockAt(${t.x},${t.y},${t.z})`);
    if (minedId === 0) break;
  }
  await mouse('mouseReleased','left',0);
  await sleep(400);
  const b2 = await snap();
  check('LMB mines a block', minedId === 0 && b2.inventory[7] === b0.inventory[7], `block=${minedId} mirror=${b2.inventory[7]} hit=${hitBefore} waited=${JSON.stringify(midMine.mining)}`);
}

// --- Sensitivity slider in pause menu, then a real pointer-lock look.
await tap('Escape','Escape',27);
await sleep(600);
const paused = (await snap()).mode;
const hasSlider = await evalJS('Boolean(document.querySelector("#screenPause #sensitivity"))');
check('pause menu has sensitivity slider', paused === 'pause' && hasSlider, `mode=${paused} slider=${hasSlider}`);
const sliderDbg = await evalJS(`(() => { const el = document.querySelector('#sensitivity'); el.value = '3400'; el.dispatchEvent(new Event('input',{bubbles:true})); return {value: el.value, min: el.min, max: el.max, label: document.querySelector('#sensVal').textContent}; })()`);
await sleep(200);
const sens = (await snap()).sensitivity;
check('slider updates sensitivity', Math.abs(sens - 0.0034) < 1e-6, 'sensitivity=' + sens + ' ' + JSON.stringify(sliderDbg));
await tap('Escape','Escape',27);
await sleep(700);
if (!(await evalJS('Boolean(document.pointerLockElement)'))) {
  await mouse('mousePressed','left',1);
  await mouse('mouseReleased','left',0);
  await sleep(700);
}
const relocked = await evalJS('Boolean(document.pointerLockElement)');
const yaw0 = (await snap()).yaw;
await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:400,y:360,button:'none',buttons:0});
await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:500,y:360,button:'none',buttons:0});
await sleep(250);
const yaw1 = (await snap()).yaw;
check('pointer-lock look uses slider', relocked && Math.abs(yaw1-yaw0) > 1e-4 && Math.abs(yaw1-yaw0) < 0.3, `dyaw=${(yaw1-yaw0).toFixed(4)} sens=${sens} relocked=${relocked}`);
// restore default for later screenshots
await evalJS('window.__solTest.teleport(64.5,48.01,92,Math.PI,-0.1)');

const errors = events.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
const consoleErrors = events.filter(e=>e.method==='Runtime.consoleAPICalled'&&e.params.type==='error');
check('no runtime errors', errors.length === 0 && consoleErrors.length === 0, `exceptions=${errors.length} consoleErrors=${consoleErrors.length}`);
const sFinal = await send('Page.captureScreenshot',{format:'png'});
writeFileSync('/tmp/interact_final.png', Buffer.from(sFinal.result.data,'base64'));
const failed = results.filter(r=>!r.pass);
console.log(`\n${results.length-failed.length}/${results.length} checks passed`);
if (errors.length) console.log(errors.join('\n'));
ws.close(); chrome.kill('SIGKILL');
process.exit(failed.length ? 1 : 0);
