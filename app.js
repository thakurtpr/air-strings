'use strict';
const $ = id => document.getElementById(id);
const canvas = $('c'), ctx = canvas.getContext('2d');
let W = 1280, H = 720;                 // reshaped to fill an upright phone, see fit()
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;

/* ---------- Tuning: change these to taste ---------- */
const PINCH_IN = 0.27, PINCH_OUT = 0.40; // thumb-index gap / palm size
const GRAB_RADIUS = 60;                  // px from a string's end to pick it up
const MIN_FLICK = 260;                   // px/s, slower crossings are silent
const MIN_LENGTH = 60;                   // px, shorter strings vanish when let go
const MAX_STRINGS = 8;
const COLORS = ['#b18bff', '#ffe95e', '#ff86ea', '#cf9bff', '#7fd9ff', '#ffb45e', '#8dffb0', '#ff8f8f'];

/* ---------- Notes: 24 from C, D, E flat, G, A flat (C2 to G6) ---------- */
const STEPS = [0, 2, 3, 7, 8], NAMES = ['C', 'D', 'E♭', 'G', 'A♭'];
const noteFor = len => Math.max(0, Math.min(23, Math.round(22 - Math.log(Math.max(len, 1) / 165) / 0.096)));
const noteName = i => NAMES[i % 5] + (2 + Math.floor(i / 5));
const noteFreq = i => 440 * 2 ** ((36 + 12 * Math.floor(i / 5) + STEPS[i % 5] - 69) / 12);

/* ---------- Sound: Karplus-Strong, no samples ---------- */
let audio = null, bus = null;
const cache = new Map();

function karplus(sr, freq, bright, pick) {
  const seconds = Math.max(1.6, Math.min(5, 5 - Math.log2(freq / 65) * 0.8));
  const out = new Float32Array(Math.floor(sr * seconds));
  const s = 0.5 - 0.42 * bright;                       // loop low-pass: brighter = less damping
  const period = sr / freq;
  const n = Math.floor(period - s - 0.1);
  const frac = period - s - n;
  const ap = (1 - frac) / (1 + frac);                  // all-pass keeps it in tune
  const loss = 10 ** (-3 / (freq * seconds));
  // The pluck: a burst of noise, softened for slow fingers, notched by where it was hit.
  const line = new Float32Array(n);
  let low = 0, mean = 0;
  const k = 0.12 + 0.88 * bright;
  for (let i = 0; i < n; i++) { low += k * (Math.random() * 2 - 1 - low); line[i] = low; mean += low / n; }
  const gap = Math.max(1, Math.round(n * Math.min(pick, 1 - pick)));
  const burst = line.map((v, i) => (v - mean) - 0.8 * (line[(i - gap + n) % n] - mean));
  line.set(burst);
  let x1 = 0, ax = 0, ay = 0, peak = 1e-6;
  for (let i = 0, p = 0; i < out.length; i++) {
    const x = line[p];
    out[i] = x;
    const f = loss * ((1 - s) * x + s * x1); x1 = x;
    ay = ap * f + ax - ap * ay; ax = f;
    line[p] = ay;
    if (++p === n) p = 0;
    const a = Math.abs(x); if (a > peak) peak = a;
  }
  const fade = Math.floor(sr * 0.08);
  for (let i = 0; i < out.length; i++) {
    out[i] /= peak;
    if (i < 40) out[i] *= i / 40;
    if (i > out.length - fade) out[i] *= (out.length - i) / fade;
  }
  return out;
}

function startAudio() {
  if (audio) { audio.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audio = new AC({ latencyHint: 'interactive' });
  bus = audio.createGain(); bus.gain.value = 0.55;
  const comp = audio.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 4;
  const room = audio.createConvolver(), wet = audio.createGain();
  const len = Math.floor(audio.sampleRate * 2.2), ir = audio.createBuffer(2, len, audio.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c); let lp = 0;
    for (let i = 0; i < len; i++) { lp += 0.35 * (Math.random() * 2 - 1 - lp); d[i] = lp * (1 - i / len) ** 3; }
  }
  room.buffer = ir; wet.gain.value = 0.3;
  bus.connect(comp); bus.connect(room); room.connect(wet); wet.connect(comp); comp.connect(audio.destination);
  audio.resume();
}

