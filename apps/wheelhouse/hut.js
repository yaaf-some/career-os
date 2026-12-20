/* The foreman's hut: one painted interior, everything within reach.
   A chalk task board, a log book, a clipboard with today's shipment, and a window onto the harbour.
   Everything the page says is real HTML text over the painting (never baked into it). The db doc board/state is only ever READ. */
import { createAudio } from './hut-audio.js';
import { startHarbour } from './hut-scene.js';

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
  if (dk) live.dock = dk;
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
const jobs = () =>
  live.jobs || WL.chits.map((c) => ({ ...c, done: isDone(c), body: c.body || (c.b ? [c.b] : []) }));
const dayOf = () => DAY_FROM.exec(live.stamp || '')?.[1] || 'Today';
const stageNow = () => {
  const st = live.stage ? WL.stages.find((s) => s.n === live.stage) : WL.stages.find((s) => s.cur);
  return st || WL.stages[0];
};
const blockers = () => live.blocked || WL.unproven.slice(0, 3).map((u) => u.t);
const boatsIn = () => (live.boats != null ? live.boats : clamp(live.nOpen, 0, 3));
const WX = {
  green: ['Clear', 'CI is green'],
  amber: ['Hazy', 'CI is still running'],
  red: ['Storm', 'CI is red'],
};
const boatsText = (n) => (n === 0 ? 'no boats in' : n === 1 ? 'one boat in' : `${n} boats in`);

/* ---------- build the room ---------- */
const root = $('#hut');
root.innerHTML = '';
const canvas = h('canvas', 'gl', '', { 'aria-hidden': 'true' });
const rig = h('div', 'rig');
const board = h('section', 'board', '', { 'aria-label': 'Task board' });
const clip = h('button', 'clip', '', { type: 'button', 'aria-label': 'Clipboard: today’s shipment' });
const book = h('button', 'book', '', { type: 'button', 'aria-label': 'Log book' });
const win = h('button', 'win', '', {
  type: 'button',
  'aria-label': 'Window onto the harbour: weather and boats',
});
const sill = h('p', 'sill');
rig.append(win, board, clip, book, sill);
const hud = h('header', 'hud');
const plaque = h('div', 'plaque');
const walkLink = h('a', 'walklink', 'the older walk', { href: '?walk=1' });
plaque.append(h('p', 'eyebrow', 'WaterLine · the foreman’s hut'), h('p', 'stampline', ''), walkLink);
const hudR = h('div', 'hud-r');
const themeBtn = h('button', 'chip', '', {
  type: 'button',
  'aria-label': 'Switch between blue hour and first light',
});
themeBtn.append(h('span', '', '◐', { 'aria-hidden': 'true' }));
const audio = createAudio();
const soundBtn = h('button', 'chip', '', { type: 'button' });
soundBtn.append(h('span', '', '♪', { 'aria-hidden': 'true' }));
hudR.append(themeBtn, soundBtn);
function syncSound() {
  const on = audio.isOn();
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.setAttribute('aria-label', on ? 'Sound on. Turn sound off' : 'Sound off. Turn sound on');
  soundBtn.title = on ? 'Turn sound off' : 'Turn sound on';
  try {
    if (!on && localStorage.getItem('wl-hut-sound') === 'on') soundBtn.title = 'Tap to resume sound';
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
const zones = h('nav', 'zones', '', { 'aria-label': 'Look around the hut' });
const ZONES = [
  ['Board', 250],
  ['Window', 880],
  ['Desk', 1385],
];
const zoneBtns = ZONES.map(([name, cx]) => {
  const b = h('button', 'zone', name, { type: 'button' });
  b.addEventListener('click', () => lookAt(cx));
  zones.appendChild(b);
  return b;
});
const hint = h('p', 'hint', 'Tap a chit, the book, the clipboard or the window');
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
      el.setAttribute('aria-label', `${j.tag} ${j.title}, ${ci === 1 ? 'done' : 'open'}. ${j.state || ''}`);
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
    ['.hd-open', 'On the board'],
    ['.hd-done', 'Done'],
  ]) {
    const e = $(sel, board);
    e.append(h('span', '', label), h('b', ''));
  }
}

/* ---------- the clipboard (today's shipment) ---------- */
function renderClip() {
  const st = stageNow();
  clip.replaceChildren(
    h('span', 'k', 'Today’s shipment'),
    h('span', 'n', `Stage ${st.n}`),
    h('span', 'nm', st.name),
    h('span', 'ok', 'not accepted yet'),
    h('span', 'bk', 'Blocked by'),
    h('span', 'bl', blockers()[0] || 'nothing'),
  );
}

