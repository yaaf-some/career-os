/* The foreman's hut: one painted interior, everything within reach.
   A chalk task board, a log book, a clipboard with today's shipment, and a window onto the harbour.
   The db doc board/state is read only. */

import { createAudio } from './hut-audio.js';
import { loadHandFonts, renderInk } from './hut-ink.js';
import { startHarbour } from './hut-scene.js';
import {
  BLOCKERS,
  BOATS,
  blockerWords,
  COPY,
  dayLine,
  jobWords,
  logBullets,
  STAGES,
  shorten,
  sillLine,
  WEATHER,
} from './hut-words.js';

const WL = window.WL;
const PW = 1672,
  PH = 941;
const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reducedMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
const h = (tag, cls, text, attrs) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null && text !== '') e.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const hash = (s) => {
  let x = 7;
  for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x / 4294967295;
};

/* ---------- live state: baked-in defaults, then db board/state on top (read only) ---------- */
const live = {
  ...JSON.parse(JSON.stringify(WL.defaults)),
  ci: 'green',
  boats: null,
  jobs: null,
  stage: null,
  blocked: null,
};
const DAY_FROM = /(\d{1,2} [A-Z][a-z]{2})/;
const str = (v, n) =>
  typeof v === 'string'
    ? v
        .slice(0, n)
        .replace(/\bDot(?:’s|'s)\b/g, 'The studio’s')
        .replace(/\bDot\b/g, 'the studio')
    : null;
function applyState(d) {
  if (!d || typeof d !== 'object') return;
  const s = str(d.stamp, 120);
  if (s) live.stamp = s;
  if (Array.isArray(d.log)) {
    const out = [];
    for (const r of d.log.slice(0, 60)) {
      let t, x, day;
      if (Array.isArray(r)) [t, x] = r;
      else if (r && typeof r === 'object') {
        t = r.time || r.t;
        x = r.text || r.x;
        day = r.day || r.date;
      }
      if (typeof x === 'string' && x)
        out.push([
          String(t == null ? '' : t).slice(0, 8),
          str(x, 400),
          day ? String(day).slice(0, 12) : null,
        ]);
    }
    if (out.length) live.log = out;
  }
  if (Array.isArray(d.landed)) {
    const a = d.landed
      .filter((x) => typeof x === 'string')
      .map((x) => x.slice(0, 200))
      .slice(0, 12);
    if (a.length) live.landed = a;
  }
  const dk = str(d.dock, 240);
  if (dk) live.dock = shorten(dk);
  for (const k of ['nOpen', 'nMerged']) {
    const n = Number(d[k]);
    if (d[k] != null && Number.isFinite(n)) live[k] = clamp(Math.round(n), 0, 99);
  }
  if (['green', 'amber', 'red'].includes(d.ci)) live.ci = d.ci;
  if (d.boats != null && Number.isFinite(Number(d.boats)))
    live.boats = clamp(Math.round(Number(d.boats)), 0, 3);
  /* optional: the db can carry the board itself, [{id, tag, title, state, done, body[]}] */
  if (Array.isArray(d.jobs)) {
    const jobs = d.jobs
      .filter((j) => j && typeof j === 'object' && (j.title || j.tag))
      .slice(0, 24)
      .map((j, i) => ({
        id: String(j.id || `j${i}`).slice(0, 24),
        tag: str(j.tag, 8) || '',
        title: str(j.title, 60) || '',
        state: str(j.state, 80) || '',
        done: !!j.done,
        body: (Array.isArray(j.body) ? j.body : [])
          .map((x) => str(x, 500))
          .filter(Boolean)
          .slice(0, 6),
      }));
    if (jobs.length) live.jobs = jobs;
  }
  if (typeof d.stage === 'number') live.stage = clamp(Math.round(d.stage), 1, 12);
  if (Array.isArray(d.blocked)) {
    const b = d.blocked
      .map((x) => str(x, 200))
      .filter(Boolean)
      .slice(0, 5);
    if (b.length) live.blocked = b;
  }
  render();
}
async function connectDb() {
  try {
    const db = window.claude?.use ? await window.claude.use('db') : null;
    if (!db) return;
    const ref = db.doc('board/state');
    const take = (snap) => {
      if (snap?.exists) applyState(snap.data());
    };
    if (ref.onSnapshot) ref.onSnapshot(take, () => {});
    else take(await ref.get());
  } catch (_e) {
    /* the defaults already tell the story */
  }
}

/* ---------- derived: the board, the shipment, the harbour ---------- */
const isDone = (c) =>
  c.done != null ? c.done : c.mark === '✓' || /decided|local result|merged/i.test(c.state || '');
const jobs = () => (live.jobs || WL.chits).map((j) => ({ id: j.id, done: isDone(j), ...jobWords(j) }));
const dayOf = () => DAY_FROM.exec(live.stamp)?.[1] || COPY.today;
const stageNow = () =>
  STAGES.find((s) => s.n === (live.stage || WL.stages.find((x) => x.cur)?.n)) || {
    n: live.stage,
    name: shorten(live.dock, 3),
    note: '',
  };
const blockers = () =>
  live.blocked ? live.blocked.slice(0, 3).map((t) => blockerWords(t, WL.unproven)) : BLOCKERS.slice(0, 3);
const boatsIn = () => live.boats ?? clamp(live.nOpen, 0, 3);

/* ---------- build the room ---------- */
const root = $('#hut');
root.innerHTML = '';
const canvas = h('canvas', 'gl', '', { 'aria-hidden': 'true' });
const rig = h('div', 'rig');
const board = h('section', 'board', '', { 'aria-label': COPY.task });
const clip = h('button', 'clip', '', { type: 'button', 'aria-label': COPY.clip });
const book = h('button', 'book', '', { type: 'button', 'aria-label': COPY.book });
const win = h('button', 'win', '', {
  type: 'button',
  'aria-label': COPY.window,
});
const sill = h('p', 'sill');
rig.append(win, board, clip, book, sill);
const hud = h('header', 'hud');
const plaque = h('div', 'plaque');
const walkLink = h('a', 'walklink', COPY.walk, { href: '?walk=1' });
plaque.append(h('p', 'eyebrow', COPY.hut), h('p', 'stampline', ''), walkLink);
const hudR = h('div', 'hud-r');
const themeBtn = h('button', 'chip', '', {
  type: 'button',
  'aria-label': COPY.theme,
});
themeBtn.append(h('span', '', '◐', { 'aria-hidden': 'true' }));
const audio = createAudio();
const soundBtn = h('button', 'chip', '', { type: 'button' });
soundBtn.append(h('span', '', '♪', { 'aria-hidden': 'true' }));
hudR.append(themeBtn, soundBtn);
function syncSound() {
  const on = audio.isOn();
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.setAttribute('aria-label', on ? COPY.soundOn : COPY.soundOff);
  soundBtn.title = on ? COPY.mute : COPY.enable;
  try {
    if (!on && localStorage.getItem('wl-hut-sound') === 'on') soundBtn.title = COPY.resume;
  } catch {
    /* Storage may be disabled. */
  }
}
soundBtn.addEventListener('click', async () => {
  await audio.enable(!audio.isOn());
  try {
    localStorage.setItem('wl-hut-sound', audio.isOn() ? 'on' : 'off');
  } catch {
    /* Session only. */
  }
  syncSound();
});
document.addEventListener('visibilitychange', syncSound);
syncSound();
hud.append(plaque, hudR);
const zones = h('nav', 'zones', '', { 'aria-label': COPY.look });
const ZONES = [
  [COPY.zones[0], 250],
  [COPY.zones[1], 880],
  [COPY.zones[2], 1385],
];
const zoneBtns = ZONES.map(([name, cx]) => {
  const b = h('button', 'zone', name, { type: 'button' });
  b.addEventListener('click', () => lookAt(cx));
  zones.appendChild(b);
  return b;
});
const hint = h('p', 'hint', COPY.hint);
const sr = h('div', 'sr', '', { 'aria-live': 'polite', role: 'status' });
const scrim = h('div', 'scrim');
scrim.hidden = true;
const sheet = h('section', 'sheet', '', { role: 'dialog', 'aria-modal': 'true' });
sheet.hidden = true;
root.append(canvas, rig, hud, zones, hint, scrim, sheet, sr);

/* ---------- layout: one painting, covered; on a narrow screen you look left and right between three spots ---------- */
const view = { s: 1, ox: 0, oy: 0, vw: window.innerWidth, vh: window.innerHeight };
let cx = 850,
  cxTarget = 850,
  panned = false;
let currentZone = -1;
function positionRig(dx = 0, dy = 0, angle = 0, force = false) {
  const x = view.vw / 2 - cx * view.s + dx,
    y = (view.vh - PH * view.s) / 2 + dy;
  if (
    !force &&
    Math.abs(x - view.ox) <= 0.05 &&
    Math.abs(y - view.oy) <= 0.05 &&
    Math.abs(angle - view.angle) * PW * view.s <= 0.05
  )
    return;
  view.ox = x;
  view.oy = y;
  view.angle = angle;
  rig.style.transform = `translate(${x}px,${y}px) rotate(${angle}rad) scale(${view.s})`;
  scene?.invalidate();
}
function onFrame(dt, t, still) {
  if (easing) {
    step(dt);
    return;
  }
  if (still || drag || !sheet.hidden) {
    positionRig();
    return;
  }
  const angle = 0.0006 * Math.sin(t * 0.46);
  positionRig(
    1.45 * Math.sin(t * 0.39) + (angle * view.vh) / 2,
    1.1 * Math.sin(t * 0.57) - angle * cx * view.s,
    angle,
  );
}
function applyView() {
  const vw = window.innerWidth,
    vh = window.innerHeight;
  view.vw = vw;
  view.vh = vh;
  /* narrow screens: the painting at full height, and you look left and right. Wide screens: the painting at full width,
     a little shorter than the screen is fine (its dark top and bottom edges fade into the room) */
  view.s = vw / vh < 1.2 ? vh / PH : Math.max(vw / PW, (vh / PH) * 0.88);
  const visW = vw / view.s;
  panned = visW < PW - 4;
  cx = panned ? clamp(cx, visW / 2, PW - visW / 2) : PW / 2;
  cxTarget = panned ? clamp(cxTarget, visW / 2, PW - visW / 2) : cx;
  positionRig(0, 0, 0, true);
  root.classList.toggle('panned', panned);
  updateZone();
}
function updateZone() {
  let near = panned ? 0 : -1;
  if (panned)
    for (let i = 1; i < ZONES.length; i++) {
      if (Math.abs(ZONES[i][1] - cx) < Math.abs(ZONES[near][1] - cx)) near = i;
    }
  if (near === currentZone) return;
  currentZone = near;
  zoneBtns.forEach((b, i) => {
    b.setAttribute('aria-current', String(i === near));
  });
}
let easing = false,
  fallbackFrame = 0,
  velocity = 0,
  previous = 0;
const omega = 16;
function fallbackStep(now) {
  fallbackFrame = 0;
  if (scene || !easing) return;
  step(clamp((now - previous) / 1000, 0, 0.1));
  previous = now;
  if (easing) fallbackFrame = requestAnimationFrame(fallbackStep);
}
function step(dt) {
  const offset = cx - cxTarget;
  // Exact critically damped solution. Clamp incoming speed so the target cannot be crossed.
  const c = velocity + omega * offset;
  const decay = Math.exp(-omega * dt);
  const half = view.vw / (2 * view.s);
  cx = clamp(cxTarget + (offset + c * dt) * decay, half, PW - half);
  velocity = (velocity - omega * c * dt) * decay;
  if (reducedMQ.matches || !panned || (Math.abs(cxTarget - cx) * view.s < 0.05 && Math.abs(velocity) < 1)) {
    cx = cxTarget;
    easing = false;
  }
  positionRig();
  updateZone();
}
function lookAt(x, speed = 0) {
  cancelAnimationFrame(fallbackFrame);
  const half = view.vw / (2 * view.s);
  cxTarget = panned ? clamp(x, half, PW - half) : PW / 2;
  const limit = omega * Math.abs(cxTarget - cx);
  velocity = clamp(speed, -limit, limit);
  previous = performance.now();
  easing = true;
  step(0);
  if (easing && !scene) fallbackFrame = requestAnimationFrame(fallbackStep);
}

/* ---------- the chalk task board ---------- */
const chitEls = new Map();
const CHIT = { w: 80, h: 60, gap: 4 };
function layoutBoard(animate) {
  const all = jobs();
  const cols = [all.filter((j) => !j.done), all.filter((j) => j.done)];
  cols.forEach((list, ci) => {
    list.forEach((j, i) => {
      let el = chitEls.get(j.id);
      if (!el) {
        el = h('button', 'chit', '', { type: 'button' });
        el.append(h('span', 'pin', '', { 'aria-hidden': 'true' }), h('span', 'tag'), h('span', 'ttl'));
        el.style.setProperty('--rot', `${((hash(j.id) - 0.5) * 5).toFixed(2)}deg`);
        el.addEventListener('click', () => openChit(j.id, el));
        board.appendChild(el);
        chitEls.set(j.id, el);
      }
      el.dataset.job = j.id;
      el.classList.toggle('done', ci === 1);
      $('.tag', el).textContent = j.tag;
      $('.ttl', el).textContent = j.title;
      el.setAttribute('aria-label', `${j.tag} ${j.title}, ${ci === 1 ? COPY.done : COPY.open}`);
      const col = i % 2,
        row = Math.floor(i / 2);
      const x = 12 + ci * 184 + col * (CHIT.w + CHIT.gap),
        y = 60 + row * (CHIT.h + 6);
      if (!animate) el.style.transition = 'none';
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      if (!animate) {
        void el.offsetWidth;
        el.style.transition = '';
      }
    });
  });
  for (const [id, el] of chitEls) {
    if (!all.some((j) => j.id === id)) {
      el.remove();
      chitEls.delete(id);
    }
  }
  $('.hd-open b', board).textContent = String(cols[0].length);
  $('.hd-done b', board).textContent = String(cols[1].length);
}
function buildBoard() {
  board.append(
    h('div', 'hd hd-open'),
    h('div', 'hd hd-done'),
    h('div', 'divider', '', { 'aria-hidden': 'true' }),
  );
  for (const [sel, label] of [
    ['.hd-open', COPY.board],
    ['.hd-done', COPY.finished],
  ]) {
    const e = $(sel, board);
    e.append(h('span', '', label), h('b', ''));
  }
}

/* ---------- the clipboard (today's shipment) ---------- */
function renderClip() {
  const st = stageNow();
  clip.replaceChildren(
    h('span', 'n', `${COPY.stage} ${st.n}`),
    h('span', 'nm', st.name),
    h('span', 'bl', blockers()[0]?.label),
  );
}

/* ---------- the log book ---------- */
function logPages() {
  const days = new Map();
  for (const e of live.log) {
    const d = e[2] || dayOf();
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(e);
  }
  return [
    ...Array.from(days, ([day, list]) => ({
      title: shorten(day, 3),
      summary: dayLine(list),
      rows: logBullets(list),
    })),
    { title: COPY.landed, rows: live.landed.slice(0, 3).map((x) => ({ note: shorten(x) })) },
    { title: COPY.pending, rows: blockers() },
  ];
}
function renderBook() {
  const pages = logPages();
  const spread = (title, line) => {
    const side = h('span', title === COPY.landed ? 'pgr' : 'pgl');
    side.append(h('span', 'dt', title), h('span', 'ln', line));
    return side;
  };
  book.replaceChildren(
    spread(pages[0].title, pages[0].summary),
    spread(COPY.landed, pages.at(-2).rows[0]?.note),
  );
}

/* Paper and lettering are independent of the painted room. */
const fonts = loadHandFonts();
const surfaces = [rig, hud, zones];
let openFrom = null;
function paper(el, kind) {
  const img = new Image();
  img.onload = () => el.style.setProperty('--paper-art', `url("${img.src}")`);
  img.src = `H/paper-${kind}.webp`;
}
function showSheet(kind, label, from) {
  if (kind !== 'ledger') audio.tap();
  openFrom = from;
  sheet.className = `sheet ${kind}`;
  sheet.setAttribute('aria-label', label);
  const seal = h('button', 'seal', '', { type: 'button', 'aria-label': COPY.close });
  paper(seal, 'seal');
  seal.addEventListener('click', closeSheet);
  sheet.replaceChildren(seal);
  scrim.hidden = sheet.hidden = false;
  for (const el of surfaces) el.inert = true;
  root.classList.add('reading');
  seal.focus({ preventScroll: true });
}
function closeSheet() {
  if (sheet.hidden || sheet.classList.contains('closing')) return;
  sheet.classList.add('closing');
  const finish = () => {
    sheet.onpointerdown = sheet.onpointerup = null;
    sheet.hidden = scrim.hidden = true;
    sheet.replaceChildren();
    root.classList.remove('reading');
    for (const el of surfaces) el.inert = false;
    openFrom?.focus({ preventScroll: true });
  };
  if (reducedMQ.matches) finish();
  else setTimeout(finish, 260);
}
scrim.addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => {
  if (sheet.hidden) return;
  if (e.key === 'Escape') closeSheet();
  if (e.key === 'Tab') {
    const keys = [...sheet.querySelectorAll('button:enabled')];
    const i = keys.indexOf(document.activeElement);
    e.preventDefault();
    keys[(i + keys.length + (e.shiftKey ? -1 : 1)) % keys.length].focus();
  }
  if (e.key === 'ArrowRight') $('.pg-next', sheet)?.click();
  if (e.key === 'ArrowLeft') $('.pg-prev', sheet)?.click();
});

const line = (text, size, x, y, maxWidth, medium = 'ink', weight) => ({
  text,
  size,
  x,
  y,
  maxWidth,
  medium,
  weight,
});
const typed = (text, x, y) => line(text, 15, x, y, 250, 'typed');
const dash = (note, y) => line(`–  ${note}`, 23, 36, y, 289);
function page(heading, items, lines, decorate) {
  const el = h('article', 'paper');
  paper(el, sheet.classList[1]);
  const copy = h('div', 'sr');
  const list = h('ul');
  for (const item of items) list.append(h('li', '', item));
  copy.append(h('h2', '', heading), list);
  el.append(copy);
  sheet.append(el);
  const height = sheet.matches('.ledger,.carbon') ? 480 : 240;
  const draw = () => {
    if (!el.isConnected) return;
    const ink = renderInk({
      lines,
      width: 360,
      height,
      dpr: (window.devicePixelRatio * sheet.clientWidth) / 360,
      seed: heading,
    });
    ink.style.width = ink.style.height = '100%';
    decorate?.(ink.getContext('2d'));
    $('canvas', el)?.remove();
    el.append(ink);
  };
  fonts.then(() => {
    if (!el.isConnected) return;
    draw();
    const observer = new ResizeObserver(() => {
      if (el.isConnected) draw();
      else observer.disconnect();
    });
    observer.observe(el);
  });
  return el;
}
function openChit(id, from) {
  const j = jobs().find((x) => x.id === id);
  if (!j) return;
  const title = [j.tag, j.title, j.done ? COPY.done : COPY.open].join(' ');
  showSheet('slip', title, from);
  const el = page(
    title,
    j.notes,
    [
      typed(j.tag, 37, 51),
      line(j.title, 36, 35, 92, 239, 'ink', 700),
      ...j.notes.map((note, i) => dash(note, 130 + i * 33)),
    ],
    (ctx) => {
      if (!j.done) return;
      ctx.strokeStyle = '#34644c';
      ctx.lineCap = 'round';
      for (let i = 0; i < 5; i++) {
        ctx.globalAlpha = 0.44;
        ctx.lineWidth = 1 + i * 0.35;
        ctx.beginPath();
        ctx.moveTo(275, 76 + i);
        ctx.lineTo(285 + i, 89);
        ctx.quadraticCurveTo(296, 67, 315, 58 + i);
        ctx.stroke();
      }
    },
  );
  el.classList.toggle('finished', j.done);
  el.append(h('i', 'pin'));
  for (let i = 0; i < 6; i++) {
    const dust = h('i', 'dust');
    dust.style.setProperty('--angle', `${i * 60}deg`);
    el.append(dust);
  }
}
function openClip() {
  const st = stageNow(),
    rows = blockers();
  const title = `${COPY.stage} ${st.n} · ${st.name}`;
  showSheet('carbon', `${COPY.shipment} ${title}`, clip);
  page(
    [COPY.shipment, title, st.note, COPY.blocked].join(' · '),
    [...rows.map((r) => `${r.label} ${r.note}`), COPY.stamp],
    [
      typed(COPY.shipment, 42, 56),
      line(title, 34, 40, 99, 275, 'ink', 700),
      line(st.note, 21, 42, 129, 275),
      typed(COPY.blocked, 42, 174),
      ...rows.flatMap(({ label, note }, i) => [
        line(label, 24, 43, 210 + i * 63, 270, 'ink', 700),
        line(note, 21, 54, 235 + i * 63, 265),
      ]),
    ],
    (ctx) => {
      ctx.translate(147, 406);
      ctx.rotate(-0.105);
      ctx.strokeStyle = ctx.fillStyle = '#932c21';
      ctx.font = '18px "Special Elite",monospace';
      ctx.lineWidth = 2;
      for (const alpha of [0.78, 0.24, 0.12]) {
        ctx.globalAlpha = alpha;
        ctx.strokeRect(0, 0, 164, 32);
        ctx.fillText(COPY.stamp, 12, 23, 140);
        ctx.translate(1, 0.6);
      }
    },
  );
}
function openHarbour() {
  const wx = WEATHER[live.ci],
    n = boatsIn();
  const count = COPY.boats + n,
    notes = [...wx.notes, BOATS[n]];
  showSheet('notice', COPY.notice, win);
  page(
    [COPY.notice, wx.title, count].join(' · '),
    notes,
    [
      { ...typed(COPY.notice, 40, 49), color: '#f3ead2' },
      line(wx.title, 38, 38, 92, 135, 'ink', 700),
      line(count, 24, 185, 89, 128),
      ...notes.map((note, i) => dash(note, 128 + i * 31)),
    ],
    (ctx) => {
      ctx.strokeStyle = '#365772';
      ctx.beginPath();
      for (let x = 0; x < 270; x++) ctx.lineTo(42 + x, 209 + Math.sin(x / 16) * 4);
      ctx.stroke();
    },
  );
}
function openBook() {
  const pages = logPages();
  showSheet('ledger', COPY.book, book);
  const bar = h('div', 'pg-bar');
  function tab(cls, text) {
    const b = h('button', cls, text, { type: 'button' });
    b.append(h('span', 'sr', ` ${COPY.page}`));
    bar.append(b);
    return b;
  }
  const prev = tab('pg-prev', COPY.earlier),
    next = tab('pg-next', COPY.later);
  sheet.append(bar);
  let current,
    index = 0,
    turning = false;
  function draw(i) {
    if (turning || !pages[i]) return;
    audio.paper();
    const { title, rows } = pages[i];
    const style = getComputedStyle(sheet);
    const rule = Number(style.getPropertyValue('--rule'));
    const start = Number(style.getPropertyValue('--first-rule'));
    const incoming = page(
      title,
      rows.map((r) => [r.time, r.label, r.note].filter(Boolean).join(' ')),
      [
        line(title, 36, 91, start - rule * 2, 210, 'ink', 700),
        ...rows.flatMap(({ time, label, note }, k) => {
          const y = start + k * rule * 3;
          const split = !label && note.length > 24 ? note.lastIndexOf(' ', 24) : -1;
          const main = split > 0 ? note.slice(0, split) : note;
          const extra = label ? note : split > 0 ? note.slice(split + 1) : '';
          return [
            line(time || '', 21, 34, y, 48, 'pencil'),
            line(label || main, 23, 91, y, 235, 'ink', label ? 700 : 500),
            ...(extra ? [line(extra, 21, 91, y + rule, 235)] : []),
          ];
        }),
      ],
    );
    const old = current;
    current = incoming;
    const forward = i > index;
    index = i;
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
    if (document.activeElement === document.body || document.activeElement?.disabled)
      (forward ? prev : next).focus();
    sheet.setAttribute('aria-label', `${COPY.book} · ${title}`);
    if (old) sr.textContent = title;
    if (!old) return;
    old.setAttribute('aria-hidden', 'true');
    if (reducedMQ.matches) {
      old.remove();
      return;
    }
    turning = true;
    const leaf = forward ? old : incoming;
    leaf.style.zIndex = 2;
    const frames = [
      { transform: 'rotateY(0deg)', filter: 'brightness(1)' },
      { transform: 'rotateY(-60deg)', filter: 'brightness(.8) drop-shadow(30px 6px 14px #26140077)' },
      { transform: 'rotateY(-100deg)', filter: 'brightness(1.2)' },
    ];
    leaf.animate(forward ? frames : frames.reverse(), { duration: 510, easing: 'ease-in-out' }).onfinish =
      () => {
        old.remove();
        leaf.style.zIndex = '';
        turning = false;
      };
  }
  prev.onclick = () => draw(index - 1);
  next.onclick = () => draw(index + 1);
  let startX;
  sheet.onpointerdown = (e) => {
    startX = e.clientX;
  };
  sheet.onpointerup = (e) => {
    if (Math.abs(e.clientX - startX) > 42) draw(index + (e.clientX < startX ? 1 : -1));
  };
  draw(0);
}
clip.addEventListener('click', openClip);
win.addEventListener('click', openHarbour);
book.addEventListener('click', openBook);

/* ---------- theme ---------- */
const mqLight = window.matchMedia('(prefers-color-scheme: light)');
let scene = null;
function setTheme(t, persist) {
  document.documentElement.dataset.theme = t;
  scene?.setWorld({ day: t === 'light' ? 1 : 0 });
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = t === 'light' ? '#bcd3da' : '#0d1417';
  if (persist) {
    try {
      localStorage.setItem('wl-hut-theme', t);
    } catch (_e) {
      /* fine */
    }
  }
}
themeBtn.addEventListener('click', () =>
  setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true),
);
let saved = null;
try {
  saved = localStorage.getItem('wl-hut-theme');
} catch (_e) {
  /* fine */
}
setTheme(saved || (mqLight.matches ? 'light' : 'dark'));

