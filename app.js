'use strict';
const $ = id => document.getElementById(id);
const canvas = $('c'), ctx = canvas.getContext('2d', { alpha: false });
let W = 1280, H = 720;                 // reshaped to fill an upright phone, see fit()
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
const TAU = Math.PI * 2;

/* ---------- Settings: change these to taste ---------- */
const PINCH_IN = 0.27, PINCH_OUT = 0.40; // thumb-index gap / palm size
const GRAB_RADIUS = 60;                  // px from a string's end to pick it up
const MIN_FLICK = 260;                   // px/s, slower crossings are silent
const MIN_LENGTH = 60;                   // px, shorter strings vanish when let go
const MAX_STRINGS = 12;
const LOW = 130.81;                      // Hz, the lowest note (C3)
const FACE = '"Figtree","Helvetica Neue",Arial,sans-serif';

/* ---------- Skies: each is a scale and its colours. Every note in a scale sounds good with the others ---------- */
const SKIES = [
  { name: 'Northern', steps: [0, 2, 4, 7, 9],         colors: ['#3dffa8', '#2ee6d0', '#7dff6b', '#4fb8ff', '#b07bff'], far: '#7a3cff' },
  { name: 'Dawn',     steps: [0, 2, 4, 7, 9, 11],     colors: ['#ffb65c', '#ff7f7a', '#ff5fa2', '#ffd884', '#ff9a5c', '#e07bff'], far: '#ff3f8e' },
  { name: 'Deep',     steps: [0, 3, 5, 7, 10],        colors: ['#4f8dff', '#37d0ff', '#8a6bff', '#5af0e0', '#c26bff'], far: '#2b2bff' },
  { name: 'Dream',    steps: [0, 2, 4, 6, 7, 9, 11],  colors: ['#ff7bd5', '#b98cff', '#7bdcff', '#8dffcf', '#ffe08a', '#ff9ab0', '#9a9bff'], far: '#c03cff' },
];
const LETTERS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
let sky = 0;
const colorOf = semi => { const k = SKIES[sky], i = k.steps.indexOf(semi % 12); return k.colors[(i + 1 ? i : 0) % k.colors.length]; };

// Length sets pitch over three octaves (0 to 36 semitones), snapped to the scale.
const reach = () => W < H ? 1.6 : 1;     // a narrow screen still reaches the low notes
const lengthFor = semi => 150 * 7.3 ** ((36 - semi) / 36) / reach();
function noteFor(len) {
  const want = Math.max(0, Math.min(36, 36 - 36 * Math.log(Math.max(len, 1) * reach() / 150) / Math.log(7.3)));
  let best = 0, d = 99;
  for (let o = 0; o <= 36; o += 12) for (const s of SKIES[sky].steps) if (o + s <= 36 && Math.abs(o + s - want) < d) { d = Math.abs(o + s - want); best = o + s; }
  return best;
}
const freqOf = semi => LOW * 2 ** (semi / 12);

/* ---------- Sound: every tone is computed, no samples ---------- */
let audio = null, bus = null, space = null, droneGain = null, recordTap = null, droneOn = true, droneTimer = 0, droneAt = 0, droneStep = 0;
const cache = new Map();
const RATE = 24000;