/* ---------- the log book ---------- */
const PER_PAGE = 99; /* one handwritten day per page (a long day scrolls inside its page) */
function logPages() {
  const pages = [];
  const day = dayOf();
  const entries = live.log;
  const byDay = new Map();
  for (const e of entries) {
    const d = e[2] || day;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(e);
  }
  for (const [d, list] of byDay) {
    for (let i = 0; i < list.length; i += PER_PAGE) {
      const part = list.slice(i, i + PER_PAGE);
      pages.push({
        title: d,
        sub:
          list.length > PER_PAGE
            ? `log · ${Math.floor(i / PER_PAGE) + 1} of ${Math.ceil(list.length / PER_PAGE)}`
            : 'log',
        rows: part.map(([t, x]) => ({ t, x })),
      });
    }
  }
  pages.push({ title: 'Landed', sub: 'what shipped', rows: live.landed.map((x) => ({ t: '✓', x })) });
  pages.push({
    title: 'Not yet proven',
    sub: 'still open',
    rows: WL.unproven.slice(0, 4).map((u) => ({ t: '○', x: `${u.t}. ${u.b}` })),
  });
  pages.push({
    title: 'Signed off when',
    sub: 'the rule',
    rows: WL.signedOff.map(([a, b]) => ({ t: '◇', x: `${a}: ${b}` })),
  });
  return pages;
}
function renderBook() {
  const pg = logPages();
  const first = pg[0];
  const left = h('span', 'pgl'),
    right = h('span', 'pgr');
  left.append(
    h('span', 'dt', first.title),
    ...first.rows.slice(0, 3).map((r) => h('span', 'ln', `${r.t}  ${r.x}`)),
  );
  const landed = pg.find((p) => p.title === 'Landed');
  right.append(
    h('span', 'dt', 'Landed'),
    ...(landed ? landed.rows.slice(0, 3) : []).map((r) => h('span', 'ln', r.x)),
  );
  book.replaceChildren(left, right);
}

/* ---------- sheets (notes, the reader, the clipboard, the harbour) ---------- */
let openFrom = null;
function showSheet(kind, build, from) {
  if (kind !== 'reader') audio.tap();
  openFrom = from || document.activeElement;
  sheet.className = `sheet ${kind}`;
  sheet.replaceChildren();
  const x = h('button', 'sh-x', '✕', { type: 'button', 'aria-label': 'Close' });
  x.addEventListener('click', closeSheet);
  sheet.append(x);
  const label = build(sheet);
  if (label) sheet.setAttribute('aria-label', label);
  scrim.hidden = false;
  sheet.hidden = false;
  requestAnimationFrame(() => {
    root.classList.add('reading');
    sheet.classList.add('in');
    x.focus({ preventScroll: true });
  });
}
function closeSheet() {
  if (sheet.hidden) return;
  sheet.classList.remove('in');
  root.classList.remove('reading');
  const done = () => {
    sheet.hidden = true;
    scrim.hidden = true;
    sheet.replaceChildren();
    openFrom?.focus?.({ preventScroll: true });
  };
  if (reducedMQ.matches) done();
  else setTimeout(done, 200);
}
scrim.addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSheet();
  if (!sheet.hidden && sheet.classList.contains('reader')) {
    if (e.key === 'ArrowRight') $('.pg-next', sheet)?.click();
    if (e.key === 'ArrowLeft') $('.pg-prev', sheet)?.click();
  }
});

