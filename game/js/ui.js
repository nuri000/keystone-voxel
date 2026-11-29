// The DOM HUD and full-screen states. Deliberately small: receptors, eclipse, shard count, a
// nine-slot hotbar, a quiet crosshair with mirror orientation, and the title/pause/end panels.
// The 3D world is the star; the interface stays under 15% of the screen.

import { BLOCKS, HOTBAR, OPTICAL, SPECTRUM_ORDER, CRAFT_COST } from './config.js';
import { blockIcon } from './blocks.js';

const GLYPH = { 7: '⟋', 8: '△', 9: '◉', 10: '◇' };

export function createUI(root, callbacks = {}) {
  root.innerHTML = `
    <div class="hud" id="hud">
      <div class="mark"><b>SOLPRISM</b><span>twilight survey</span></div>
      <div class="receptors" id="receptors">
        <div class="receptor cyan" data-c="cyan"><span class="pip"></span><em>CYAN</em></div>
        <div class="receptor amber" data-c="amber"><span class="pip"></span><em>AMBER</em></div>
        <div class="receptor violet" data-c="violet"><span class="pip"></span><em>VIOLET</em></div>
      </div>
      <div class="eclipse">
        <div class="row"><span class="label">eclipse</span><span class="clock" id="clock">7:00</span></div>
        <div class="bar"><div class="fill" id="eclipseFill"></div></div>
        <div class="shards"><span id="shards">◆ 0</span> <i>quartz</i></div>
      </div>
      <div class="crosshair" id="crosshair">
        <span class="tick t"></span><span class="tick b"></span><span class="tick l"></span><span class="tick r"></span>
        <span class="dot"></span><span class="ring"></span>
        <div class="orient" id="orient"><span class="plane"></span><span class="n"></span></div>
      </div>
      <div class="slotname" id="slotname"><b></b><span class="n"></span><i></i></div>
      <div class="hotbar" id="hotbar"></div>
      <div class="hints" id="hints"><b>WASD</b> move &nbsp; <b>SPACE</b> leap &nbsp; <b>LMB</b> mine &nbsp; <b>RMB</b> place<br><b>1-9</b>/<b>WHEEL</b> select &nbsp; <b>R</b> rotate &nbsp; <b>V</b> overlay &nbsp; <b>C</b> craft</div>
      <div class="overlaybadge" id="overlaybadge"><span class="dot"></span>optical overlay</div>
      <div class="toast" id="toast"></div>
    </div>

    <div class="screen on" id="screenTitle">
      <div class="veil"></div>
      <div class="title-card">
        <div class="kicker">a voxel sandbox of living light</div>
        <div class="logo">SOL<b>PRISM</b></div>
        <div class="rule"></div>
        <div class="tagline">light is a building material</div>
        <button class="start" id="startBtn">click to descend</button>
      </div>
      <div class="title-foot"><span><b>MINE</b> the dark</span><span><b>BEND</b> the sun</span><span><b>IGNITE</b> the beacon</span></div>
    </div>

    <div class="screen" id="screenPause">
      <div class="veil"></div>
      <div class="panel fade">
        <div class="ek">survey suspended</div>
        <h1>Paused</h1>
        <p>The sun is still failing. Every mirror matters.</p>
        <div class="setting">
          <div class="setting-row"><label for="sensitivity">mouse sensitivity</label><span id="sensVal">1.8</span></div>
          <input id="sensitivity" type="range" min="600" max="4200" step="100" value="1800" aria-label="mouse sensitivity">
        </div>
        <div class="actions"><button class="primary" id="resumeBtn">Resume</button><button id="restartBtn">Restart</button></div>
        <div class="fine">ESC returns to the canyon.</div>
      </div>
    </div>

    <div class="screen" id="screenEnd">
      <div class="veil"></div>
      <div class="panel fade">
        <div class="ek" id="endKicker">the beacon holds</div>
        <h1 id="endTitle">Dawn</h1>
        <p id="endBody">Three colours answer the tower. The eclipse breaks.</p>
        <div class="spectrum-row" id="endSpectrum"></div>
        <div class="stats">
          <div class="stat"><em>time</em><b id="endTime">0:00</b></div>
          <div class="stat"><em>shards</em><b id="endShards">0</b></div>
          <div class="stat"><em>beam bounces</em><b id="endBounces">0</b></div>
          <div class="stat"><em>blocks placed</em><b id="endPlaced">0</b></div>
        </div>
        <div class="actions"><button class="primary" id="againBtn">Descend again</button></div>
        <div class="fine" id="endFine">R restarts instantly.</div>
      </div>
    </div>
  `;

  const el = (id) => root.querySelector(`#${id}`);
  const hud = el('hud');
  const title = el('screenTitle');
  const pause = el('screenPause');
  const end = el('screenEnd');
  const hotbar = el('hotbar');
  const slotname = el('slotname');
  const crosshair = el('crosshair');
  const orient = el('orient');
  const plane = orient.querySelector('.plane');
  const receptorEls = [...root.querySelectorAll('.receptor')];
  const toastEl = el('toast');
  const slotNameEl = el('slotname');
  const slotNameB = slotNameEl.querySelector('b');
  const slotNameN = slotNameEl.querySelector('.n');
  const slotNameHint = slotNameEl.querySelector('i');
  const sensInput = el('sensitivity');
  const sensVal = el('sensVal');
  let toastTimer = 0;
  let selectedIndex = 0;
  let counts = {};
  let sensitivity = 0.0018;

  HOTBAR.forEach((id, i) => {
    const div = document.createElement('div');
    div.className = 'slot' + (OPTICAL.has(id) ? ' opt' : '');
    div.dataset.i = String(i);
    const img = document.createElement('img');
    img.src = blockIcon(id);
    img.alt = BLOCKS[id].name;
    div.appendChild(img);
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(i + 1);
    div.appendChild(num);
    if (GLYPH[id]) {
      const g = document.createElement('span');
      g.className = 'glyph';
      g.textContent = '';
      div.appendChild(g);
    }
    const count = document.createElement('span');
    count.className = 'count';
    count.dataset.count = String(id);
    div.appendChild(count);
    hotbar.appendChild(div);
  });

  function updateSlotLabel() {
    const id = HOTBAR[selectedIndex];
    const def = BLOCKS[id];
    if (!def) return;
    const left = counts[id] ?? 0;
    slotNameB.textContent = def.name.toUpperCase();
    slotNameN.textContent = `×${left}`;
    slotNameN.classList.toggle('none', left <= 0);
    slotNameHint.textContent = OPTICAL.has(id) ? 'RMB place · R turn' : 'LMB mine · RMB place';
  }

  function setHotbar(selected) {
    selectedIndex = Math.max(0, Math.min(HOTBAR.length - 1, selected));
    [...hotbar.children].forEach((c, i) => c.classList.toggle('sel', i === selectedIndex));
    updateSlotLabel();
  }

  function setSpectrum(lit) {
    for (const r of receptorEls) r.classList.toggle('on', Boolean(lit[r.dataset.c]));
  }

  function setEclipse(elapsed, total, shards) {
    const frac = Math.max(0, Math.min(1, elapsed / total));
    el('eclipseFill').style.width = `${(frac * 100).toFixed(1)}%`;
    const remain = Math.max(0, total - elapsed);
    const m = Math.floor(remain / 60);
    const s = Math.floor(remain % 60);
    el('clock').textContent = `${m}:${String(s).padStart(2, '0')}`;
    el('shards').textContent = `◆ ${shards}`;
  }

  function setCrosshair(mode, rotation, progress) {
    orient.classList.toggle('show', mode === 'mirror' || mode === 'resonator' || mode === 'prism');
    const deg = mode === 'resonator' ? rotation * 90 : rotation * 30;
    plane.style.transform = `rotate(${deg}deg) scaleY(${mode === 'prism' ? 0.6 : 1})`;
    plane.style.borderRadius = mode === 'lens' ? '50%' : '0';
    crosshair.classList.toggle('mining', progress > 0.02);
    crosshair.style.setProperty('--mine', String(progress));
    orient.style.opacity = String(0.5 + (mode === 'mirror' ? 0.45 : 0.2));
  }

  function setOverlay(on) {
    el('overlaybadge').classList.toggle('on', on);
  }

  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  function setMode(mode, data = {}) {
    hud.classList.toggle('live', mode === 'play' || mode === 'pause');
    title.classList.toggle('on', mode === 'title');
    pause.classList.toggle('on', mode === 'pause');
    end.classList.toggle('on', mode === 'won' || mode === 'lost');
    if (mode === 'won' || mode === 'lost') {
      const won = mode === 'won';
      el('endKicker').textContent = won ? 'the beacon holds' : 'the last light fails';
      el('endTitle').textContent = won ? 'Dawn' : 'Eclipse';
      el('endBody').textContent = won
        ? 'Three colours answer the tower. The sky beam erupts and the twilight breaks.'
        : 'The sun has gone. The canyon keeps its mirrors, and its dark.';
      el('endFine').textContent = won ? 'The spectrum remembers you.' : 'R restarts instantly.';
      el('endTime').textContent = data.time ?? '0:00';
      el('endShards').textContent = String(data.shards ?? 0);
      el('endBounces').textContent = String(data.bounces ?? 0);
      el('endPlaced').textContent = String(data.placed ?? 0);
      const spec = el('endSpectrum');
      spec.innerHTML = SPECTRUM_ORDER.map((c) => `<span class="s ${c} ${data.lit?.[c] ? '' : 'off'}"><i></i>${c}</span>`).join('');
    }
  }

  function setCraft(canCraft) {
    el('hints').style.opacity = canCraft ? '1' : '0.55';
  }

  function setCounts(next) {
    counts = next;
    for (const node of root.querySelectorAll('.count')) {
      const id = Number(node.dataset.count);
      node.textContent = String(counts[id] ?? 0);
      node.classList.toggle('none', (counts[id] ?? 0) <= 0);
    }
    updateSlotLabel();
  }

  function setSensitivity(value) {
    sensitivity = Math.max(0.0006, Math.min(0.0042, Number(value) || 0.0018));
    const slider = Math.round(sensitivity * 1_000_000);
    if (Number(sensInput.value) !== slider) sensInput.value = String(slider);
    sensVal.textContent = `${(sensitivity * 1000).toFixed(1)}×`;
  }

  sensInput.addEventListener('input', () => {
    setSensitivity(Number(sensInput.value) / 1_000_000);
    callbacks.sensitivity?.(sensitivity);
  });
  sensInput.addEventListener('change', () => callbacks.sensitivity?.(sensitivity));

  el('startBtn').addEventListener('click', (e) => { e.stopPropagation(); callbacks.start?.(); });
  el('resumeBtn').addEventListener('click', (e) => { e.stopPropagation(); callbacks.resume?.(); });
  el('restartBtn').addEventListener('click', (e) => { e.stopPropagation(); callbacks.restart?.(); });
  el('againBtn').addEventListener('click', (e) => { e.stopPropagation(); callbacks.restart?.(); });

  return {
    setHotbar, setSpectrum, setEclipse, setCrosshair, setOverlay, toast, setMode, setCraft, setCounts, setSensitivity,
    getSensitivity: () => sensitivity,
    getMode: () => (end.classList.contains('on') ? 'End' : pause.classList.contains('on') ? 'Pause' : title.classList.contains('on') ? 'Title' : 'Play'),
    hideBoot() { const b = document.getElementById('boot'); if (b) { b.classList.add('gone'); setTimeout(() => b.remove(), 1000); } },
  };
}
