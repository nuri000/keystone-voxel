// Procedural WebAudio: twilight wind, a slow evolving pad, stone crunches, crystalline chimes
// pitched by beam bounce count, the prism's three-note spectrum arpeggio and the hard-light
// bridge chord. No audio files: every sound is synthesised when it is played.

const SCALE = [0, 3, 5, 7, 10, 12, 15, 19];

export function createAudio() {
  let ctx = null;
  let master = null;
  let wet = null;
  let ambient = null;
  let pad = null;
  let started = false;
  let lastStep = 0;

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.6;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      master.connect(comp).connect(ctx.destination);
      const conv = ctx.createConvolver();
      conv.buffer = impulse(2.6, 2.2);
      wet = ctx.createGain();
      wet.gain.value = 0.32;
      conv.connect(wet).connect(master);
      wet.__conv = conv;
    }
    return ctx;
  }

  function impulse(seconds, decay) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const n = Math.random() * 2 - 1;
        last = last * 0.62 + n * 0.38;
        d[i] = last * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  function noiseBuffer(seconds = 0.3) {
    const rate = ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = ctx.createBuffer(1, len, rate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function send(node, amount = 0.35) {
    if (!wet) return;
    const g = ctx.createGain();
    g.gain.value = amount;
    node.connect(g).connect(wet.__conv);
  }

  function tone(freq, dur, opts = {}) {
    if (!ctx) return;
    const t = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (opts.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slide), t + dur);
    if (opts.detune) osc.detune.value = opts.detune;
    const peak = (opts.gain ?? 0.18);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + Math.min(0.03, dur * 0.3));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(master);
    if (opts.wet) send(gain, opts.wet);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function noise(dur, freq, q, gainAmt = 0.25, delay = 0, wetAmt = 0.1) {
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(Math.max(0.08, dur));
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainAmt, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(master);
    if (wetAmt) send(g, wetAmt);
    src.start(t);
  }

  function startAmbience() {
    if (!ctx || ambient) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(4);
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    lp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0.055;
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain).connect(lp.frequency);
    src.connect(lp).connect(g).connect(master);
    src.start();
    lfo.start();
    ambient = { src, g, lp, lfo };
  }

  function startPad() {
    if (!ctx || pad) return;
    const notes = [55, 82.4, 110, 164.8];
    const nodes = [];
    const bus = ctx.createGain();
    bus.gain.value = 0.035;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;
    filter.Q.value = 1.4;
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.045;
    lfoGain.gain.value = 220;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    for (const f of notes) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 12;
      const g = ctx.createGain();
      g.gain.value = 0.28;
      o.connect(g).connect(filter);
      o.start();
      nodes.push({ o, g });
    }
    filter.connect(bus).connect(master);
    send(bus, 0.5);
    pad = { bus, filter, nodes, lfo };
  }

  function start() {
    const c = ensure();
    if (!c) return;
    if (c.state === 'suspended') c.resume();
    if (started) return;
    started = true;
    startAmbience();
    startPad();
    tone(110, 2.4, { type: 'sine', gain: 0.05, wet: 0.3 });
  }

  return {
    start,
    get ready() { return started; },
    step(sprint) {
      const now = performance.now();
      if (now - lastStep < 220) return;
      lastStep = now;
      noise(0.07, 240 + Math.random() * 120, 0.9, sprint ? 0.11 : 0.07, 0, 0.04);
    },
    mine(progress) {
      noise(0.045, 900 + Math.random() * 400, 1.4, 0.05 + progress * 0.04, 0, 0.02);
    },
    breakBlock() {
      noise(0.18, 380, 0.7, 0.24, 0, 0.2);
      noise(0.1, 1400, 1.1, 0.08, 0.01, 0.1);
      tone(120, 0.18, { type: 'triangle', gain: 0.09, slide: 70, wet: 0.15 });
    },
    place() {
      noise(0.09, 700, 1.1, 0.15, 0, 0.12);
      tone(240, 0.12, { type: 'triangle', gain: 0.06, slide: 180, wet: 0.15 });
    },
    rotate() {
      tone(880, 0.14, { type: 'triangle', gain: 0.05, wet: 0.2 });
      tone(1320, 0.1, { type: 'sine', gain: 0.03, delay: 0.03, wet: 0.3 });
    },
    chime(bounces = 0, color = 'gold') {
      if (!ctx) return;
      const base = { gold: 392, cyan: 523.25, amber: 440, violet: 349.23 }[color] ?? 392;
      const semis = SCALE[Math.min(SCALE.length - 1, bounces)];
      const f = base * Math.pow(2, semis / 12);
      tone(f, 0.9, { type: 'sine', gain: 0.1, wet: 0.6 });
      tone(f * 2.01, 0.7, { type: 'sine', gain: 0.035, delay: 0.02, wet: 0.5 });
      tone(f * 3.99, 0.4, { type: 'sine', gain: 0.012, delay: 0.03, wet: 0.4 });
    },
    prism() {
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((f, i) => tone(f, 0.65, { type: 'sine', gain: 0.06, delay: i * 0.055, wet: 0.55 }));
    },
    bridge() {
      const chord = [261.63, 329.63, 392.0, 523.25];
      chord.forEach((f, i) => {
        tone(f, 2.2, { type: 'triangle', gain: 0.045, delay: i * 0.03, wet: 0.5 });
        tone(f * 1.5, 1.6, { type: 'sine', gain: 0.02, delay: 0.04 + i * 0.03, wet: 0.45 });
      });
    },
    shard() {
      [1046.5, 1396.9, 1568].forEach((f, i) => tone(f, 0.4, { type: 'sine', gain: 0.05, delay: i * 0.04, wet: 0.4 }));
    },
    heartbeat(stage) {
      if (!ctx) return;
      tone(52, 0.22, { type: 'sine', gain: 0.16 + stage * 0.05, slide: 38 });
      tone(46, 0.28, { type: 'sine', gain: 0.11 + stage * 0.04, delay: 0.16, slide: 32 });
    },
    win() {
      const chord = [261.63, 329.63, 392.0, 523.25, 659.25, 783.99];
      chord.forEach((f, i) => tone(f, 4.0, { type: 'triangle', gain: 0.07, delay: i * 0.09, wet: 0.7 }));
      tone(130.81, 4.0, { type: 'sine', gain: 0.1, wet: 0.3 });
      noise(0.6, 300, 0.6, 0.1, 0, 0.4);
    },
    lose() {
      tone(110, 2.8, { type: 'sawtooth', gain: 0.06, slide: 42, wet: 0.4 });
      tone(82.4, 3.0, { type: 'sine', gain: 0.08, slide: 30, wet: 0.4 });
    },
    eclipse(intensity) {
      if (!ctx || !pad) return;
      pad.filter.frequency.setTargetAtTime(500 - intensity * 260, ctx.currentTime, 1.2);
      master.gain.setTargetAtTime(0.6 - intensity * 0.12, ctx.currentTime, 1.5);
    },
  };
}