function sound(str, note, speed, pick) {
  if (!audio || audio.state !== 'running') return;
  const force = Math.min(1, speed / 3500);
  const b = Math.round(force * 4), q = Math.max(1, Math.round(Math.min(pick, 1 - pick) * 8));
  const key = note + ':' + b + ':' + q;
  let buf = cache.get(key);
  if (!buf) {
    const data = karplus(audio.sampleRate, noteFreq(note), 0.2 + 0.2 * b, q / 8);
    buf = audio.createBuffer(1, data.length, audio.sampleRate);
    buf.copyToChannel(data, 0);
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    cache.set(key, buf);
  }
  const t = audio.currentTime;
  if (str.voice) { str.voice.gain.cancelScheduledValues(t); str.voice.gain.setTargetAtTime(0, t, 0.015); }
  const src = audio.createBufferSource(), g = audio.createGain();
  src.buffer = buf; g.gain.value = 0.22 + 0.78 * force;
  src.connect(g);
  if (audio.createStereoPanner) {
    const p = audio.createStereoPanner();
    p.pan.value = Math.max(-0.7, Math.min(0.7, ((str.a.x + str.b.x) / W - 1) * 0.8));
    g.connect(p); p.connect(bus);
  } else g.connect(bus);
  src.start(); str.voice = g;
}

/* ---------- Log panel ---------- */
const log = [];
function say(left, right, color) {
  const l = log[log.length - 1];
  if (l && l.left === left && l.right === right) return;
  log.push({ left, right, color }); if (log.length > 10) log.shift(); }

/* ---------- Strings ---------- */
let strings = [], made = 0, sparks = [];
const lengthOf = s => Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y);
const noteOf = s => noteFor(lengthOf(s) * (W < H ? 1.6 : 1));   // a narrow screen still reaches the low notes

function pull(ax, ay, holdA, bx, by, holdB) {
  if (strings.length >= MAX_STRINGS) strings.shift();
  const s = { a: { x: ax, y: ay, hold: holdA }, b: { x: bx, y: by, hold: holdB }, pulling: true,
    color: COLORS[made++ % COLORS.length], amp: 0, hit: 0.5, at: -1e9, last: -1e9, voice: null };
  strings.push(s);
  return s;
}
const endHeldBy = id => { for (const s of strings) for (const e of [s.a, s.b]) if (e.hold === id) return e; return null; };