// A glassy harp: a plucked string with a soft bell an octave and a fifth above it.
function finish(out, attack, release) {
  const n = out.length; let peak = 1e-6;
  for (let i = 0; i < n; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
  for (let i = 0; i < n; i++) out[i] *= (i < attack ? i / attack : 1) * (i > n - release ? (n - i) / release : 1) / peak;
  return out;
}
function partial(out, freq, level, decay) {
  if (freq > RATE * 0.45) return;
  const w = TAU * freq / RATE, c = 2 * Math.cos(w), k = Math.exp(-decay / RATE);
  let s1 = 0, s2 = -Math.sin(w), e = level;
  for (let i = 0; i < out.length; i++) { out[i] += s1 * e; e *= k; const v = c * s1 - s2; s2 = s1; s1 = v; }
}
function tone(freq, seconds) {
  const out = new Float32Array(Math.floor(RATE * seconds));
  for (let k = 1; k <= 14; k++) partial(out, freq * k, Math.abs(Math.sin(Math.PI * k * 0.29)) / k ** 1.35, 0.9 + 0.55 * k + freq / 700);
  partial(out, freq * 1.0025, 0.35, 1.1 + freq / 700);          // a second string, a hair sharp, for shimmer
  partial(out, freq * 3.01, 0.16, 5); partial(out, freq * 5.42, 0.1, 9); partial(out, freq * 8.9, 0.05, 16);
  return finish(out, 30, RATE * 0.3);
}
function pad(freq) {                              // slow warm air underneath
  const out = new Float32Array(RATE * 9);
  for (const d of [0.9975, 1, 1.0028]) for (let k = 1; k <= 5; k++) partial(out, freq * k * d, 1 / k ** 1.9, 0.02);
  return finish(out, RATE * 3.2, RATE * 4.5);
}
function bufferFor(semi, long) {
  const key = semi + (long ? 'd' : '');
  let buf = cache.get(key);
  if (!buf && audio) {
    const f = freqOf(semi), data = long ? pad(f) : tone(f, Math.max(2.4, 4.6 - semi / 18));
    buf = audio.createBuffer(1, data.length, RATE); buf.copyToChannel(data, 0); cache.set(key, buf);
  }
  return buf;
}
// The echo of a huge open space, tuned so the scale's own notes hang in the air.
function tuneSpace() {
  if (!audio) return;
  const len = Math.floor(audio.sampleRate * 3.2), ir = audio.createBuffer(2, len, audio.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch); let lp = 0;
    for (let i = 0; i < len; i++) { lp += 0.4 * (Math.random() * 2 - 1 - lp); d[i] = lp * 1.2 * (1 - i / len) ** 3; }
    for (const o of [12, 24]) for (const s of SKIES[sky].steps) {
      const w = TAU * freqOf(o + s) * (1 + (ch ? 1 : -1) * 0.0006) / audio.sampleRate, c = 2 * Math.cos(w), k = Math.exp(-1.7 / audio.sampleRate);
      let s1 = 0, s2 = -Math.sin(w), e = 0.03;
      for (let i = 0; i < len; i++) { const v = c * s1 - s2; s2 = s1; s1 = v; d[i] += v * e; e *= k; }
    }
    for (let i = len - 2000; i < len; i++) d[i] *= (len - i) / 2000;
  }
  space.buffer = ir;
}
function startAudio() {
  if (audio) { audio.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audio = new AC({ latencyHint: 'interactive' });
  bus = audio.createGain(); bus.gain.value = 0.6;
  droneGain = audio.createGain(); droneGain.gain.value = droneOn ? 0.16 : 0;
  const comp = audio.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  const wet = audio.createGain(); wet.gain.value = 0.6;
  bus.connect(comp); droneGain.connect(comp); comp.connect(audio.destination);
  if (audio.createMediaStreamDestination) { recordTap = audio.createMediaStreamDestination(); comp.connect(recordTap); }
  audio.resume();
  setTimeout(() => {                              // after the tap has been answered
    space = audio.createConvolver(); tuneSpace(); bus.connect(space); space.connect(wet); wet.connect(comp);
  }, 60);
}
function sound(str, semi, speed) {
  if (!audio || audio.state !== 'running') return;
  const force = Math.min(1, speed / 3500), t = audio.currentTime;
  if (str.voice) { str.voice.g.gain.cancelScheduledValues(t); str.voice.g.gain.setTargetAtTime(0, t, 0.02); }
  const src = audio.createBufferSource(), g = audio.createGain(), lp = audio.createBiquadFilter();
  src.buffer = bufferFor(semi); lp.type = 'lowpass'; lp.frequency.value = 1600 + 9000 * force; g.gain.value = 0.25 + 0.75 * force;
  src.connect(lp); lp.connect(g);
  if (audio.createStereoPanner) {
    const p = audio.createStereoPanner(); p.pan.value = Math.max(-0.7, Math.min(0.7, ((str.a.x + str.b.x) / W - 1) * 0.8));
    g.connect(p); p.connect(bus);
  } else g.connect(bus);
  src.start(); str.voice = { g, src, semi, now: semi };
}
// Stretch a ringing string and the note glides.
function bend(s) {
  const v = s.voice; if (!v) return;
  const semi = noteOf(s); if (semi === v.now) return;
  v.now = semi; v.src.playbackRate.setTargetAtTime(2 ** ((semi - v.semi) / 12), audio.currentTime, 0.07);
}
// The pad: root and fifth, with one drifting note of the scale on top.
function droneTick() {
  if (!audio || audio.state !== 'running' || mode === 'idle' || !droneOn) return;
  if (droneAt < audio.currentTime) droneAt = audio.currentTime + 0.1;
  while (droneAt < audio.currentTime + 1.5) {
    const k = SKIES[sky].steps, n = droneStep++, src = audio.createBufferSource();
    src.buffer = bufferFor([0, 7, 12 + k[(n * 2) % k.length]][n % 3], true);
    src.connect(droneGain); src.start(droneAt); droneAt += 2.1;
  }
}
setInterval(droneTick, 250);

/* ---------- Strings ---------- */
let strings = [], melody = [], curtains = [], flares = [], dust = [], slot = 0;
const lengthOf = s => Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y);
const noteOf = s => noteFor(lengthOf(s));