/* ---------- render everything that depends on live state ---------- */
let first = true;
function render() {
  $('.stampline', plaque).textContent = shorten(live.stamp);
  layoutBoard(!first);
  renderClip();
  renderBook();
  sill.textContent = sillLine(live.ci, boatsIn());
  audio.setWeather(live.ci);
  audio.setBoats(boatsIn());
  scene?.setWorld({ boats: boatsIn(), ci: live.ci });
  first = false;
}
buildBoard();

/* ---------- looking around: drag (touch) or move the mouse ---------- */
let drag = null,
  moved = false;
root.addEventListener('pointerdown', (e) => {
  if (!sheet.hidden || e.button > 0) return;
  cancelAnimationFrame(fallbackFrame);
  easing = false;
  drag = { speed: 0, x: e.clientX, cx, id: e.pointerId, t: performance.now(), lx: e.clientX };
  moved = false;
});
root.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && !drag) {
    scene?.setLook((e.clientX / window.innerWidth - 0.5) * 2, (e.clientY / window.innerHeight - 0.5) * 2);
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x;
  if (!moved && Math.abs(dx) > 8) {
    moved = true;
    try {
      root.setPointerCapture(e.pointerId);
    } catch (_e) {
      /* fine */
    }
  }
  if (moved && panned) {
    const now = performance.now();
    drag.speed = ((drag.lx - e.clientX) * 1000) / (view.s * Math.max(8, now - drag.t));
    drag.t = now;
    const visW = view.vw / view.s;
    cx = clamp(drag.cx - dx / view.s, visW / 2, PW - visW / 2);
    cxTarget = cx;
    positionRig();
    updateZone();
    scene?.setLook(clamp(-(e.clientX - drag.lx) / 14, -1, 1), 0);
    drag.lx = e.clientX;
  }
});
const endDrag = () => {
  if (drag && moved && panned) {
    const nearest = ZONES.reduce((a, z) => (Math.abs(z[1] - cx) < Math.abs(a - cx) ? z[1] : a), ZONES[0][1]);
    lookAt(nearest, performance.now() - drag.t < 85 ? drag.speed : 0);
  }
  scene?.setLook(0, 0);
  drag = null;
};
root.addEventListener('pointerup', endDrag);
root.addEventListener('pointercancel', endDrag);
root.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse') scene?.setLook(0, 0);
});
/* a drag is not a tap */
root.addEventListener(
  'click',
  (e) => {
    if (moved) {
      e.stopPropagation();
      e.preventDefault();
      moved = false;
    }
  },
  true,
);
window.addEventListener('keydown', (e) => {
  if (!sheet.hidden || !panned) return;
  const i = ZONES.reduce(
    (a, z, k) => (Math.abs(z[1] - cxTarget) < Math.abs(ZONES[a][1] - cxTarget) ? k : a),
    0,
  );
  if (e.key === 'ArrowRight') lookAt(ZONES[Math.min(2, i + 1)][1]);
  if (e.key === 'ArrowLeft') lookAt(ZONES[Math.max(0, i - 1)][1]);
});
window.addEventListener('resize', () => {
  applyView();
  scene?.resize();
});

/* ---------- go ---------- */
render();
applyView();
connectDb();
(async () => {
  try {
    scene = await startHarbour(canvas, { onFrame });
  } catch (e) {
    console.warn('hut scene failed', e);
    scene = null;
  }
  if (!scene) {
    root.classList.add('no-gl');
    const bg = h('img', 'fb-harbour', '', {
      src: 'p/bellwatch-inbound.webp',
      alt: '',
      'aria-hidden': 'true',
    });
    const room = h('img', 'fb-room', '', { src: 'H/foreman.webp', alt: '', 'aria-hidden': 'true' });
    rig.prepend(bg, room);
  } else {
    scene.setView(view);
    scene.setWorld({
      boats: boatsIn(),
      ci: live.ci,
      day: document.documentElement.dataset.theme === 'light' ? 1 : 0,
    });
  }
  root.classList.add('ready');
  window.__hut = {
    live,
    view,
    lookAt,
    applyState,
    scene,
    get cx() {
      return cx;
    },
  };
})();