function openChit(id, from) {
  const j = jobs().find((x) => x.id === id);
  if (!j) return;
  showSheet(
    'note',
    (s) => {
      s.append(
        h('p', 'kick', `${j.tag} · ${j.done ? 'done' : 'open'}`),
        h('h2', 'ttl', j.title),
        h('p', 'state', j.state),
        ...(j.body || []).map((p) => h('p', 'para', p)),
      );
      return `${j.tag} ${j.title}`;
    },
    from,
  );
}
function openClip() {
  const st = stageNow();
  showSheet(
    'note clipboard',
    (s) => {
      s.append(
        h('p', 'kick', 'Today’s shipment'),
        h('h2', 'ttl', `Stage ${st.n} · ${st.name}`),
        h('p', 'para', st.text),
      );
      s.append(h('p', 'kick sp', 'What is blocking it'));
      const ul = h('ul', 'blk');
      for (const t of blockers()) {
        const full = WL.unproven.find((u) => u.t === t);
        const li = h('li');
        li.append(h('b', '', t));
        if (full) li.append(h('span', '', ` ${full.b}`));
        ul.append(li);
      }
      s.append(ul, h('p', 'kick sp', 'On the dock'), h('p', 'para', live.dock));
      s.append(h('p', 'kick sp', 'All stages'));
      const ol = h('ol', 'stages');
      for (const x of WL.stages) {
        const li = h('li', x.n === st.n ? 'now' : x.n < st.n ? 'past' : '');
        li.append(h('span', 'n', x.n < st.n ? '✓' : String(x.n)), h('span', '', x.name));
        ol.append(li);
      }
      s.append(ol);
      return `Stage ${st.n}, ${st.name}`;
    },
    clip,
  );
}
function openHarbour() {
  const [wx, why] = WX[live.ci] || WX.green;
  const n = boatsIn();
  showSheet(
    'note harbour',
    (s) => {
      s.append(
        h('p', 'kick', 'Through the window'),
        h('h2', 'ttl', `${wx} · ${boatsText(n)}`),
        h(
          'p',
          'para',
          `The weather is the build: ${why}${live.ci === 'green' ? ', so the water is calm and the mist is thin' : live.ci === 'amber' ? ', so it is hazy until it settles' : ', so it is raining until it is fixed'}.`,
        ),
        h(
          'p',
          'para',
          `Boats are new work: one rides in for each open pull request (up to three). ${n === 0 ? 'None are waiting, so only the trawler is moored.' : 'They sit on the far water until they are merged.'}`,
        ),
        h('p', 'para', live.dock),
      );
      return 'The harbour';
    },
    win,
  );
}
function openBook() {
  const pg = logPages();
  let i = 0;
  showSheet(
    'reader',
    (s) => {
      const wrap = h('div', 'bk');
      const pageEl = h('article', 'page');
      const bar = h('div', 'pg-bar');
      const prev = h('button', 'pg-prev', '‹ earlier', { type: 'button' });
      const next = h('button', 'pg-next', 'later ›', { type: 'button' });
      const ct = h('span', 'pg-n');
      bar.append(prev, ct, next);
      const draw = () => {
        audio.paper();
        const p = pg[i];
        pageEl.replaceChildren(h('p', 'sub', p.sub), h('h2', 'ttl', p.title));
        const ul = h('ul', 'rows');
        for (const r of p.rows) {
          const li = h('li');
          li.append(h('span', 't', r.t), h('span', 'x', r.x));
          ul.append(li);
        }
        pageEl.append(ul);
        ct.textContent = `page ${i + 1} of ${pg.length}`;
        prev.disabled = i === 0;
        next.disabled = i === pg.length - 1;
        pageEl.scrollTop = 0;
      };
      const turn = (d) => {
        const to = clamp(i + d, 0, pg.length - 1);
        if (to === i) return;
        if (reducedMQ.matches) {
          i = to;
          draw();
          return;
        }
        pageEl.classList.add(d > 0 ? 'out-l' : 'out-r');
        setTimeout(() => {
          i = to;
          draw();
          pageEl.classList.remove('out-l', 'out-r');
          pageEl.classList.add(d > 0 ? 'in-r' : 'in-l');
          requestAnimationFrame(() => requestAnimationFrame(() => pageEl.classList.remove('in-r', 'in-l')));
        }, 150);
      };
      prev.addEventListener('click', () => turn(-1));
      next.addEventListener('click', () => turn(1));
      let sx = null;
      wrap.addEventListener('pointerdown', (e) => {
        sx = e.clientX;
      });
      wrap.addEventListener('pointerup', (e) => {
        if (sx != null && Math.abs(e.clientX - sx) > 50) turn(e.clientX < sx ? 1 : -1);
        sx = null;
      });
      wrap.append(pageEl, bar);
      s.append(wrap);
      draw();
      return 'Log book';
    },
    book,
  );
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
  $('.stampline', plaque).textContent = live.stamp;
  layoutBoard(!first);
  renderClip();
  renderBook();
  const [wx, why] = WX[live.ci] || WX.green;
  sill.textContent = `${wx.toLowerCase()} · ${why.replace('CI is ', 'CI ')} · ${boatsText(boatsIn())}`;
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