function pull(ax, ay, holdA, bx, by, holdB) {
  if (strings.length >= MAX_STRINGS) strings.shift();
  const s = { a: { x: ax, y: ay, hold: holdA }, b: { x: bx, y: by, hold: holdB }, pulling: true, amp: 0, hit: 0.5, at: -1e9, last: -1e9, voice: null };
  strings.push(s);
  return s;
}
const endHeldBy = id => { for (const s of strings) for (const e of [s.a, s.b]) if (e.hold === id) return e; return null; };
function letGo(id) {
  for (const s of [...strings]) for (const e of [s.a, s.b]) {
    if (e.hold !== id) continue;
    e.hold = null; s.pulling = false;
    if (lengthOf(s) < MIN_LENGTH) strings = strings.filter(o => o !== s);
    else { const n = noteOf(s); setTimeout(() => bufferFor(n), 30); }
  }
}
function grab(id, x, y) {
  let best = null, d = GRAB_RADIUS;
  for (const s of strings) for (const e of [s.a, s.b]) {
    const q = Math.hypot(e.x - x, e.y - y);
    if (!e.hold && q < d) { d = q; best = e; }
  }
  if (best) best.hold = id;
  return best;
}
// One octave of the scale, spread like a harp or an open wing: long and low at the bottom, short and high at the top.
function fullSet() {
  clearStrings();
  const notes = [...SKIES[sky].steps.map(s => 12 + s), 24], tall = W < H, idle = mode === 'idle', n = notes.length;
  const inner = tall ? 120 : 150, wide = inner + lengthFor(12), ox = (idle && !tall ? W * 0.7 : W / 2) - wide * 0.5, oy = H * (idle ? (tall ? 0.42 : 0.74) : tall ? 0.72 : 0.8);
  notes.forEach((m, i) => {
    const a = (6 - 74 * i / (n - 1)) * Math.PI / 180, L = lengthFor(m), c = Math.cos(a), q = Math.sin(a);
    pull(ox + c * inner, oy + q * inner, null, ox + c * (inner + L), oy + q * (inner + L), null).pulling = false;
  });
  if (!idle) notes.forEach((m, i) => setTimeout(() => bufferFor(m), 60 * i));
}
function clearStrings() { for (const s of strings) if (s.voice) s.voice.g.gain.value = 0; strings = []; }

// Where path p>q crosses the string, as a fraction of its length, or -1.
function crossing(p, q, s) {
  const rx = q.x - p.x, ry = q.y - p.y, sx = s.b.x - s.a.x, sy = s.b.y - s.a.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-6) return -1;
  const t = ((s.a.x - p.x) * sy - (s.a.y - p.y) * sx) / den;
  const u = ((s.a.x - p.x) * ry - (s.a.y - p.y) * rx) / den;
  return t > 0 && t <= 1 && u > 0.02 && u < 0.98 ? u : -1;
}
function flick(p, q, dt, now) {
  const speed = Math.hypot(q.x - p.x, q.y - p.y) / dt;
  if (speed < MIN_FLICK) return;
  for (const s of strings) {
    if (s.pulling || now - s.last < 90) continue;
    const u = crossing(p, q, s);
    if (u >= 0) play(s, u, speed, now);
  }
}
function play(s, u, speed, now, quiet) {
  const semi = noteOf(s), force = Math.min(1, speed / 3500), color = colorOf(semi);
  s.last = s.at = now; s.hit = u; s.amp = 6 + 18 * force;
  const x = s.a.x + (s.b.x - s.a.x) * u, y = s.a.y + (s.b.y - s.a.y) * u;
  if (!quiet) {
    sound(s, semi, speed);
    const tall = W < H, SLOTS = tall ? 8 : 12, i = slot++ % SLOTS;      // this note becomes a star: later is further right, higher is higher up
    if (i === 0) for (const m of melody) m.end = Math.min(m.end, now + 900);
    melody.push({ i, x: W * (0.13 + 0.74 * i / (SLOTS - 1)) + (Math.random() - 0.5) * W * 0.03, y: H * (tall ? 0.37 : 0.27) - H * (tall ? 0.15 : 0.2) * semi / 36, fx: x, fy: y, at: now, end: now + 12000, color });
    if (melody.length > 26) melody.shift();
  }
  curtains.push({ ax: s.a.x, ay: s.a.y, bx: s.b.x, by: s.b.y, at: now, color, force, seed: Math.random() * 50 });
  if (curtains.length > 7) curtains.shift();
  flares.push({ x, y, at: now, color, size: 46 + 70 * force }); if (flares.length > 10) flares.shift();
  const count = reduced ? 0 : Math.round(6 + 16 * force);
  for (let i = 0; i < count; i++) {
    const v = Math.random();
    dust.push({ x: s.a.x + (s.b.x - s.a.x) * v, y: s.a.y + (s.b.y - s.a.y) * v, vx: (Math.random() - 0.5) * 70, vy: -30 - Math.random() * 170 * (0.4 + force), age: 0, life: 1.2 + Math.random() * 1.8, r: 1 + Math.random() * 2.2, w: Math.random() * TAU, color });
  }
  if (dust.length > 260) dust.splice(0, dust.length - 260);
}

/* ---------- Hands ---------- */
let hands = [], nextId = 1;
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
function onHands(found, now) {   // found: arrays of 21 points in canvas pixels
  const free = new Set(found.keys()), pairs = [], matched = new Set();
  hands.forEach(h => found.forEach((pts, i) => pairs.push([dist(h.raw[9], pts[9]), h, i])));
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [d, h, i] of pairs) {
    if (matched.has(h) || !free.has(i) || d > 420) continue;
    matched.add(h); free.delete(i); updateHand(h, found[i], now);
  }
  for (const i of free) {
    const h = { id: 'h' + nextId++, raw: found[i], pts: found[i].map(p => ({ ...p })), seen: now, born: now, pinch: false, gap: 1 };
    hands.push(h); matched.add(h); readPinch(h);
  }
  hands = hands.filter(h => matched.has(h) || now - h.seen < 220 || (letGo(h.id), false));   // forgive a few blurred frames
  const ready = hands.filter(h => h.pinch && !endHeldBy(h.id));                              // both pinching and empty: a new string
  if (ready.length === 2) { const [p, q] = ready.map(h => h.tip); pull(p.x, p.y, ready[0].id, q.x, q.y, ready[1].id); }
}
function updateHand(h, pts, now) {
  const dt = Math.max(0.008, (now - h.seen) / 1000), prev = h.raw;
  h.raw = pts; h.seen = now;
  h.pts.forEach((p, i) => {            // steady when still, instant when fast
    const k = Math.min(1, 0.35 + dist(p, pts[i]) / 40);
    p.x += (pts[i].x - p.x) * k; p.y += (pts[i].y - p.y) * k;
  });
  readPinch(h);
  if (!endHeldBy(h.id)) for (const i of [8, 12, 16, 20]) flick(prev[i], pts[i], dt, now);
}
function readPinch(h) {
  const p = h.pts;
  h.gap = dist(p[4], p[8]) / Math.max(1, dist(p[0], p[9]));
  h.tip = { x: (p[4].x + p[8].x) / 2, y: (p[4].y + p[8].y) / 2 };
  if (!h.pinch && h.gap < PINCH_IN) { h.pinch = true; grab(h.id, h.tip.x, h.tip.y); }
  else if (h.pinch && h.gap > PINCH_OUT) { h.pinch = false; letGo(h.id); }
  const e = endHeldBy(h.id);
  if (e) { e.x = h.tip.x; e.y = h.tip.y; }
}