function letGo(id) {
  for (const s of [...strings]) for (const e of [s.a, s.b]) {
    if (e.hold !== id) continue;
    e.hold = null; s.pulling = false;
    const len = Math.round(lengthOf(s));
    if (len < MIN_LENGTH) {
      strings = strings.filter(o => o !== s);
      say('let go, ' + len + ' px', 'too short, gone', '#ff7a6b');
    } else say('let go, ' + len + ' px', 'string ' + (strings.indexOf(s) + 1) + ' is ' + noteName(noteOf(s)), '#ffffff');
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
  const note = noteOf(s), force = Math.min(1, speed / 3500);
  s.last = s.at = now; s.hit = u; s.amp = 7 + 20 * force;
  if (!quiet) { sound(s, note, speed, u); say('flick ' + Math.round(speed) + ' px/s', 'play ' + noteName(note), s.color); }
  const count = reduced ? 0 : Math.round(20 + 45 * force);
  for (let i = 0; i < count; i++) {
    const v = i % 3 ? u + (Math.random() - 0.5) * 0.25 : Math.random();
    const ang = Math.random() * 6.283, vel = Math.random() * (90 + 260 * force);
    sparks.push({ x: s.a.x + (s.b.x - s.a.x) * v, y: s.a.y + (s.b.y - s.a.y) * v,
      vx: Math.cos(ang) * vel, vy: Math.sin(ang) * vel - 60, life: 0.5 + Math.random() * 0.8, age: 0, r: 0.8 + Math.random() * 1.6 });
  }
  if (sparks.length > 500) sparks.splice(0, sparks.length - 500);
}

/* ---------- Hands ---------- */
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
let hands = [], nextId = 1;
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

function onHands(found, now) {   // found: arrays of 21 points in canvas pixels
  const free = new Set(found.keys());
  const pairs = [];
  hands.forEach(h => found.forEach((pts, i) => pairs.push([dist(h.raw[9], pts[9]), h, i])));
  pairs.sort((a, b) => a[0] - b[0]);
  const matched = new Set();
  for (const [d, h, i] of pairs) {
    if (matched.has(h) || !free.has(i) || d > 420) continue;
    matched.add(h); free.delete(i);
    updateHand(h, found[i], now);
  }
  for (const i of free) {
    const h = { id: 'h' + nextId++, raw: found[i], pts: found[i].map(p => ({ ...p })), seen: now, pinch: false, gap: 1, told: now };
    hands.push(h); matched.add(h);
    say('new hand, 21 points', 'follow it', '#8dff3c');
    readPinch(h, now);
  }
  hands = hands.filter(h => {
    if (matched.has(h) || now - h.seen < 220) return true;   // forgive a few blurred frames
    letGo(h.id); say('hand left the picture', 'let it go', '#ff7a6b');
    return false;
  });
  // Both hands pinching and empty: a new string.
  const ready = hands.filter(h => h.pinch && !endHeldBy(h.id));
  if (ready.length === 2) {
    const [p, q] = ready.map(h => h.tip);
    pull(p.x, p.y, ready[0].id, q.x, q.y, ready[1].id);
    say('both hands pinch', 'pull a string', '#ffffff');
  }
}
function updateHand(h, pts, now) {
  const dt = Math.max(0.008, (now - h.seen) / 1000), prev = h.raw;
  h.raw = pts; h.seen = now;
  h.pts.forEach((p, i) => {            // steady when still, instant when fast
    const k = Math.min(1, 0.35 + dist(p, pts[i]) / 40);
    p.x += (pts[i].x - p.x) * k; p.y += (pts[i].y - p.y) * k;
  });
  readPinch(h, now);
  if (!endHeldBy(h.id)) for (const i of [8, 12, 16, 20]) flick(prev[i], pts[i], dt, now);
}
function readPinch(h, now) {
  const p = h.pts;
  h.gap = dist(p[4], p[8]) / Math.max(1, dist(p[0], p[9]));
  h.tip = { x: (p[4].x + p[8].x) / 2, y: (p[4].y + p[8].y) / 2 };
  if (!h.pinch && h.gap < PINCH_IN) {
    h.pinch = true;
    say('fingers touch, gap ' + h.gap.toFixed(2), 'pinch', '#7fe9ff');
    grab(h.id, h.tip.x, h.tip.y);
  } else if (h.pinch && h.gap > PINCH_OUT) { h.pinch = false; letGo(h.id); }
  const e = endHeldBy(h.id);
  if (e) { e.x = h.tip.x; e.y = h.tip.y; }
  if (now - h.told > 900) {
    h.told = now;
    say('index tip ' + (p[8].x / W).toFixed(3) + ', ' + (p[8].y / H).toFixed(3), 'gap ' + h.gap.toFixed(2), '#a9a9a9');
  }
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
  if (e.pointerType === 'mouse') { pull(p.x, p.y, null, p.x, p.y, id); say('mouse down', 'pull a string', '#ffffff'); return; }
  const other = [...ptr.keys()].find(k => k !== e.pointerId && !endHeldBy('p' + k));
  if (other !== undefined) {
    const q = ptr.get(other);
    pull(q.x, q.y, 'p' + other, p.x, p.y, id); say('two fingers down', 'pull a string', '#ffffff');
  }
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
let video = null, fps = 0, ms = 0;
function crop() {                 // part of the camera frame that fills 16:9
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(W / vw, H / vh);
  return { k, x: (vw - W / k) / 2, y: (vh - H / k) / 2 };
}
function label(text, x, y) {
  ctx.font = '700 24px "Helvetica Neue",Helvetica,Arial,sans-serif'; ctx.textAlign = 'center';
  ctx.lineWidth = 4; ctx.strokeStyle = '#0006'; ctx.strokeText(text, x, y);
  ctx.fillStyle = '#fff'; ctx.fillText(text, x, y);
}
function wave(s, amp, phase) {
  const { a, b } = s, len = lengthOf(s) || 1, nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const u = i / 40; let d = 0;
    if (amp > 0.2) for (let m = 1; m <= 4; m++) d += Math.sin(m * Math.PI * s.hit) * Math.sin(m * Math.PI * u) * Math.cos(phase * m) / m;
    d *= amp;
    const x = a.x + (b.x - a.x) * u + nx * d, y = a.y + (b.y - a.y) * u + ny * d;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
}
function drawString(s, now) {
  const { a, b } = s, len = lengthOf(s) || 1, nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
  const age = (now - s.at) / 1000, amp = s.amp * Math.exp(-age * 2.1), phase = age * 46;
  ctx.save(); ctx.lineCap = 'round';
  if (s.pulling) {
    ctx.strokeStyle = '#ffffff40'; ctx.lineWidth = 16; wave(s, 0, 0);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 6; wave(s, 0, 0);
    ctx.lineWidth = 3;
    for (const e of [a, b]) { ctx.beginPath(); ctx.moveTo(e.x - nx * 15, e.y - ny * 15); ctx.lineTo(e.x + nx * 15, e.y + ny * 15); ctx.stroke(); }
  } else {
    if (amp > 0.6) {              // thin overtones around the moving string
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1; ctx.globalAlpha = Math.min(0.6, amp / 14);
      for (const o of [1.3, 2.6, 4.1]) wave(s, amp * 1.5, phase + o);
    }
    ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = s.color;
    for (const [w, o] of [[30, 0.10], [19, 0.18], [11, 0.5]]) { ctx.lineWidth = w; ctx.globalAlpha = o; wave(s, amp, phase); }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 0.95;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; wave(s, amp, phase);
    ctx.globalAlpha = 1; ctx.lineWidth = 2;
    const reach = 9 + Math.min(12, amp * 1.4);
    for (const e of [a, b]) for (let i = 0; i < 8; i++) {
      const t = i * Math.PI / 4 + 0.3, r0 = i % 2 ? 5 : 2, r1 = i % 2 ? reach * 0.8 : reach;
      ctx.beginPath(); ctx.moveTo(e.x + Math.cos(t) * r0, e.y + Math.sin(t) * r0); ctx.lineTo(e.x + Math.cos(t) * r1, e.y + Math.sin(t) * r1); ctx.stroke();
    }
  }
  ctx.restore();
  if (s.pulling || a.hold || b.hold || age < 0.9) label(noteName(noteOf(s)), (a.x + b.x) / 2, (a.y + b.y) / 2 - 20);
}
function drawHand(h) {
  ctx.strokeStyle = '#ff2b1c'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.beginPath();
  for (const [i, j] of BONES) { ctx.moveTo(h.pts[i].x, h.pts[i].y); ctx.lineTo(h.pts[j].x, h.pts[j].y); }
  ctx.stroke();
  ctx.fillStyle = '#8dff3c';
  for (const p of h.pts) { ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, 7); ctx.fill(); }
}
function drawPanel() {
  const w = 396, h = 246, x = W - w - 4, y = H - h - 6;
  ctx.fillStyle = '#000000e0'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#ffffff70'; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
  ctx.beginPath(); ctx.moveTo(x, y + 26); ctx.lineTo(x + w, y + 26); ctx.stroke();
  ctx.font = '700 14px Menlo,Consolas,"DejaVu Sans Mono",monospace';
  ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.fillText('live tracking', x + 9, y + 18);
  ctx.textAlign = 'right'; ctx.fillStyle = '#6dff8b';
  ctx.fillText(mode !== 'cam' ? 'no camera' : tracking ? Math.round(fps) + ' fps  ' + Math.round(ms) + ' ms' : 'loading ' + percent() + '%', x + w - 9, y + 18);
  ctx.textAlign = 'left'; ctx.font = '13px Menlo,Consolas,"DejaVu Sans Mono",monospace'; ctx.fillStyle = '#ffe95e';
  [['hands ' + hands.length, 9], ['points ' + hands.length * 21, 84], ['face –', 186], ['strings ' + strings.length, 262]].forEach(([t, dx]) => ctx.fillText(t, x + dx, y + 45));
  log.forEach((l, i) => {
    const row = y + 65 + i * 19;
    ctx.globalAlpha = 0.4 + 0.6 * (i + 1) / log.length;
    ctx.fillStyle = l.color; ctx.fillText('> ' + l.left, x + 9, row);
    ctx.fillStyle = '#fff'; ctx.fillText('→ ' + l.right, x + 238, row);
  });
  ctx.globalAlpha = 1;
}
let lastDraw = performance.now(), nextIdle = 0;
function draw(now) {
  const dt = Math.min(0.05, (now - lastDraw) / 1000); lastDraw = now;
  if (mode === 'cam' && video?.videoWidth) {
    const c = crop();
    ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1);
    ctx.drawImage(video, c.x, c.y, W / c.k, H / c.k, 0, 0, W, H);
    ctx.restore();
  } else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
  if (mode === 'idle' && strings.length && now > nextIdle) {
    nextIdle = now + 900;
    if (!reduced) play(strings[Math.floor(Math.random() * strings.length)], 0.2 + Math.random() * 0.6, 1800, now, true);
  }
  if (mode === 'cam') hands.forEach(drawHand);
  strings.forEach(s => drawString(s, now));
  ctx.fillStyle = '#fff';
  sparks = sparks.filter(p => {
    p.age += dt; if (p.age > p.life) return false;
    p.vy += 520 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt;
    ctx.globalAlpha = 1 - p.age / p.life; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
    return true;
  });
  ctx.globalAlpha = 1;
  if (mode === 'touch' && !strings.length) label(matchMedia('(pointer:coarse)').matches ? 'Put two fingers down and spread them' : 'Drag to pull a string, then sweep across it', W / 2, H / 2 - 40);
  if (mode === 'cam' && !tracking) label('Hand tracking ' + (percent() < 100 ? percent() + '%' : 'starting…'), W / 2, H * 0.14);
  if (mode !== 'idle') drawPanel();
  requestAnimationFrame(draw);
}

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
let tracker = null, stream = null, lastFrame = 0, tracking = false, run = 0, got = 0;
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
      const t0 = performance.now();
      try { await t.send({ image: video }); }
      catch (e) { console.error(e); if (id === run) goHome('The hand tracker stopped. Reload the page and start again.'); return; }
      const t1 = performance.now();
      ms += (t1 - t0 - ms) * 0.1;
      if (lastFrame) fps += (1000 / Math.max(1, t1 - lastFrame) - fps) * 0.1;
      lastFrame = t1;
    }
    await new Promise(requestAnimationFrame);
  }
}
function reset() { for (const s of strings) if (s.voice) s.voice.gain.value = 0; strings = []; sparks = []; hands = []; made = 0; log.length = 0; ptr.clear(); }
function enter(m) { reset(); mode = m; $('start').hidden = true; $('tools').hidden = false; }
function goHome(text) {
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (video) video.srcObject = null;
  stream = null; run++; tracking = false; reset(); mode = 'idle'; demo();
  $('start').hidden = false; $('tools').hidden = true; $('cam').disabled = false; $('msg').textContent = text;
}
function demo() {
  for (const [ax, ay, bx, by] of [[330, 165, 910, 60], [345, 300, 960, 170], [520, 330, 745, 500], [480, 505, 820, 315]]) pull(ax * W / 1280, H * 0.12 + ay * W / 1280 * (W < H ? 1.5 : 0.85), null, bx * W / 1280, H * 0.12 + by * W / 1280 * (W < H ? 1.5 : 0.85), null).pulling = false;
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
    fps = ms = lastFrame = 0; tracking = true;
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
$('touch').onclick = () => { run++; startAudio(); enter('touch'); };
$('clear').onclick = () => { for (const s of strings) if (s.voice) s.voice.gain.value = 0; strings = []; };
$('undo').onclick = () => { strings.pop(); };
$('stop').onclick = () => goHome('Stopped. The camera is off.');
function fit() {                                  // 16:9 on wide screens, the whole screen when upright
  const w = innerWidth, h = innerHeight, tall = h > w;
  const nw = tall ? 720 : 1280, nh = tall ? Math.round(720 * h / w) : 720;
  canvas.classList.toggle('tall', tall);
  if (nw === W && nh === H) return;
  const kx = nw / W, ky = nh / H;
  for (const s of strings) for (const e of [s.a, s.b]) { e.x *= kx; e.y *= ky; }
  canvas.width = W = nw; canvas.height = H = nh;
}
addEventListener('resize', fit);
fit(); demo();
requestAnimationFrame(draw);
loadTracker().catch(e => console.error(e));       // Start camera tries again if this fails
