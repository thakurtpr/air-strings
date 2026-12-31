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
const LOW_SA = 138.59;                   // Hz, the lowest Sa (C sharp 3)
const DISPLAY = '"Rozha One","Noto Serif Devanagari","Kohinoor Devanagari",Georgia,serif';

/* ---------- Ragas, each at its traditional time of day ---------- */
const RAGAS = [
  { name: 'Bhairav',  hindi: 'भैरव',   when: 'morning',     steps: [0, 1, 4, 5, 7, 8, 11], from: 4 },
  { name: 'Sarang',   hindi: 'सारंग',  when: 'midday',      steps: [0, 2, 5, 7, 10],       from: 11 },
  { name: 'Yaman',    hindi: 'यमन',    when: 'evening',     steps: [0, 2, 4, 6, 7, 9, 11], from: 17 },
  { name: 'Bhupali',  hindi: 'भूपाली', when: 'early night', steps: [0, 2, 4, 7, 9],        from: 20 },
  { name: 'Malkauns', hindi: 'मालकौंस', when: 'late night',  steps: [0, 3, 5, 8, 10],       from: 23 },
];
const SWARA = ['सा', 'रे', 'रे', 'ग', 'ग', 'म', 'म', 'प', 'ध', 'ध', 'नि', 'नि'];
const KOMAL = new Set([1, 3, 8, 10]);    // flat notes carry a line below, sharp Ma a stroke above
const COLORS = ['#ffc23d', '#ff7a2f', '#ff7a2f', '#ff3f6e', '#ff3f6e', '#2fd6c3', '#2fd6c3', '#ffe27a', '#ff8fd0', '#ff8fd0', '#8fb4ff', '#8fb4ff'];
let raga = 4;
{ const h = new Date().getHours(); RAGAS.forEach((r, i) => { if (h >= r.from) raga = i; }); if (h < 4) raga = 4; }

// Length sets pitch over three octaves (0 to 36 semitones), snapped to the raga.
const reach = () => W < H ? 1.6 : 1;     // a narrow screen still reaches the low notes
const lengthFor = semi => 150 * 7.3 ** ((36 - semi) / 36) / reach();
function noteFor(len) {
  const want = Math.max(0, Math.min(36, 36 - 36 * Math.log(Math.max(len, 1) * reach() / 150) / Math.log(7.3)));
  let best = 0, d = 99;
  for (let o = 0; o <= 36; o += 12) for (const s of RAGAS[raga].steps) if (o + s <= 36 && Math.abs(o + s - want) < d) { d = Math.abs(o + s - want); best = o + s; }
  return best;
}
const freqOf = semi => LOW_SA * 2 ** (semi / 12);

/* ---------- Sound: every tone is computed, no samples ---------- */
let audio = null, bus = null, taraf = null, droneGain = null, recordTap = null, droneOn = true, droneTimer = 0, droneAt = 0, droneStep = 0;
const cache = new Map();
const RATE = 24000;