/* ---------- Mouse and touch: drag or two fingers pull, a swipe plays ---------- */
let mode = 'idle';
const ptr = new Map();
const at = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height, t: performance.now() }; };
canvas.addEventListener('pointerdown', e => {
  if (mode === 'idle') return;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const p = at(e), id = 'p' + e.pointerId;
  ptr.set(e.pointerId, p);
  if (grab(id, p.x, p.y)) return;
  if (e.pointerType === 'mouse') { pull(p.x, p.y, null, p.x, p.y, id); return; }
  const other = [...ptr.keys()].find(k => k !== e.pointerId && !endHeldBy('p' + k));
  if (other !== undefined) { const q = ptr.get(other); pull(q.x, q.y, 'p' + other, p.x, p.y, id); }
});
canvas.addEventListener('pointermove', e => {
  if (mode === 'idle') return;
  const q = at(e), p = ptr.get(e.pointerId);
  ptr.set(e.pointerId, q);
  const end = endHeldBy('p' + e.pointerId);
  if (end) { end.x = q.x; end.y = q.y; return; }
  if (p) flick(p, q, Math.max(0.008, (q.t - p.t) / 1000), q.t);
});
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(type, e => { letGo('p' + e.pointerId); ptr.delete(e.pointerId); });

/* ---------- Drawing ---------- */
let video = null;
function crop() {                 // part of the camera frame that fills the canvas
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(W / vw, H / vh);
  return { k, x: (vw - W / k) / 2, y: (vh - H / k) / 2 };
}
const hex = (c, a) => c + Math.round(a * 255).toString(16).padStart(2, '0');
const cg = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
let night = null;                                 // stars and darkness laid over the picture, painted once per size
function paintNight() {
  const [c, g] = cg(W, H), d = g.createLinearGradient(0, 0, 0, H);
  d.addColorStop(0, '#020618e6'); d.addColorStop(0.32, '#030a2496'); d.addColorStop(0.7, '#04103052'); d.addColorStop(1, '#020818a0');
  g.fillStyle = d; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 230; i++) {
    const y = H * Math.random() ** 1.9, r = 0.6 + Math.random() ** 4 * 2.2;
    g.globalAlpha = (0.25 + 0.75 * Math.random()) * (1 - 0.85 * y / H); g.fillStyle = ['#ffffff', '#cfe0ff', '#ffe9cf'][i % 3]; g.beginPath(); g.arc(Math.random() * W, y, r, 0, TAU); g.fill();
  }
  night = c;
}
const stripes = new Map(), glows = new Map();
function stripe(color, far) {                     // one soft vertical ray of aurora
  const key = color + far; if (stripes.has(key)) return stripes.get(key);
  const [c, g] = cg(32, 256), v = g.createLinearGradient(0, 256, 0, 0);
  v.addColorStop(0, hex(color, 0)); v.addColorStop(0.05, hex(color, 0.95)); v.addColorStop(0.3, hex(color, 0.5)); v.addColorStop(0.65, hex(far, 0.28)); v.addColorStop(1, hex(far, 0));
  g.fillStyle = v; g.fillRect(0, 0, 32, 256);
  const m = g.createLinearGradient(0, 0, 32, 0); m.addColorStop(0, '#0000'); m.addColorStop(0.5, '#000'); m.addColorStop(1, '#0000');
  g.globalCompositeOperation = 'destination-in'; g.fillStyle = m; g.fillRect(0, 0, 32, 256);
  stripes.set(key, c); return c;
}
function glow(color) {
  if (glows.has(color)) return glows.get(color);
  const [c, g] = cg(64, 64), d = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  d.addColorStop(0, '#ffffff'); d.addColorStop(0.16, hex(color, 0.9)); d.addColorStop(0.45, hex(color, 0.22)); d.addColorStop(1, hex(color, 0));
  g.fillStyle = d; g.fillRect(0, 0, 64, 64); glows.set(color, c); return c;
}
function star(x, y, r, color, alpha = 1, turn = 0) {   // a glow with four fine points
  ctx.globalAlpha = alpha; ctx.drawImage(glow(color), x - r * 1.5, y - r * 1.5, r * 3, r * 3);
  ctx.fillStyle = '#fff'; ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = turn + i * TAU / 8, q = i % 2 ? r * 0.13 : r * (i % 4 ? 0.75 : 1.25); ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
  ctx.fill(); ctx.globalAlpha = 1;
}
function drawCurtain(c, now) {
  const t = Math.max(0, now - c.at) / 1000, life = 3.4; if (t > life) return false;
  const len = Math.hypot(c.bx - c.ax, c.by - c.ay), n = Math.max(10, Math.min(30, Math.round(len / 17))), img = stripe(c.color, SKIES[sky].far);
  const tallness = (170 + 260 * c.force) * (1 - Math.exp(-t * 3.2)), fade = Math.min(1, (life - t) / 2.2) * (0.35 + 0.4 * c.force), w = len / n * 2.7;
  for (let i = 0; i <= n; i++) {
    const u = i / n, fold = Math.sin(u * 9 + t * 1.5 + c.seed) * 0.5 + Math.sin(u * 21 - t * 2.1 + c.seed * 2) * 0.3;
    const h = tallness * (0.62 + 0.38 * fold) * (0.45 + 0.55 * Math.sin(Math.PI * u)), x = c.ax + (c.bx - c.ax) * u + Math.sin(u * 6 + t * 1.3 + c.seed) * 16 * Math.min(1, t), y = c.ay + (c.by - c.ay) * u;
    ctx.globalAlpha = Math.max(0, fade * (0.5 + 0.5 * Math.sin(u * 15 + t * 2.6 + c.seed)) * 0.8 + fade * 0.2);
    ctx.drawImage(img, x - w / 2, y - h, w, h);
  }
  ctx.globalAlpha = 1; return true;
}
function drawFlare(f, now) {
  const t = Math.max(0, now - f.at) / 700; if (t >= 1) return false;
  const e = 1 - (1 - t) ** 3, r = f.size * (0.7 + 0.8 * e);
  ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = (1 - t) ** 1.6; ctx.drawImage(glow(f.color), f.x - r, f.y - r, r * 2, r * 2);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = (1 - t) * 0.55; ctx.strokeStyle = f.color; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, f.size * 0.95 * e, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
  return true;
}
// The tune you play, drawn as a constellation: each note flies up and becomes a star.
function drawMelody(now) {
  melody = melody.filter(m => now < m.end);
  let prev = null;
  for (const m of melody) {
    const t = Math.min(1, Math.max(0, now - m.at) / 550), out = Math.min(1, (m.end - now) / 900);
    if (t < 1) {
      const pos = q => { const e = q * q * (3 - 2 * q); return [m.fx + (m.x - m.fx) * e + Math.sin(q * Math.PI) * 40, m.fy + (m.y - m.fy) * e]; };
      for (let j = 0; j < 7; j++) { const [x, y] = pos(Math.max(0, t - j * 0.035)); star(x, y, 13 - j * 1.5, m.color, 0.9 - j * 0.12); }
    } else {
      if (prev && m.i === prev.i + 1) {
        const g = Math.min(1, (now - m.at - 550) / 300);
        ctx.globalAlpha = 0.6 * Math.min(out, prev.out); ctx.strokeStyle = '#dfeaff'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(prev.x + (m.x - prev.x) * g, prev.y + (m.y - prev.y) * g); ctx.stroke();
      }
      star(m.x, m.y, 15 + 3 * Math.sin(now / 260 + m.x) + 16 * Math.max(0, 1 - (now - m.at - 550) / 400), m.color, out);
      prev = { i: m.i, x: m.x, y: m.y, out };
    }
  }
  ctx.globalAlpha = 1;
}
function wave(s, amp, phase) {
  const { a, b } = s, len = lengthOf(s) || 1, nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
  ctx.beginPath();
  if (amp <= 0.2) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  else for (let i = 0; i <= 40; i++) {
    const u = i / 40; let d = 0;
    for (let m = 1; m <= 4; m++) d += Math.sin(m * Math.PI * s.hit) * Math.sin(m * Math.PI * u) * Math.cos(phase * m) / m;
    d *= amp;
    const x = a.x + (b.x - a.x) * u + nx * d, y = a.y + (b.y - a.y) * u + ny * d;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
}
function drawString(s, now) {
  const { a, b } = s, age = Math.max(0, now - s.at) / 1000, amp = s.amp * Math.exp(-age * 1.9), phase = age * 46;
  const semi = noteOf(s), color = colorOf(semi), held = s.pulling || a.hold || b.hold;
  if (a.hold || b.hold) bend(s);
  ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = color;
  for (const [w, o] of [[22, 0.10], [11, 0.22], [5, 0.6]]) { ctx.lineWidth = w; ctx.globalAlpha = Math.min(1, o * (1 + Math.min(1.2, amp / 8))); wave(s, amp, phase); }
  ctx.globalAlpha = 1; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; wave(s, amp, phase);
  const r = 17 + Math.min(12, amp) + 2 * Math.sin(now / 300 + a.x);
  star(a.x, a.y, r, color); star(b.x, b.y, r, color);
  ctx.restore();
  if (held) plain(LETTERS[semi % 12], (a.x + b.x) / 2, (a.y + b.y) / 2 - 22, 28, '#fff');
}
// Each hand is a constellation: a star on every joint, joined by fine dotted lines.
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
function drawHand(h, now) {
  const p = h.pts, palm = dist(p[0], p[9]), grow = Math.min(1, Math.max(0, now - h.born) / 500), k = SKIES[sky].colors;
  ctx.save(); ctx.globalAlpha = 0.75 * grow; ctx.strokeStyle = '#dfeaff'; ctx.lineWidth = Math.max(1.4, palm * 0.012); ctx.setLineDash([2, Math.max(5, palm * 0.045)]); ctx.lineCap = 'round'; ctx.beginPath();
  for (const [i, j] of BONES) { ctx.moveTo(p[i].x, p[i].y); ctx.lineTo(p[j].x, p[j].y); }
  ctx.stroke(); ctx.setLineDash([]);
  p.forEach((q, i) => { const tip = i && i % 4 === 0; star(q.x, q.y, Math.max(6, palm * (tip ? 0.15 : 0.065)) * (0.88 + 0.16 * Math.sin(now / 190 + i * 2.1)), tip ? k[(i / 4) % k.length] : '#bcd4ff', grow, tip ? now / 2600 : 0); });
  ctx.restore();
}
function drawDust(dt, now) {
  dust = dust.filter(p => {
    p.age += dt; if (p.age > p.life) return false;
    p.vy *= 0.985; p.x += (p.vx + Math.sin(now / 500 + p.w) * 22) * dt; p.y += p.vy * dt;
    const a = Math.sin(Math.PI * p.age / p.life) * (0.6 + 0.4 * Math.sin(now / 90 + p.w)), r = p.r * 4;
    ctx.globalAlpha = Math.max(0, a); ctx.drawImage(glow(p.color), p.x - r, p.y - r, r * 2, r * 2); return true;
  });
  ctx.globalAlpha = 1;
}
function plain(text, x, y, size, color) {
  ctx.font = '600 ' + size + 'px ' + FACE; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
  ctx.lineWidth = 5; ctx.strokeStyle = '#020618a0'; ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
}
let lastDraw = performance.now(), nextIdle = 0;
function draw() {
  requestAnimationFrame(draw);
  const now = performance.now();
  const dt = Math.min(0.05, Math.max(0, now - lastDraw) / 1000); lastDraw = now;
  if (mode === 'cam' && video?.videoWidth) {
    const c = crop();
    ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(video, c.x, c.y, W / c.k, H / c.k, 0, 0, W, H); ctx.restore();
  } else { ctx.fillStyle = '#0a1536'; ctx.fillRect(0, 0, W, H); }
  ctx.drawImage(night, 0, 0);
  if (mode === 'idle' && strings.length && now > nextIdle) {
    nextIdle = now + 700;
    if (!reduced) play(strings[Math.floor(Math.random() * strings.length)], 0.2 + Math.random() * 0.6, 1500, now, true);
  }
  ctx.globalCompositeOperation = 'lighter';
  curtains = curtains.filter(c => drawCurtain(c, now));
  ctx.globalCompositeOperation = 'source-over';
  drawMelody(now);
  if (mode === 'cam') hands.forEach(h => drawHand(h, now));
  strings.forEach(s => drawString(s, now));
  flares = flares.filter(f => drawFlare(f, now));
  drawDust(dt, now);
  recordFrame(now);
  if (mode === 'cam' && !tracking) plain('Hand tracking ' + (percent() < 100 ? percent() + '%' : 'starting…'), W / 2, H * 0.3, 26, '#fff');
  if (mode === 'touch' && !strings.length) plain(matchMedia('(pointer:coarse)').matches ? 'Put two fingers down and spread them' : 'Drag to pull a string, then sweep across it', W / 2, H / 2, 26, '#fff');
}

/* ---------- Recorder: clean 9:16 or 16:9 video with the sound, none of the buttons ---------- */
let recorder = null, recCanvas = null, rg = null, recSince = 0, clip = null, clipUrl = '';
function recordFrame(now) {
  if (!recorder) return;
  const rw = recCanvas.width, rh = recCanvas.height, k = Math.max(rw / W, rh / H);
  rg.drawImage(canvas, (rw - W * k) / 2, (rh - H * k) / 2, W * k, H * k);
  const t = Math.floor((now - recSince) / 1000), text = 'Finish ' + Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  if ($('rec').textContent !== text) $('rec').textContent = text;
  if (t >= 90) stopRecording();
}
function startRecording() {
  const type = ['video/mp4;codecs=avc1.4D401F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => window.MediaRecorder?.isTypeSupported(t));
  if (!type || !canvas.captureStream) { toast('This browser cannot record. Use your phone\'s screen recorder.'); return; }
  recCanvas = document.createElement('canvas'); [recCanvas.width, recCanvas.height] = W < H ? [720, 1280] : [1280, 720];
  rg = recCanvas.getContext('2d', { alpha: false }); rg.drawImage(canvas, 0, 0);
  const out = recCanvas.captureStream(30), parts = [];
  recordTap?.stream.getAudioTracks().forEach(t => out.addTrack(t));
  const r = new MediaRecorder(out, { mimeType: type, videoBitsPerSecond: 8e6, audioBitsPerSecond: 192e3 });
  r.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  r.onstop = () => {
    out.getVideoTracks().forEach(t => t.stop());
    const mp4 = type.startsWith('video/mp4'), h264 = mp4 && /avc1/.test(r.mimeType || type);
    clip = new File(parts, 'aurora-harp.' + (mp4 ? 'mp4' : 'webm'), { type: type.split(';')[0] });
    if (!clip.size) { toast('The recording came out empty. Try again.'); return; }
    URL.revokeObjectURL(clipUrl); clipUrl = URL.createObjectURL(clip);
    $('clip').src = clipUrl; $('save').href = clipUrl; $('save').download = clip.name;
    $('share').hidden = !navigator.canShare?.({ files: [clip] });
    $('cliptext').textContent = h264 ? 'Ready for Instagram.' : 'This browser saved a format that Instagram may refuse. If it does, use your phone\'s screen recorder instead.';
    $('result').hidden = false;
  };
  r.start(1000); recorder = r; recSince = performance.now(); $('rec').classList.add('on');
}
function stopRecording() { if (!recorder) return; const r = recorder; recorder = null; $('rec').classList.remove('on'); $('rec').textContent = 'Record'; if (r.state !== 'inactive') r.stop(); }
let toastTimer = 0;
function toast(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }

/* ---------- Tracker: downloads as soon as the page opens, then stays on the device ---------- */
const VERSION = '3';                              // raise this whenever anything in vendor/ changes
const FILES = {                                   // name: [saved as, download size]
  'hands_solution_simd_wasm_bin.wasm': ['hands_solution_simd_wasm_bin.wasm.gz', 1811507],
  'hands_solution_packed_assets.data': ['hands_solution_packed_assets.data.gz', 1819836],
  'hand_landmark_lite.tflite': ['hand_landmark_lite.tflite.gz', 1762114],
};
const TOTAL = Object.values(FILES).reduce((n, f) => n + f[1], 0);
let cameraSettled = Promise.resolve(), tap;
const tapped = new Promise(ok => tap = ok);
let tracker = null, stream = null, tracking = false, run = 0, got = 0;
const percent = () => Math.min(100, Math.floor(100 * got / TOTAL));

async function fetchFile(name) {                  // returns a blob: URL of the unpacked file
  const url = new URL('vendor/' + FILES[name][0] + '?v=' + VERSION, document.baseURI).href;
  let store = null, res = null, packed;
  try { for (const k of await caches.keys()) if (k.startsWith('air-strings-') && k !== 'air-strings-' + VERSION) await caches.delete(k); } catch {}
  try { store = await caches.open('air-strings-' + VERSION); res = await store.match(url); } catch {}
  if (res) { packed = await res.blob(); got += packed.size; }
  else {
    res = await fetch(url);
    if (!res.ok) throw new Error(name + ' ' + res.status);
    const parts = [], reader = res.body.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; }
    packed = new Blob(parts);
    try { await store?.put(url, new Response(packed)); } catch {}
  }
  const raw = await new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).blob();
  return URL.createObjectURL(new Blob([raw], { type: name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' }));
}
function loadTracker() {
  return tracker ??= (async () => {
    got = 0;
    const script = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'vendor/hands.js?v=' + VERSION; s.onload = ok; s.onerror = () => no(new Error('hands.js did not load'));
      document.head.append(s);
    });
    const names = Object.keys(FILES);
    const [urls] = await Promise.all([Promise.all(names.map(fetchFile)), script]);
    await Promise.race([tapped, new Promise(ok => setTimeout(ok, 5000))]);
    await cameraSettled;                          // starting up freezes the page briefly, so never do it while the camera opens
    const local = Object.fromEntries(names.map((n, i) => [n, urls[i]]));
    const t = new Hands({ locateFile: f => local[f] || new URL('vendor/' + f + '?v=' + VERSION, document.baseURI).href });
    t.setOptions({ maxNumHands: 2, modelComplexity: 0, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
    t.onResults(r => {
      if (!tracking) return;
      const c = crop(), vw = video.videoWidth, vh = video.videoHeight;
      onHands((r.multiHandLandmarks || []).map(pts => pts.map(p => ({ x: W - (p.x * vw - c.x) * c.k, y: (p.y * vh - c.y) * c.k }))), performance.now());
    });
    await t.initialize();
    const blank = document.createElement('canvas'); blank.width = 320; blank.height = 240;
    blank.getContext('2d').fillRect(0, 0, 320, 240);
    await t.send({ image: blank });               // the slow first pass happens before the player needs it
    return t;
  })().catch(e => { tracker = null; throw e; });
}
async function track(t, id) {
  let shown = -1;
  while (mode === 'cam' && id === run) {
    if (video.currentTime !== shown && video.readyState >= 2) {
      shown = video.currentTime;
      try { await t.send({ image: video }); }
      catch (e) { console.error(e); if (id === run) goHome('The hand tracker stopped. Reload the page and start again.'); return; }
    }
    await new Promise(requestAnimationFrame);
  }
}
function reset() { clearStrings(); curtains = []; flares = []; dust = []; melody = []; slot = 0; hands = []; ptr.clear(); }
function enter(m) { reset(); mode = m; droneAt = 0; droneStep = 0; $('start').hidden = true; $('tools').hidden = false; }
function goHome(text) {
  stopRecording();
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (video) video.srcObject = null;
  stream = null; run++; tracking = false; reset(); mode = 'idle'; fullSet();
  $('start').hidden = false; $('tools').hidden = true; $('cam').disabled = false; $('msg').textContent = text;
}
async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotAllowedError');
  const ask = v => navigator.mediaDevices.getUserMedia({ video: v, audio: false });
  return ask({ facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } })
    .catch(e => { if (e.name === 'NotAllowedError' || e.name === 'NotFoundError') throw e; return ask({ facingMode: 'user' }); });
}
function show(live) {                             // resolves on the first picture, or after 3 s at most
  stream = live;
  video ??= document.body.appendChild(Object.assign(document.createElement('video'), { id: 'feed', muted: true, playsInline: true, autoplay: true }));
  video.srcObject = live;
  video.play().catch(() => {});
  return new Promise(ok => {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(() => ok()); else video.addEventListener('playing', () => ok(), { once: true });
    setTimeout(ok, 3000);
  });
}
$('cam').onclick = async () => {
  startAudio();
  const id = ++run;
  let settle; cameraSettled = new Promise(ok => settle = ok); tap();
  $('cam').disabled = true; $('msg').textContent = 'Opening the camera…';
  loadTracker().catch(() => {});
  let known = 'prompt';
  try { known = (await navigator.permissions.query({ name: 'camera' })).state; } catch {}
  if (id !== run) { settle(); return; }
  if (known === 'prompt') $('msg').textContent = 'Tap Allow when your browser asks for the camera.';
  const slow = setTimeout(() => {
    if (id !== run || mode === 'cam') return;
    run++; settle(); $('cam').disabled = false;
    $('msg').textContent = known === 'granted' ? 'The camera is not answering. Close other tabs and apps that use it, then press Start camera again.'
      : 'Still waiting. Tap the icon left of the web address, set Camera to Allow, then press Start camera again.';
  }, known === 'granted' ? 7000 : 25000);
  try {
    const live = await openCamera();
    if (id !== run) { live.getTracks().forEach(t => t.stop()); return; }
    enter('cam');                                 // picture first, tracking joins when ready
    await show(live);
    settle();
    const t = await loadTracker();
    if (id !== run) return;
    tracking = true;
    track(t, id);
  } catch (e) {
    console.error(e);
    if (id !== run) return;
    goHome(e.name === 'NotAllowedError' ? 'The camera is blocked. Tap the icon left of the web address, set Camera to Allow, then try again. Inside the Claude app, open this page in Chrome or Safari.'
      : e.name === 'NotFoundError' ? 'No camera found on this device.'
      : e.name === 'NotReadableError' || e.name === 'AbortError' ? 'Another app or tab is using the camera. Close it and try again.'
      : 'The hand tracker did not load. Check your connection and try again.');
  } finally { clearTimeout(slow); settle(); }
};
// Give the camera back while the page is hidden, so it never blocks another tab or app.
document.addEventListener('visibilitychange', async () => {
  if (mode !== 'cam') return;
  if (document.hidden) { stream?.getTracks().forEach(t => t.stop()); stream = null; return; }
  if (stream) return;
  const id = run;
  try {
    const live = await openCamera();
    if (id !== run || document.hidden || stream) { live.getTracks().forEach(t => t.stop()); return; }
    show(live);
  } catch (e) { console.error(e); if (id === run) goHome('The camera did not come back. Press Start camera.'); }
});
$('touch').onclick = () => { run++; startAudio(); enter('touch'); fullSet(); };
function setSky(i) { sky = i; $('sky').textContent = SKIES[i].name + ' sky'; setTimeout(tuneSpace, 30); }
$('sky').onclick = () => setSky((sky + 1) % SKIES.length);
$('set').onclick = fullSet;
$('drone').onclick = () => {
  droneOn = !droneOn; $('drone').textContent = droneOn ? 'Pad on' : 'Pad off'; $('drone').setAttribute('aria-pressed', droneOn);
  if (audio) droneGain.gain.setTargetAtTime(droneOn ? 0.16 : 0, audio.currentTime, 0.2);
};
$('clear').onclick = () => { clearStrings(); melody = []; slot = 0; };
$('undo').onclick = () => { const s = strings.pop(); if (s?.voice) s.voice.g.gain.value = 0; };
$('rec').onclick = () => recorder ? stopRecording() : startRecording();
$('stop').onclick = () => goHome('Stopped. The camera is off.');
$('again').onclick = () => { $('clip').pause(); $('result').hidden = true; };
$('share').onclick = async () => { try { await navigator.share({ files: [clip], title: 'Aurora Harp' }); } catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work here. Use Save video.'); } };

function fit() {                                  // 16:9 on wide screens, the whole screen when upright
  const w = innerWidth, h = innerHeight, tall = h > w;
  const nw = tall ? 720 : 1280, nh = tall ? Math.round(720 * h / w) : 720;
  canvas.classList.toggle('tall', tall);
  if (nw === W && nh === H && night) return;
  const kx = nw / W, ky = nh / H;
  for (const s of strings) for (const e of [s.a, s.b]) { e.x *= kx; e.y *= ky; }
  canvas.width = W = nw; canvas.height = H = nh; paintNight();
  if (mode === 'idle') fullSet();
}
addEventListener('resize', fit);
setSky(0); fit(); fullSet();
requestAnimationFrame(draw);
loadTracker().catch(e => console.error(e));       // Start camera tries again if this fails