// A sitar-like tone. The curved bridge makes a band of overtones that sweeps downward as the note rings.
function tone(freq, seconds, buzz) {
  const n = Math.floor(RATE * seconds), out = new Float32Array(n);
  const top = Math.min(34, Math.floor(RATE * 0.45 / freq)), B = 48;
  for (let k = 1; k <= top; k++) {
    const f = freq * k * Math.sqrt(1 + 0.000004 * k * k), w = TAU * f / RATE;
    const pluck = Math.abs(Math.sin(Math.PI * k * 0.13)) / k ** 0.9, decay = 0.75 + 0.16 * k + freq / 900;
    const c = 2 * Math.cos(w);
    let s1 = Math.sin(-w + k), s2 = Math.sin(-2 * w + k), prev = 0;
    for (let i = 0; i < n; i += B) {
      const t = i / RATE, centre = 4 + 17 * Math.exp(-t * 1.5);
      const band = Math.exp(-(((k - centre) / 3.4) ** 2)) * buzz * Math.exp(-t * (0.9 + freq / 1200)) * (1 - Math.exp(-t * 40));
      const next = pluck * Math.exp(-t * decay) + band * 0.42, step = (next - prev) / B, end = Math.min(n, i + B);
      let a = i ? prev : next;
      for (let j = i; j < end; j++) { const s = c * s1 - s2; s2 = s1; s1 = s; out[j] += s * a; if (i) a += step; }
      prev = next;
    }
  }
  let low = 0, peak = 1e-6;
  for (let i = 0; i < 260; i++) { low += 0.5 * (Math.random() * 2 - 1 - low); out[i] += low * 1.6 * (1 - i / 260) ** 2; }   // the wire pick
  for (let i = 0; i < n; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
  const fade = RATE * 0.15;
  for (let i = 0; i < n; i++) out[i] *= (i < 24 ? i / 24 : 1) * (i > n - fade ? (n - i) / fade : 1) / peak;
  return out;
}
function bufferFor(semi, long) {
  const key = semi + (long ? 'd' : '');
  let buf = cache.get(key);
  if (!buf && audio) {
    const f = freqOf(semi), data = tone(f, long ? 5.5 : Math.max(2.2, 4.4 - semi / 18), long ? 1.5 : 1);
    buf = audio.createBuffer(1, data.length, RATE); buf.copyToChannel(data, 0); cache.set(key, buf);
  }
  return buf;
}
// Sympathetic strings: the raga's own notes ring softly behind whatever is played.
function tuneTaraf() {
  if (!audio) return;
  const len = Math.floor(audio.sampleRate * 2), ir = audio.createBuffer(2, len, audio.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch); let lp = 0;
    for (let i = 0; i < len; i++) { lp += 0.4 * (Math.random() * 2 - 1 - lp); d[i] = lp * 0.9 * (1 - i / len) ** 4; }
    for (const o of [12, 24]) for (const s of RAGAS[raga].steps) {
      const w = TAU * freqOf(o + s) * (1 + (ch ? 1 : -1) * 0.0006) / audio.sampleRate, c = 2 * Math.cos(w), k = Math.exp(-2.6 / audio.sampleRate);
      let s1 = 0, s2 = -Math.sin(w), e = 0.07;
      for (let i = 0; i < len; i++) { const v = c * s1 - s2; s2 = s1; s1 = v; d[i] += v * e; e *= k; }
    }
    for (let i = len - 2000; i < len; i++) d[i] *= (len - i) / 2000;
  }
  taraf.buffer = ir;
}
function startAudio() {
  if (audio) { audio.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audio = new AC({ latencyHint: 'interactive' });
  bus = audio.createGain(); bus.gain.value = 0.6;
  droneGain = audio.createGain(); droneGain.gain.value = droneOn ? 0.2 : 0;
  const comp = audio.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  const wet = audio.createGain(); wet.gain.value = 0.42;
  bus.connect(comp); droneGain.connect(comp); comp.connect(audio.destination);
  if (audio.createMediaStreamDestination) { recordTap = audio.createMediaStreamDestination(); comp.connect(recordTap); }
  audio.resume();
  setTimeout(() => {                              // after the tap has been answered
    taraf = audio.createConvolver(); tuneTaraf(); bus.connect(taraf); taraf.connect(wet); wet.connect(comp);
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
// Meend: stretch a ringing string and the note glides.
function bend(s) {
  const v = s.voice; if (!v) return;
  const semi = noteOf(s); if (semi === v.now) return;
  v.now = semi; v.src.playbackRate.setTargetAtTime(2 ** ((semi - v.semi) / 12), audio.currentTime, 0.07);
}
// Tanpura: Pa (or Ma), Sa, Sa, low Sa, round and round.
function droneTick() {
  if (!audio || audio.state !== 'running' || mode === 'idle' || !droneOn) return;
  if (droneAt < audio.currentTime) droneAt = audio.currentTime + 0.1;
  while (droneAt < audio.currentTime + 0.9) {
    const first = RAGAS[raga].steps.includes(7) ? 7 : 5;
    const src = audio.createBufferSource(); src.buffer = bufferFor([first, 12, 12, 0][droneStep++ % 4], true);
    src.connect(droneGain); src.start(droneAt); droneAt += 0.95;
  }
}
setInterval(droneTick, 250);

/* ---------- Strings ---------- */
let strings = [], phrase = [], blooms = [], petals = [];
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
// One octave of the raga, ready to play: low and long at the bottom, high and short at the top.
function fullSet() {
  clearStrings();
  const notes = [...RAGAS[raga].steps.map(s => 12 + s), 24], tall = W < H, n = notes.length;
  const top = H * (mode === 'idle' ? (tall ? 0.09 : 0.12) : tall ? 0.36 : 0.3), room = H * (mode === 'idle' ? (tall ? 0.34 : 0.5) : tall ? 0.36 : 0.5);
  const cx = mode === 'idle' && !tall ? W * 0.68 : W / 2;
  notes.forEach((m, i) => {
    const L = lengthFor(m), y = top + room * (n - 1 - i) / (n - 1), tilt = L * 0.045 * (i % 2 ? 1 : -1), dx = Math.sqrt(L * L - tilt * tilt) / 2;
    pull(cx - dx, y + tilt / 2, null, cx + dx, y - tilt / 2, null).pulling = false;
  });
  if (mode !== 'idle') notes.forEach((m, i) => setTimeout(() => bufferFor(m), 60 * i));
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
  const semi = noteOf(s), force = Math.min(1, speed / 3500), color = COLORS[semi % 12];
  s.last = s.at = now; s.hit = u; s.amp = 7 + 20 * force;
  if (!quiet) { sound(s, semi, speed); phrase.push({ semi, at: now }); if (phrase.length > 8) phrase.shift(); }
  const x = s.a.x + (s.b.x - s.a.x) * u, y = s.a.y + (s.b.y - s.a.y) * u;
  blooms.push({ x, y, at: now, size: 62 + 76 * force, color, folds: [8, 10, 12, 6, 16][semi % 5], turn: Math.random() * TAU });
  if (blooms.length > 9) blooms.shift();
  const count = reduced ? 0 : Math.round(4 + 9 * force);
  for (let i = 0; i < count; i++) {
    const v = Math.random();
    petals.push({ x: s.a.x + (s.b.x - s.a.x) * v, y: s.a.y + (s.b.y - s.a.y) * v, vx: (Math.random() - 0.5) * 260 * force, vy: -40 - Math.random() * 200 * force,
      a: Math.random() * TAU, va: (Math.random() - 0.5) * 7, r: 9 + Math.random() * 9, k: Math.floor(Math.random() * 4), sway: Math.random() * TAU });
  }
  if (petals.length > 170) petals.splice(0, petals.length - 170);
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
const PETAL = ['#ff8a14', '#ffb01f', '#ff6a1a', '#ffd257'].map(c => {   // four marigold petals, drawn once
  const s = document.createElement('canvas'); s.width = s.height = 48; const g = s.getContext('2d');
  g.translate(24, 24); g.fillStyle = c; g.beginPath(); g.moveTo(0, 20); g.bezierCurveTo(-20, 8, -16, -18, -5, -19); g.lineTo(0, -14); g.lineTo(5, -19); g.bezierCurveTo(16, -18, 20, 8, 0, 20); g.fill();
  g.strokeStyle = '#a83a0070'; g.lineWidth = 1.5; for (const x of [-5, 0, 5]) { g.beginPath(); g.moveTo(0, 17); g.quadraticCurveTo(x, 4, x * 1.5, -11); g.stroke(); }
  return s;
});
const carpet = document.createElement('canvas'), cg = carpet.getContext('2d');   // petals that have landed
function flower(x, y, r, color, turn) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(turn);
  for (const [n, len, c] of [[10, r, color], [8, r * 0.66, '#ffe9b0']]) {
    ctx.fillStyle = c; ctx.beginPath();
    for (let i = 0; i < n; i++) { const a = i * TAU / n; ctx.moveTo(0, 0); ctx.quadraticCurveTo(Math.cos(a - 0.38) * len * 0.8, Math.sin(a - 0.38) * len * 0.8, Math.cos(a) * len, Math.sin(a) * len); ctx.quadraticCurveTo(Math.cos(a + 0.38) * len * 0.8, Math.sin(a + 0.38) * len * 0.8, 0, 0); }
    ctx.fill();
  }
  ctx.fillStyle = '#c2410c'; ctx.beginPath(); ctx.arc(0, 0, r * 0.22, 0, TAU); ctx.fill(); ctx.restore();
}
function swara(semi, x, y, size, color) {
  const n = semi % 12, o = Math.floor(semi / 12), text = SWARA[n];
  ctx.font = size + 'px ' + DISPLAY; ctx.textAlign = 'center';
  ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.16; ctx.strokeStyle = '#1a0508b0'; ctx.strokeText(text, x, y);
  ctx.fillStyle = color; ctx.fillText(text, x, y);
  const w = ctx.measureText(text).width, bar = Math.max(2, size * 0.07);
  if (KOMAL.has(n)) ctx.fillRect(x - w * 0.45, y + size * 0.3, w * 0.9, bar);
  if (n === 6) ctx.fillRect(x - bar / 2, y - size * 1.12, bar, size * 0.24);
  for (let i = 0; i < (o === 0 ? 1 : o - 1); i++) { ctx.beginPath(); ctx.arc(x + (n === 6 ? size * 0.25 : 0) + i * size * 0.25, o === 0 ? y + size * 0.52 : y - size * 1.02, size * 0.075, 0, TAU); ctx.fill(); }
}
function rangoli(b, now) {
  const t = (now - b.at) / 1300; if (t >= 1) return false;
  const open = 1 - (1 - Math.min(1, t * 2.2)) ** 3, r = b.size * (0.35 + 0.65 * open), n = b.folds;
  ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.turn + t * 0.7); ctx.globalAlpha = Math.min(1, (1 - t) * 1.7);
  ctx.lineWidth = 2.5; ctx.strokeStyle = b.color; ctx.beginPath();
  for (let i = 0; i < n; i++) {                   // outer petals
    const a = i * TAU / n, h = Math.PI / n;
    ctx.moveTo(Math.cos(a - h) * r * 0.55, Math.sin(a - h) * r * 0.55);
    ctx.quadraticCurveTo(Math.cos(a - h * 0.9) * r * 0.95, Math.sin(a - h * 0.9) * r * 0.95, Math.cos(a) * r, Math.sin(a) * r);
    ctx.quadraticCurveTo(Math.cos(a + h * 0.9) * r * 0.95, Math.sin(a + h * 0.9) * r * 0.95, Math.cos(a + h) * r * 0.55, Math.sin(a + h) * r * 0.55);
  }
  ctx.stroke();
  ctx.strokeStyle = '#fff3d6'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 0, r * 0.5, 0, TAU);
  for (let i = 0; i < n / 2; i++) { const a = i * TAU / n; ctx.moveTo(Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45); ctx.lineTo(-Math.cos(a) * r * 0.45, -Math.sin(a) * r * 0.45); }
  ctx.stroke();
  ctx.fillStyle = '#fff3d6'; ctx.beginPath();
  for (let i = 0; i < n; i++) { const a = (i + 0.5) * TAU / n, q = r * 0.78; ctx.moveTo(Math.cos(a) * q + 3, Math.sin(a) * q); ctx.arc(Math.cos(a) * q, Math.sin(a) * q, 3, 0, TAU); }
  ctx.fill(); ctx.fillStyle = b.color; ctx.beginPath();
  for (let i = 0; i < n; i++) { const a = i * TAU / n, q = r * (1.02 + 0.22 * t); ctx.moveTo(Math.cos(a) * q + 4, Math.sin(a) * q); ctx.arc(Math.cos(a) * q, Math.sin(a) * q, 4, 0, TAU); }
  ctx.fill(); ctx.restore();
  return true;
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
  const { a, b } = s, age = (now - s.at) / 1000, amp = s.amp * Math.exp(-age * 2.1), phase = age * 46;
  const semi = noteOf(s), color = COLORS[semi % 12], held = s.pulling || a.hold || b.hold;
  if (a.hold || b.hold) bend(s);
  ctx.save(); ctx.lineCap = 'round';
  ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = color;
  for (const [w, o] of [[26, 0.09], [15, 0.16]]) { ctx.lineWidth = w; ctx.globalAlpha = o * (1 + Math.min(1.4, amp / 8)); wave(s, amp, phase); }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.strokeStyle = '#7a3c06'; ctx.lineWidth = 7; wave(s, amp, phase);      // brass wire: dark edge, colour, bright winding
  ctx.strokeStyle = color; ctx.lineWidth = 5; wave(s, amp, phase);
  ctx.strokeStyle = '#fff6dd'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); wave(s, amp, phase); ctx.setLineDash([]);
  ctx.restore();
  const r = 15 + Math.min(8, amp);
  flower(a.x, a.y, r, color, age < 3 ? age : 0); flower(b.x, b.y, r, color, age < 3 ? -age : 0);
  const big = held || age < 0.9;
  if (big) swara(semi, (a.x + b.x) / 2, (a.y + b.y) / 2 - 22, 44, '#fff6dd');
  else { const right = a.x > b.x ? a : b; swara(semi, Math.min(W - 24, right.x + 40), right.y + 9, 26, '#fff0cc'); }
}
// Gold mehndi that follows the hand, and a small flame on every fingertip.
function drawHand(h, now) {
  const p = h.pts, palm = dist(p[0], p[9]), grow = Math.min(1, (now - h.born) / 500);
  ctx.save(); ctx.globalAlpha = grow; ctx.strokeStyle = '#ffd98a'; ctx.fillStyle = '#ffd98a'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.5, palm * 0.014);
  for (const chain of [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]) {
    for (let j = 0; j < 3; j++) {                 // a leaf on each finger bone, with dots between
      const a = p[chain[j]], b = p[chain[j + 1]], dx = b.x - a.x, dy = b.y - a.y, w = palm * 0.055, L = Math.hypot(dx, dy) || 1, nx = -dy / L * w, ny = dx / L * w;
      const x1 = a.x + dx * 0.2, y1 = a.y + dy * 0.2, x2 = a.x + dx * 0.82, y2 = a.y + dy * 0.82, mx = a.x + dx / 2, my = a.y + dy / 2;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx + nx * 2, my + ny * 2, x2, y2); ctx.quadraticCurveTo(mx - nx * 2, my - ny * 2, x1, y1); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.beginPath(); ctx.arc(a.x, a.y, palm * 0.022, 0, TAU); ctx.fill();
    }
  }
  const cx = (p[0].x + p[5].x + p[17].x) / 3, cy = (p[0].y + p[5].y + p[17].y) / 3, R = palm * 0.3 * grow, base = Math.atan2(p[9].y - p[0].y, p[9].x - p[0].x) + now / 5000;
  ctx.translate(cx, cy); ctx.rotate(base); ctx.beginPath();
  ctx.arc(0, 0, R * 0.32, 0, TAU); ctx.moveTo(R * 0.62, 0); ctx.arc(0, 0, R * 0.62, 0, TAU);
  for (let i = 0; i < 12; i++) { const a = i * TAU / 12, k = 0.24; ctx.moveTo(Math.cos(a - k) * R * 0.62, Math.sin(a - k) * R * 0.62); ctx.quadraticCurveTo(Math.cos(a - k) * R, Math.sin(a - k) * R, Math.cos(a) * R * 1.05, Math.sin(a) * R * 1.05); ctx.quadraticCurveTo(Math.cos(a + k) * R, Math.sin(a + k) * R, Math.cos(a + k) * R * 0.62, Math.sin(a + k) * R * 0.62); }
  ctx.stroke(); ctx.beginPath();
  for (let i = 0; i < 12; i++) { const a = (i + 0.5) * TAU / 12, q = i % 2 ? R * 0.47 : R * 1.12, d = palm * 0.013; ctx.moveTo(Math.cos(a) * q + d, Math.sin(a) * q); ctx.arc(Math.cos(a) * q, Math.sin(a) * q, d, 0, TAU); }
  ctx.fill(); ctx.restore();
  ctx.save(); ctx.globalAlpha = grow; ctx.globalCompositeOperation = 'lighter';
  for (const i of [4, 8, 12, 16, 20]) {
    const f = Math.max(12, palm * 0.13) * (0.9 + 0.16 * Math.sin(now / 70 + i)), lean = Math.sin(now / 160 + i) * f * 0.18, { x, y } = p[i];
    for (const [k, c] of [[1.7, '#ff7a1a30'], [1, '#ff9a2ecc'], [0.55, '#fff0b8']]) {
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(x + lean * k, y - f * 1.9 * k); ctx.bezierCurveTo(x + f * 0.75 * k, y - f * 0.6 * k, x + f * 0.55 * k, y + f * 0.35 * k, x, y + f * 0.35 * k); ctx.bezierCurveTo(x - f * 0.55 * k, y + f * 0.35 * k, x - f * 0.75 * k, y - f * 0.6 * k, x + lean * k, y - f * 1.9 * k); ctx.fill();
    }
  }
  ctx.restore();
}
function drawPetals(dt, now) {
  petals = petals.filter(p => {
    p.vy = Math.min(150, p.vy + 260 * dt); p.vx *= 0.98; p.x += (p.vx + Math.sin(now / 420 + p.sway) * 38) * dt; p.y += p.vy * dt; p.a += p.va * dt;
    const flip = 0.35 + 0.65 * Math.abs(Math.cos(now / 300 + p.sway));
    if (p.y > H - 8 - Math.random() * 26) {       // settle at the bottom of the picture
      if (mode !== 'idle') { cg.save(); cg.translate(p.x, p.y); cg.rotate(p.a); cg.scale(1, 0.6); cg.drawImage(PETAL[p.k], -p.r, -p.r, p.r * 2, p.r * 2); cg.restore(); }
      return false;
    }
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.scale(flip, 1); ctx.drawImage(PETAL[p.k], -p.r, -p.r, p.r * 2, p.r * 2); ctx.restore();
    return true;
  });
}
function plain(text, x, y, size, color) {
  ctx.font = '600 ' + size + 'px "Mukta","Helvetica Neue",Arial,sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
  ctx.lineWidth = 5; ctx.strokeStyle = '#1a050890'; ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
}
function drawTitle(now) {
  const r = RAGAS[raga], tall = W < H, y = tall ? H * 0.2 : 78;
  ctx.font = '46px ' + DISPLAY; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = 8; ctx.strokeStyle = '#1a0508a0';
  ctx.strokeText('राग ' + r.hindi, W / 2, y); ctx.fillStyle = '#ffd36b'; ctx.fillText('राग ' + r.hindi, W / 2, y);
  plain('Raag ' + r.name + ', ' + r.when, W / 2, y + 34, 21, '#fff0cc');
  const live = phrase.filter(p => now - p.at < 7000), y2 = H - (tall ? 150 : 74);   // what you just played, written down
  live.forEach((p, i) => { ctx.globalAlpha = Math.min(1, (7000 - now + p.at) / 1500) * (i === live.length - 1 ? 1 : 0.75); swara(p.semi, W / 2 + (i - (live.length - 1) / 2) * 62, y2, i === live.length - 1 ? 46 : 36, i === live.length - 1 ? COLORS[p.semi % 12] : '#fff6dd'); });
  ctx.globalAlpha = 1;
}
let lastDraw = performance.now(), nextIdle = 0;
function draw() {
  requestAnimationFrame(draw);
  const now = performance.now();
  const dt = Math.min(0.05, Math.max(0, now - lastDraw) / 1000); lastDraw = now;
  if (mode === 'cam' && video?.videoWidth) {
    const c = crop();
    ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(video, c.x, c.y, W / c.k, H / c.k, 0, 0, W, H); ctx.restore();
    ctx.fillStyle = '#2b061c52'; ctx.fillRect(0, 0, W, H);      // dusk, so the gold stands out
  } else { ctx.fillStyle = '#2a0716'; ctx.fillRect(0, 0, W, H); }
  if (mode === 'idle' && strings.length && now > nextIdle) {
    nextIdle = now + 700;
    if (!reduced) play(strings[Math.floor(Math.random() * strings.length)], 0.2 + Math.random() * 0.6, 1500, now, true);
  }
  if (mode !== 'idle') ctx.drawImage(carpet, 0, 0);
  if (mode === 'cam') hands.forEach(h => drawHand(h, now));
  blooms = blooms.filter(b => rangoli(b, now));
  strings.forEach(s => drawString(s, now));
  drawPetals(dt, now);
  if (mode !== 'idle') drawTitle(now);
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
    clip = new File(parts, 'hawa-sitar.' + (mp4 ? 'mp4' : 'webm'), { type: type.split(';')[0] });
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
function reset() { clearStrings(); petals = []; blooms = []; phrase = []; hands = []; ptr.clear(); cg.clearRect(0, 0, carpet.width, carpet.height); }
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
function setRaga(i) {
  raga = i; phrase = [];
  $('raga').textContent = 'Raag ' + RAGAS[i].name;
  setTimeout(tuneTaraf, 30);
}
$('raga').onclick = () => { setRaga((raga + 1) % RAGAS.length); toast('Raag ' + RAGAS[raga].name + ', ' + RAGAS[raga].when + '. Your strings are retuned.'); };
$('set').onclick = fullSet;
$('drone').onclick = () => {
  droneOn = !droneOn; $('drone').textContent = droneOn ? 'Drone on' : 'Drone off'; $('drone').setAttribute('aria-pressed', droneOn);
  if (audio) droneGain.gain.setTargetAtTime(droneOn ? 0.2 : 0, audio.currentTime, 0.2);
};
$('clear').onclick = () => { clearStrings(); cg.clearRect(0, 0, W, H); };
$('undo').onclick = () => { const s = strings.pop(); if (s?.voice) s.voice.g.gain.value = 0; };
$('rec').onclick = () => recorder ? stopRecording() : startRecording();
$('stop').onclick = () => goHome('Stopped. The camera is off.');
$('again').onclick = () => { $('clip').pause(); $('result').hidden = true; };
$('share').onclick = async () => { try { await navigator.share({ files: [clip], title: 'Hawa Sitar' }); } catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work here. Use Save video.'); } };

function fit() {                                  // 16:9 on wide screens, the whole screen when upright
  const w = innerWidth, h = innerHeight, tall = h > w;
  const nw = tall ? 720 : 1280, nh = tall ? Math.round(720 * h / w) : 720;
  canvas.classList.toggle('tall', tall);
  if (nw === W && nh === H && carpet.width === W && carpet.height === H) return;
  const kx = nw / W, ky = nh / H;
  for (const s of strings) for (const e of [s.a, s.b]) { e.x *= kx; e.y *= ky; }
  canvas.width = carpet.width = W = nw; canvas.height = carpet.height = H = nh;
  if (mode === 'idle') fullSet();
}
addEventListener('resize', fit);
setRaga(raga); fit(); fullSet();
requestAnimationFrame(draw);
loadTracker().catch(e => console.error(e));       // Start camera tries again if this fails
