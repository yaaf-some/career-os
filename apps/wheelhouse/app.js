/* WaterLine Wheelhouse — the walk.
   Engine: camera + parallax layers, lantern, stops, sheets, sound, db read.
   Everything the page says lives in content.js (window.WL). The db doc board/state is only ever READ. */
(() => {
  const WL = window.WL;
  const _NS = 'http://www.w3.org/2000/svg';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const _sm = (x) => {
    x = clamp(x, 0, 1);
    return x * x * (3 - 2 * x);
  };
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, r) => (r || document).querySelector(s);

  /* ---------- tiny DOM helper (text always via textContent) ---------- */
  function h(tag, cls, text, attrs) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function add(parent, ...kids) {
    for (const k of kids) if (k) parent.appendChild(k);
    return parent;
  }
  function img(name, alt, cls) {
    const i = h('img', cls || '', null, {
      src: WL.P(name),
      alt: alt || '',
      loading: 'lazy',
      decoding: 'async',
    });
    return i;
  }

  /* ---------- saved progress (this browser only; may be unavailable) ---------- */
  const KEY = 'wl-wheelhouse-v2';
  let prog = { seen: {}, visited: {}, flipped: {}, torn: {}, untied: {}, theme: null };
  try {
    const r = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (r && typeof r === 'object') prog = Object.assign(prog, r);
  } catch (_e) {
    /* fine */
  }
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prog));
    } catch (_e) {
      /* fine */
    }
  };

  /* ---------- live state: defaults, then db board/state on top (read only) ---------- */
  const live = JSON.parse(JSON.stringify(WL.defaults));
  const liveHooks = [];
  function applyState(d) {
    if (!d || typeof d !== 'object') return;
    /* the studio, not a named agent: any "Dot" in board text is shown as "the studio" */
    const str = (v, n) =>
      typeof v === 'string'
        ? v
            .slice(0, n)
            .replace(/\bDot(?:’s|'s)\b/g, 'The studio’s')
            .replace(/\bDot\b/g, 'the studio')
        : null;
    const s = str(d.stamp, 120);
    if (s) live.stamp = s;
    if (Array.isArray(d.log)) {
      const out = [];
      for (const r of d.log.slice(0, 40)) {
        let t, x;
        if (Array.isArray(r)) {
          t = r[0];
          x = r[1];
        } else if (r && typeof r === 'object') {
          t = r.time || r.t;
          x = r.text || r.x;
        }
        if (typeof x === 'string' && x) out.push([String(t == null ? '' : t).slice(0, 8), str(x, 400)]);
      }
      if (out.length) live.log = out;
    }
    if (Array.isArray(d.landed)) {
      const a = d.landed
        .filter((x) => typeof x === 'string')
        .map((x) => x.slice(0, 200))
        .slice(0, 12);
      if (a.length) live.landed = a;
    } else if (typeof d.landed === 'string') live.landed = [d.landed.slice(0, 200)];
    const dk = str(d.dock, 240);
    if (dk) live.dock = dk;
    for (const k of ['nOpen', 'nMerged']) {
      const n = Number(d[k]);
      if (d[k] != null && Number.isFinite(n)) live[k] = clamp(Math.round(n), 0, 99);
    }
    liveHooks.forEach((f) => {
      try {
        f();
      } catch (_e) {
        /* keep going */
      }
    });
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

  /* ---------- theme ---------- */
  const root = document.documentElement;
  const mqLight = window.matchMedia('(prefers-color-scheme: light)');
  function setTheme(t, persist) {
    root.dataset.theme = t;
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = t === 'light' ? '#bcd3da' : '#0b1a2a';
    if (persist) {
      prog.theme = t;
      save();
    }
  }
  setTheme(prog.theme || (mqLight.matches ? 'light' : 'dark'));
  mqLight.addEventListener?.('change', (e) => {
    if (!prog.theme) setTheme(e.matches ? 'light' : 'dark');
  });

  /* ---------- world layout ---------- */
  const stage = $('#stage'),
    pier = $('#pier'),
    app = $('#app');
  const stops = WL.stops,
    N = stops.length,
    G = window.WLG;
  const ids = stops.map((s) => s.id);
  let vw = 390,
    vh = 800,
    S = 400,
    geo = null;
  const stopEls = [];
  window.__wl = { cam: 0 };

  function metrics() {
    vw = window.innerWidth;
    vh = window.innerHeight;
    root.style.setProperty('--vh', `${vh / 100}px`);
    geo = G.layout(vw, vh, ids);
    S = geo.S;
  }
  const stopX = (i) => geo.x(i);
  const maxCam = () => (N - 1) * S;

  /* hot-spot tables: x, y in % of the painted plate (one 16:9 painting per stop) */
  const HOTS = {
    landing: [{ a: 'dock', l: 'Read the dock board', x: 71, y: 41 }],
    hut: [{ a: 'radio', l: 'Tune the radio', x: 65, y: 60 }],
    shed: [
      { a: 'shed', l: 'Flip the chalk chits', x: 39, y: 53 },
      { a: 'shed', l: 'Peg rail', x: 52.5, y: 53 },
    ],
    boiler: [
      { a: 'gauge', l: 'Rap the Stage 1 gauge', x: 61.6, y: 58 },
      { a: 'valves', l: 'Stage valves', x: 72.6, y: 60 },
    ],
    drawer: [{ a: 'drawer', l: 'Pull the chart drawer', x: 60.7, y: 63, w: 20 }],
    loft: [],
    lamp: [],
    end: [
      { a: 'end', l: 'What’s still unproven', x: 51, y: 55 },
      { a: 'end', l: 'The frayed line', x: 36.2, y: 57 },
    ],
  };
  /* where the painted tags (net loft) and notice sheets (lamp post) are on their plates */
  const TAGPOS = [
    [52.5, 62.5],
    [57.2, 64.2],
    [62, 63.3],
    [67, 64.3],
    [71.6, 62.5],
  ];
  const NOTICEPOS = [
    [63, 25.5],
    [66.5, 31],
    [62.5, 34.5],
    [66, 39.5],
    [68.5, 45],
    [64.5, 44],
    [63, 50],
    [66.5, 54.5],
    [69, 40],
  ];

  function build() {
    metrics();
    /* gulls (the only DOM art left: small, drawn, and drifting over the canvas) */
    const gl = $('#gulls');
    [
      [9, 24, 0],
      [17, 31, 7],
      [26, 38, 14],
      [12, 27, 19],
    ].forEach(([top, t, d]) => {
      const g = h('div', 'gull');
      g.style.top = `${top}%`;
      g.style.setProperty('--t', `${t}s`);
      g.style.setProperty('--d', `${d}s`);
      g.innerHTML = '<svg viewBox="0 0 34 14"><path d="M1 11Q9 -1 17 9Q25 -1 33 11"/></svg>';
      gl.appendChild(g);
    });
    /* stops: each is an invisible box exactly over its painted plate; hotspots sit in it as percentages */
    stops.forEach((s, i) => {
      const el = h('div', 'stop');
      el.dataset.id = s.id;
      el.dataset.i = i;
      for (const hs of HOTS[s.id] || []) el.appendChild(makeHot(s.id, hs));
      decorate(s.id, el);
      pier.appendChild(el);
      stopEls.push(el);
    });
    layout();
  }

  function makeHot(sid, hs) {
    const b = h('button', 'hot', null, { type: 'button', 'aria-label': hs.l });
    b.style.left = `${hs.x}%`;
    b.style.top = `${hs.y}%`;
    b.dataset.act = hs.a;
    b.dataset.k = `${sid}:${hs.a}:${hs.l}`;
    b.style.width = `${hs.w || 17}%`;
    b.style.height = `${hs.hh || 11}%`;
    b.appendChild(h('span', 'lbl', hs.l));
    if (prog.seen[b.dataset.k]) b.classList.add('seen');
    return b;
  }

  /* ---------- per-stop live parts ---------- */
  const tallyEl = (n) => {
    const f = document.createDocumentFragment();
    n = Math.max(0, n | 0);
    for (let k = 0; k < Math.floor(n / 5); k++) f.appendChild(h('s', 'five', 'IIII'));
    if (n % 5) f.appendChild(h('span', null, 'I'.repeat(n % 5)));
    return f;
  };
  function decorate(id, el) {
    if (id === 'landing') {
      const c = h('div', 'intro');
      c.innerHTML = '';
      add(
        c,
        h('p', 'kick', 'A working waterfront at blue hour'),
        h('h1', '', 'Walk the pier, Bellwatch to Millhaven.'),
        h('p', 'lede', 'Every stop holds one part of the project. Touch what the lantern finds.'),
      );
      const f = h('div', 'ifacts');
      const mk = (lab) => {
        const d = h('div', 'if');
        const b = h('b', '', '–');
        const s = h('span', '', lab);
        d.append(b, s);
        f.appendChild(d);
        return b;
      };
      const bOpen = mk('open PRs'),
        bMerged = mk('merged'),
        bStage = mk('Stage 1');
      bStage.textContent = 'not accepted';
      bStage.classList.add('txt');
      c.appendChild(f);
      c.appendChild(h('p', 'stamp-line', ''));
      app.appendChild(c);
      const upd = () => {
        bOpen.textContent = live.nOpen;
        bMerged.textContent = live.nMerged;
        $('.stamp-line', c).textContent = live.stamp;
      };
      upd();
      liveHooks.push(upd);
    }
    if (id === 'shed') {
      const cb = h('div', 'chalkboard');
      const a = h('div'),
        b = h('div');
      a.append(h('b', '', 'MERGED'), h('div', 'tl'));
      b.append(h('b', '', 'OPEN'), h('div', 'tl'));
      cb.append(a, b, h('div', 'cm', 'Stage 1: not accepted'));
      el.appendChild(cb);
      const upd = () => {
        const ta = $('.tl', a),
          tb = $('.tl', b);
        ta.replaceChildren(tallyEl(live.nMerged));
        ta.classList.toggle('none', !live.nMerged);
        tb.className = 'tl none';
        tb.textContent = live.nOpen ? '' : 'none';
        if (live.nOpen) {
          tb.className = 'tl';
          tb.replaceChildren(tallyEl(live.nOpen));
        }
      };
      upd();
      liveHooks.push(upd);
    }
    if (id === 'loft') {
      WL.tags.forEach((t, k) => {
        const b = h('button', 'hot ltag', null, {
          type: 'button',
          'aria-label': `Lift the tag: ${t.t} (fictional sample)`,
        });
        b.dataset.tag = t.id;
        b.dataset.k = `loft:${t.id}`;
        b.style.left = `${TAGPOS[k][0]}%`;
        b.style.top = `${TAGPOS[k][1]}%`;
        const lb = h('span', 'lbl', t.t);
        lb.appendChild(h('small', '', 'fictional sample'));
        b.appendChild(lb);
        if (prog.seen[b.dataset.k]) b.classList.add('seen');
        el.appendChild(b);
      });
    }
    if (id === 'lamp') {
      WL.notices.forEach((n, k) => {
        const b = h('button', 'hot notice', null, {
          type: 'button',
          'aria-label': `Tear down the notice: ${n.title} (${n.verdict})`,
        });
        b.dataset.nid = n.id;
        b.style.left = `${NOTICEPOS[k][0]}%`;
        b.style.top = `${NOTICEPOS[k][1]}%`;
        const lb = h('span', 'lbl', n.title.length > 34 ? `${n.title.slice(0, 32)}…` : n.title);
        lb.appendChild(h('small', '', n.verdict));
        b.appendChild(lb);
        if (prog.torn[n.id]) b.classList.add('torn');
        el.appendChild(b);
      });
      const tc = h('div', 'torn-count');
      el.appendChild(tc);
      const upd = () => {
        const c = Object.keys(prog.torn).length;
        tc.textContent = c ? `${c} of ${WL.notices.length} torn down` : `${WL.notices.length} notices pinned`;
      };
      upd();
      liveHooks.push(upd);
      el._tornUpdate = upd;
    }
  }

  function layout() {
    metrics();
    const total = vw + (N - 1) * S;
    pier.style.width = `${total + vw}px`;
    stopEls.forEach((el, i) => {
      const r = geo.rects[i];
      el.style.left = `${stopX(i) - r.Wp / 2 + r.off}px`;
      el.style.top = `${r.top}px`;
      el.style.width = `${r.Wp}px`;
      el.style.height = `${r.Hp}px`;
    });
    target = clamp(target, 0, maxCam());
    cam = clamp(cam, 0, maxCam());
    declutter();
    apply(true);
  }

  /* Hot-spot labels that would overlap: put one above its spot and one below, then nudge sideways if they still touch. */
  function declutter() {
    stopEls.forEach((el) => {
      const hs = [...el.querySelectorAll('.hot:not(.ltag):not(.notice)')].filter((b) =>
        b.querySelector('.lbl'),
      );
      hs.forEach((b) => {
        b.classList.remove('dn');
        b.style.setProperty('--lx', '0px');
      });
      if (hs.length < 2) return;
      hs.sort((a, b) => a.offsetLeft - b.offsetLeft);
      /* a hot spot is centred on its left/top (translate -50%), so its centre is offsetLeft/offsetTop */
      const box = (b) => {
        const l = b.querySelector('.lbl'),
          x = b.offsetLeft + (parseFloat(b.style.getPropertyValue('--lx')) || 0),
          w = l.offsetWidth,
          hgt = l.offsetHeight;
        const top = b.classList.contains('dn')
          ? b.offsetTop + b.offsetHeight / 2 - 4
          : b.offsetTop - b.offsetHeight / 2 - hgt + 4;
        return { l: x - w / 2, r: x + w / 2, t: top, b: top + hgt };
      };
      const hit = (p, q) => p.l < q.r + 6 && q.l < p.r + 6 && p.t < q.b + 4 && q.t < p.b + 4;
      const placed = [];
      hs.forEach((b) => {
        if (placed.some((q) => hit(box(b), q))) {
          b.classList.add('dn');
          let tries = 0;
          while (placed.some((q) => hit(box(b), q)) && tries < 8) {
            b.style.setProperty('--lx', `${++tries * 24}px`);
          }
        }
        placed.push(box(b));
      });
    });
  }

  /* ---------- camera ---------- */
  let cam = 0,
    target = 0,
    dragging = false,
    moved = false,
    suppress = false,
    curIdx = -1;
  let sx = 0,
    scam = 0,
    samples = [];
  const where = $('#where'),
    live_ = $('#live'),
    hint = $('#hint');

  function apply(force) {
    pier.style.transform = `translate3d(${(-cam).toFixed(2)}px,0,0)`;
    window.__wl.cam = cam;
    const idx = clamp(Math.round(cam / S), 0, N - 1);
    if (idx !== curIdx || force) {
      enterStop(idx);
    }
    /* painted-on decoration (the chalkboard) leaves with its stop, matching how the scene fades each stop's subject */
    const pos = cam / S;
    stopEls.forEach((e, i) => {
      e.style.setProperty('--vis', (1 - clamp((Math.abs(pos - i) - 0.3) / 0.25, 0, 1)).toFixed(3));
    });
    if (litDirty) updateLit();
  }
  /* once the walk has settled on a stop, slide any label that reaches under the nav arrows or off the edge back inside */
  let edgeTimer = 0;
  function keepLabelsOnScreen() {
    const el = stopEls[curIdx];
    if (!el) return;
    const pad = 50;
    for (const b of el.querySelectorAll('.hot')) {
      const l = b.querySelector('.lbl');
      if (!l) continue;
      b.style.setProperty('--cx', '0px');
      const q = l.getBoundingClientRect();
      if (q.width === 0) continue;
      let dx = 0;
      if (q.left < pad) dx = pad - q.left;
      else if (q.right > innerWidth - pad) dx = innerWidth - pad - q.right;
      if (dx) b.style.setProperty('--cx', `${Math.round(dx)}px`);
    }
  }
  function enterStop(idx) {
    const first = curIdx === -1;
    curIdx = idx;
    stopEls.forEach((e, i) => {
      e.classList.toggle('cur', i === idx);
    });
    clearTimeout(edgeTimer);
    edgeTimer = setTimeout(keepLabelsOnScreen, 900);
    where.textContent = stops[idx].name;
    live_.textContent = stops[idx].name;
    app.dataset.stop = stops[idx].id;
    const gs = G.stops[stops[idx].id],
      note = $('#plate-note');
    if (note)
      note.textContent = gs.art === 'new' ? 'New concept art · unapproved' : `Approved plate · ${gs.plate}`;
    prog.visited[stops[idx].id] = true;
    save();
    $('#prev').disabled = idx === 0;
    $('#next').disabled = idx === N - 1;
    walkBtns.forEach((b, i) => {
      b.classList.toggle('cur', i === idx);
      b.classList.toggle('done', !!prog.visited[stops[i].id]);
      b.setAttribute('aria-current', i === idx ? 'step' : 'false');
    });
    litDirty = true;
    if (!first) snd.creak();
  }
  window.__wl.jump = (x) => {
    cam = target = clamp(x, 0, maxCam());
    kick();
  };
  function goTo(i) {
    target = clamp(i, 0, N - 1) * S;
    kick();
  }
  function nudge(d) {
    goTo(Math.round(target / S) + d);
  }

  let raf = 0;
  function kick() {
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick() {
    raf = 0;
    if (!dragging) {
      const d = target - cam;
      if (reduced() || Math.abs(d) < 0.3) cam = target;
      else cam += d * 0.13;
    }
    apply();
    if (dragging || Math.abs(target - cam) >= 0.3) raf = requestAnimationFrame(tick);
  }

  stage.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    sx = e.clientX;
    scam = cam;
    moved = false;
    samples = [[performance.now(), e.clientX]];
    stage._pid = e.pointerId;
    stage._down = true;
    moveLantern(e.clientX, e.clientY, true);
  });
  stage.addEventListener('pointermove', (e) => {
    moveLantern(e.clientX, e.clientY, e.pointerType !== 'mouse' ? stage._down : true);
    if (!stage._down || e.pointerId !== stage._pid) return;
    const dx = e.clientX - sx;
    if (!moved && Math.abs(dx) > 9) {
      moved = true;
      dragging = true;
      stage.classList.add('drag');
      try {
        stage.setPointerCapture(e.pointerId);
      } catch (_x) {
        /* ok */
      }
      hint.classList.add('gone');
    }
    if (moved) {
      cam = clamp(scam - dx, -40, maxCam() + 40);
      target = cam;
      samples.push([performance.now(), e.clientX]);
      if (samples.length > 6) samples.shift();
      kick();
    }
  });
  const release = (e) => {
    if (!stage._down) return;
    stage._down = false;
    if (moved) {
      suppress = true;
      setTimeout(() => {
        suppress = false;
      }, 60);
      let v = 0;
      if (samples.length > 1) {
        const a = samples[0],
          b = samples[samples.length - 1];
        v = -(b[1] - a[1]) / Math.max(1, b[0] - a[0]);
      }
      dragging = false;
      stage.classList.remove('drag');
      goTo(Math.round((cam + v * 220) / S));
    }
    if (e && e.pointerType === 'touch') lanternRest(2200);
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener(
    'click',
    (e) => {
      if (suppress) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
  let _wheelAcc = 0,
    wheelT = 0;
  stage.addEventListener(
    'wheel',
    (e) => {
      if (sheetOpen) return;
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      cam = clamp(cam + d, 0, maxCam());
      target = cam;
      hint.classList.add('gone');
      kick();
      clearTimeout(wheelT);
      wheelT = setTimeout(() => goTo(Math.round(cam / S)), 140);
    },
    { passive: false },
  );
  document.addEventListener('keydown', (e) => {
    if (sheetOpen) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') {
      nudge(1);
      e.preventDefault();
    } else if (e.key === 'ArrowLeft') {
      nudge(-1);
      e.preventDefault();
    } else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(N - 1);
  });

  /* ---------- the lantern ---------- */
  let lx = 0,
    ly = 0,
    litDirty = true,
    restT = 0,
    lrad = 150;
  function moveLantern(x, y, follow) {
    if (!follow) return;
    lx = x;
    ly = y;
    clearTimeout(restT);
    app.style.setProperty('--lx', `${x}px`);
    app.style.setProperty('--ly', `${y}px`);
    litDirty = true;
    if (!raf) updateLit();
  }
  function lanternRest(ms) {
    clearTimeout(restT);
    restT = setTimeout(() => {
      moveLantern(vw / 2, vh * 0.6, true);
    }, ms);
  }
  let litT = 0;
  function updateLit() {
    litDirty = false;
    if (litT) return;
    litT = setTimeout(() => {
      litT = 0;
    }, 50);
    const r = lrad * 0.9;
    document.querySelectorAll('.hot, .ltag, .notice:not(.torn)').forEach((n) => {
      const b = n.getBoundingClientRect();
      const on =
        b.right > -50 &&
        b.left < vw + 50 &&
        Math.hypot(b.left + b.width / 2 - lx, b.top + b.height / 2 - ly) < r;
      n.classList.toggle('lit', on);
    });
  }

  /* ---------- walk bar ---------- */
  const walkEl = $('#walk');
  const walkBtns = [];
  stops.forEach((s, i) => {
    const b = h('button', '', null, { type: 'button', 'aria-label': `Walk to: ${s.name}` });
    b.append(h('i'), h('span', '', s.short));
    b.addEventListener('click', () => goTo(i));
    walkEl.appendChild(b);
    walkBtns.push(b);
  });
  $('#prev').addEventListener('click', () => nudge(-1));
  $('#next').addEventListener('click', () => nudge(1));

  /* ---------- sound (off until asked) ---------- */
  const snd = (() => {
    let ctx = null,
      on = false,
      master = null,
      noiseBuf = null,
      statGain = null,
      gullT = 0,
      waterG = null;
    const mkNoise = (c) => {
      const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate),
        d = b.getChannelData(0);
      let l = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        l = (l + 0.02 * w) / 1.02;
        d[i] = l * 3.5;
      }
      return b;
    };
    function init() {
      if (ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      noiseBuf = mkNoise(ctx);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 520;
      waterG = ctx.createGain();
      waterG.gain.value = 0.5;
      src.connect(lp);
      lp.connect(waterG);
      waterG.connect(master);
      src.start();
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const lg = ctx.createGain();
      lg.gain.value = 0.28;
      lfo.connect(lg);
      lg.connect(waterG.gain);
      lfo.start();
    }
    function burst(freq, dur, vol, type) {
      if (!on || !ctx) return;
      const t = ctx.currentTime,
        s = ctx.createBufferSource();
      s.buffer = noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = type || 'bandpass';
      f.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      s.connect(f);
      f.connect(g);
      g.connect(master);
      s.start(t, Math.random());
      s.stop(t + dur + 0.05);
    }
    function tone(f0, f1, dur, vol, type) {
      if (!on || !ctx) return;
      const t = ctx.currentTime,
        o = ctx.createOscillator();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    function gull() {
      if (!on) return;
      tone(1500, 900, 0.32, 0.05, 'triangle');
      setTimeout(() => tone(1650, 1000, 0.28, 0.04, 'triangle'), 260);
      gullT = setTimeout(gull, 14000 + Math.random() * 14000);
    }
    return {
      get on() {
        return on;
      },
      toggle() {
        init();
        if (!ctx) return false;
        on = !on;
        if (on) {
          ctx.resume?.();
          master.gain.cancelScheduledValues(0);
          master.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 1.2);
          gullT = setTimeout(gull, 6000);
        } else {
          master.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
          clearTimeout(gullT);
          this.setStatic(0);
        }
        return on;
      },
      tick() {
        burst(2600, 0.05, 0.18);
      },
      creak() {
        tone(180, 150, 0.22, 0.03, 'sawtooth');
        burst(700, 0.18, 0.05);
      },
      knock() {
        tone(120, 60, 0.22, 0.4);
        burst(300, 0.08, 0.2);
      },
      rap() {
        tone(190, 70, 0.3, 0.45);
        burst(900, 0.1, 0.22);
      },
      tear() {
        burst(4200, 0.22, 0.2, 'highpass');
      },
      drawer() {
        burst(500, 0.35, 0.12, 'lowpass');
        tone(90, 70, 0.3, 0.12);
      },
      setStatic(level) {
        if (!ctx) return;
        if (!statGain) {
          const s = ctx.createBufferSource();
          s.buffer = noiseBuf;
          s.loop = true;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1900;
          bp.Q.value = 0.6;
          statGain = ctx.createGain();
          statGain.gain.value = 0;
          s.connect(bp);
          bp.connect(statGain);
          statGain.connect(master);
          s.start();
        }
        statGain.gain.linearRampToValueAtTime(on ? level * 0.55 : 0, ctx.currentTime + 0.08);
      },
    };
  })();
  const bSound = $('#btn-sound');
  bSound.addEventListener('click', () => {
    const on = snd.toggle();
    bSound.setAttribute('aria-pressed', on ? 'true' : 'false');
    bSound.setAttribute('aria-label', on ? 'Sound on. Turn sound off' : 'Sound off. Turn sound on');
    live_.textContent = on ? 'Sound on' : 'Sound off';
  });
  $('#btn-theme').addEventListener('click', () => {
    const t = root.dataset.theme === 'light' ? 'dark' : 'light';
    setTheme(t, true);
    live_.textContent = t === 'light' ? 'First light' : 'Blue hour';
  });

  /* ---------- sheet ---------- */
  const sheet = $('#sheet'),
    scrim = $('#scrim'),
    sBody = $('#sheet-body'),
    sTitle = $('#sheet-title'),
    sX = $('#sheet-x');
  let sheetOpen = false,
    lastFocus = null,
    cleanup = null,
    refresher = null;
  const inertEls = () => [stage, $('#hud'), walkEl, $('#prev'), $('#next'), $('#hint')];
  function openSheet(skin, title, builder) {
    if (sheetOpen) closeSheet(true);
    lastFocus = document.activeElement;
    sheetOpen = true;
    sheet.dataset.skin = skin;
    sTitle.textContent = title;
    sBody.replaceChildren();
    sBody.scrollTop = 0;
    cleanup = null;
    refresher = null;
    builder(sBody);
    sheet.hidden = false;
    scrim.hidden = false;
    inertEls().forEach((e) => {
      if (e) e.inert = true;
    });
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        sheet.classList.add('on');
        scrim.classList.add('on');
      }),
    );
    setTimeout(() => sX.focus({ preventScroll: true }), 60);
    hint.classList.add('gone');
  }
  function closeSheet(quick) {
    if (!sheetOpen) return;
    sheetOpen = false;
    if (cleanup) {
      try {
        cleanup();
      } catch (_e) {
        /* ok */
      }
      cleanup = null;
    }
    refresher = null;
    sheet.classList.remove('on');
    scrim.classList.remove('on');
    inertEls().forEach((e) => {
      if (e) e.inert = false;
    });
    const done = () => {
      if (!sheetOpen) {
        sheet.hidden = true;
        scrim.hidden = true;
      }
    };
    if (quick || reduced()) done();
    else setTimeout(done, 460);
    if (lastFocus?.focus)
      try {
        lastFocus.focus({ preventScroll: true });
      } catch (_e) {
        /* ok */
      }
    litDirty = true;
    updateLit();
  }
  sX.addEventListener('click', () => closeSheet());
  scrim.addEventListener('click', () => closeSheet());
  document.addEventListener('keydown', (e) => {
    if (!sheetOpen) return;
    if (e.key === 'Escape') {
      closeSheet();
      return;
    }
    if (e.key === 'Tab') {
      const f = [
        ...sheet.querySelectorAll("button, [href], input, summary, [tabindex]:not([tabindex='-1'])"),
      ].filter((n) => !n.disabled && n.offsetParent !== null);
      if (!f.length) return;
      const a = f[0],
        z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) {
        z.focus();
        e.preventDefault();
      } else if (!e.shiftKey && document.activeElement === z) {
        a.focus();
        e.preventDefault();
      }
    }
  });
  liveHooks.push(() => {
    if (sheetOpen && refresher) refresher();
  });

  /* a pointer-drag helper for dials and sliders */
  function dragX(node, fn) {
    node.addEventListener('pointerdown', (e) => {
      node.setPointerCapture(e.pointerId);
      node._d = true;
      fn(e, true);
      e.preventDefault();
    });
    node.addEventListener('pointermove', (e) => {
      if (node._d) fn(e, false);
    });
    const up = () => {
      node._d = false;
    };
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
  }

  /* ---------- hot-spot dispatch ---------- */
  function mark(btn) {
    if (btn?.dataset.k) {
      prog.seen[btn.dataset.k] = true;
      btn.classList.add('seen');
      save();
    }
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest?.('.hot, .ltag, .notice');
    if (!t || sheetOpen) return;
    if (t.classList.contains('ltag')) {
      mark(t);
      openLoft(t.dataset.tag);
    } else if (t.classList.contains('notice')) {
      tearNotice(t.dataset.nid);
    } else if (t.classList.contains('hot')) {
      mark(t);
      const a = t.dataset.act;
      ({
        dock: openDock,
        radio: openRadio,
        shed: openShed,
        gauge: () => openBoiler(false),
        valves: () => openBoiler(true),
        drawer: openDrawer,
        end: openEnd,
      })[a]();
    }
  });

  /* ============ the close-ups ============ */

  /* -- landing: the dock board (live fields) -- */
  function openDock() {
    openSheet('paper', 'The dock board', (b) => {
      const render = () => {
        b.replaceChildren();
        add(b, h('p', 'kick', live.stamp));
        const f = h('div', 'facts');
        [
          [live.nOpen, 'open PRs'],
          [live.nMerged, 'merged'],
        ].forEach(([n, l]) => {
          const d = h('div', 'fact');
          d.append(h('b', '', String(n)), h('span', '', l));
          f.appendChild(d);
        });
        const d3 = h('div', 'fact');
        d3.append(h('b', '', 'No'), h('span', '', 'Stage 1 accepted'));
        f.appendChild(d3);
        b.appendChild(f);
        const db_ = h('div', 'dockboard');
        db_.appendChild(h('p', '', live.dock));
        db_.appendChild(h('p', 'kick', 'Landed'));
        const ul = h('ul');
        for (const x of live.landed) ul.appendChild(h('li', '', x));
        db_.appendChild(ul);
        b.appendChild(db_);
        const lk = h('p', 'fine');
        WL.links.forEach(([t, u], k) => {
          if (k) lk.appendChild(document.createTextNode(' · '));
          const a = h('a', '', t, { href: u, target: '_blank', rel: 'noopener' });
          lk.appendChild(a);
        });
        b.appendChild(lk);
        b.appendChild(
          h(
            'p',
            'fine',
            'This board only reads the shared bay report. It never writes to it. Nothing here is a release decision: a live game release is a separate call.',
          ),
        );
      };
      render();
      refresher = render;
    });
  }

  /* -- hut: the radio (tune through the log) -- */
  function openRadio() {
    openSheet('radio', 'Harbourmaster’s radio', (b) => {
      let v = 50,
        shown = '',
        st = [],
        lastSay = 0;
      const radio = h('div', 'radio');
      const win = h('div', 'dialwin', null, {
        role: 'slider',
        tabindex: '0',
        'aria-label': 'Radio dial. Left and right arrows tune to the next bulletin',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
      });
      const scale = h('div', 'scale'),
        needle = h('div', 'needle');
      win.append(scale, needle);
      const row = h('div', 'radio-row');
      const kw = h('div', 'knob-wrap');
      const knob = h('button', 'knob', null, { type: 'button', 'aria-label': 'Tuning knob. Drag sideways' });
      kw.appendChild(knob);
      const meter = h('div', 'meter');
      const lab = h('div', 'lab');
      const ch = h('span', '', 'CH --'),
        sg = h('span', '', 'SIGNAL');
      lab.append(ch, sg);
      const bars = h('div', 'bars');
      for (let k = 0; k < 14; k++) bars.appendChild(h('i'));
      meter.append(lab, bars);
      const stp = h('div', 'stepper');
      const bL = h('button', 'btn', '‹', { type: 'button', 'aria-label': 'Previous bulletin' }),
        bR = h('button', 'btn', '›', { type: 'button', 'aria-label': 'Next bulletin' });
      stp.append(bL, bR);
      row.append(kw, meter, stp);
      radio.append(win, row);
      const paper = h('div', 'logpaper');
      const tl = h('div', 't');
      const tA = h('span', '', ''),
        tB = h('span', '', 'RADIO LOG');
      tl.append(tA, tB);
      const msg = h('div', 'msg');
      const noise = h('div', 'noise');
      paper.append(tl, msg, noise);
      const fine = h('p', 'fine');
      b.append(
        radio,
        paper,
        fine,
        h('p', 'fine', 'Drag the dial, turn the knob, or use the arrows. Between stations it is only hiss.'),
      );
      const build_ = () => {
        st = live.log.slice().reverse(); // oldest on the left
        fine.textContent = `Tonight’s log holds ${st.length} bulletins. ${live.stamp}.`;
        for (const n of scale.querySelectorAll('.st')) n.remove();
        st.forEach((_, i) => {
          const m = h('i', 'st');
          m.style.left = `${pos(i)}%`;
          scale.appendChild(m);
        });
        win.setAttribute('aria-valuemax', String(st.length - 1));
        setV(v);
      };
      const pos = (i) => (st.length === 1 ? 50 : 9 + i * (82 / (st.length - 1)));
      const hash = (a, c) => {
        const x = Math.sin(a * 12.9898 + c * 78.233) * 43758.5453;
        return x - Math.floor(x);
      };
      function setV(nv, quiet) {
        v = clamp(nv, 0, 100);
        let bi = 0,
          bd = 1e9;
        st.forEach((_, i) => {
          const d = Math.abs(pos(i) - v);
          if (d < bd) {
            bd = d;
            bi = i;
          }
        });
        const spacing = st.length > 1 ? 82 / (st.length - 1) : 40,
          sig = clamp(1 - bd / (spacing * 0.42), 0, 1);
        needle.style.left = `${v}%`;
        kw.style.setProperty('--rot', `${v * 4.2}deg`);
        bars.querySelectorAll('i').forEach((n, k) => {
          n.classList.toggle('on', k < Math.round(sig * 14));
        });
        noise.style.opacity = String(clamp((1 - sig) * 0.9, 0, 0.9));
        snd.setStatic(1 - sig);
        const rec = st[bi];
        ch.textContent = `CH ${String(bi + 1).padStart(2, '0')} / ${String(st.length).padStart(2, '0')}`;
        if (sig < 0.06) {
          tA.textContent = '--:--';
          msg.textContent = '⁓ ⁓ ⁓  hiss  ⁓ ⁓ ⁓';
          win.setAttribute('aria-valuetext', 'Between stations, only hiss');
        } else {
          tA.textContent = rec[0] || '—';
          const clarity = clamp(sig * 1.3, 0, 1),
            seed = Math.floor(v * 2.2);
          msg.textContent = [...rec[1]]
            .map((c, k) =>
              c === ' ' || hash(k, seed + bi) < clarity ? c : '▒░▓#%/|+'[Math.floor(hash(k + 9, seed) * 8)],
            )
            .join('');
          if (sig > 0.92) {
            const sayKey = `${bi}:${rec[1]}`;
            if (sayKey !== shown) {
              shown = sayKey;
              win.setAttribute('aria-valuetext', `Bulletin ${bi + 1} at ${rec[0]}: ${rec[1]}`);
              if (!quiet) snd.tick();
            }
          }
        }
        void lastSay;
      }
      const toStation = (d) => {
        let bi = 0,
          bd = 1e9;
        st.forEach((_, i) => {
          const dd = Math.abs(pos(i) - v);
          if (dd < bd) {
            bd = dd;
            bi = i;
          }
        });
        let to = bi;
        if (bd < 1.5) to = clamp(bi + d, 0, st.length - 1);
        else if (d > 0) {
          to = st.findIndex((_, i) => pos(i) > v);
          if (to < 0) to = st.length - 1;
        } else {
          to = -1;
          st.forEach((_, i) => {
            if (pos(i) < v) to = i;
          });
          if (to < 0) to = 0;
        }
        setV(pos(to));
      };
      dragX(win, (e) => {
        const r = win.getBoundingClientRect();
        setV(((e.clientX - r.left) / r.width) * 100);
      });
      let kx = 0,
        kv = 0;
      knob.addEventListener('pointerdown', (e) => {
        knob.setPointerCapture(e.pointerId);
        knob._d = true;
        kx = e.clientX;
        kv = v;
        e.preventDefault();
      });
      knob.addEventListener('pointermove', (e) => {
        if (knob._d) setV(kv + (e.clientX - kx) * 0.35);
      });
      knob.addEventListener('pointerup', () => {
        knob._d = false;
      });
      win.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') {
          toStation(1);
          e.preventDefault();
        } else if (e.key === 'ArrowLeft') {
          toStation(-1);
          e.preventDefault();
        }
      });
      bL.addEventListener('click', () => toStation(-1));
      bR.addEventListener('click', () => toStation(1));
      knob.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') {
          setV(v + 3);
          e.preventDefault();
        } else if (e.key === 'ArrowLeft') {
          setV(v - 3);
          e.preventDefault();
        }
      });
      build_();
      refresher = build_;
      cleanup = () => snd.setStatic(0);
      /* say the tuned bulletin to screen readers once settled */
      let lastSaid = '';
      const saySt = setInterval(() => {
        const t = win.getAttribute('aria-valuetext');
        if (t && /^Bulletin/.test(t) && t !== lastSaid) {
          lastSaid = t;
          $('#live').textContent = t;
        }
      }, 900);
      const old = cleanup;
      cleanup = () => {
        clearInterval(saySt);
        old();
      };
    });
  }

  /* -- shed: tally + chits + slate -- */
  function openShed() {
    openSheet('slate', 'The tally shed', (b) => {
      const tr = h('div', 'tallyrow');
      const tm = h('div', 'tallybox'),
        to = h('div', 'tallybox');
      tm.append(h('b', '', 'Merged'), h('div', 'tl'));
      to.append(h('b', '', 'Open'), h('div', 'tl'));
      tr.append(tm, to);
      b.appendChild(tr);
      const updTally = () => {
        const a = $('.tl', tm),
          c = $('.tl', to);
        a.replaceChildren(tallyEl(live.nMerged));
        a.className = `tl${live.nMerged ? '' : ' none'}`;
        if (!live.nMerged) a.textContent = 'none';
        c.replaceChildren();
        c.className = `tl${live.nOpen ? '' : ' none'}`;
        if (live.nOpen) c.appendChild(tallyEl(live.nOpen));
        else c.textContent = 'none';
      };
      b.appendChild(
        h(
          'p',
          'fine',
          'Flip a chit to read what stands behind the number. Chalk tick = done and proven; diamond = decided; half-moon = partly there; ? = unconfirmed; cross = on hold.',
        ),
      );
      const rail = h('div', 'rail');
      const chitEls = {};
      let lastG = null,
        gi = null;
      WL.chits.forEach((c) => {
        if (c.group !== lastG) {
          lastG = c.group;
          const g = h('div', 'rgroup');
          g.appendChild(h('div', 'gl', c.group));
          gi = h('div', 'gi');
          g.appendChild(gi);
          rail.appendChild(g);
        }
        const btn = h('button', `chit${prog.flipped[c.id] ? ' flip' : ''}`, null, {
          type: 'button',
          'aria-label': `${c.tag}: ${c.title}. ${c.state}`,
        });
        const inn = h('span', 'in');
        const f = h('span', 'f');
        f.append(
          document.createTextNode(c.tag),
          h('small', '', c.group === 'Work packages' ? 'package' : c.group === 'PRs' ? 'PR' : 'brief'),
        );
        const bk = h('span', 'b');
        bk.append(h('em', '', c.mark), h('small', '', c.state));
        inn.append(f, bk);
        btn.appendChild(inn);
        btn.addEventListener('click', () => {
          btn.classList.add('flip');
          prog.flipped[c.id] = true;
          save();
          show(c);
          snd.tick();
        });
        gi.appendChild(btn);
        chitEls[c.id] = btn;
      });
      b.appendChild(rail);
      const det = h('div', 'slate-detail');
      det.setAttribute('aria-live', 'polite');
      b.appendChild(det);
      const show = (c) => {
        for (const n of Object.values(chitEls)) n.classList.remove('sel');
        chitEls[c.id].classList.add('sel');
        det.replaceChildren();
        let w = 0;
        const ln = (n) => {
          n.classList.add('ln');
          n.style.setProperty('--wl', `${w}s`);
          w += 0.5;
          return n;
        };
        det.appendChild(ln(h('h3', '', `${c.tag} · ${c.title}`)));
        det.appendChild(ln(h('div', 'st', `${c.mark}  ${c.state}`)));
        if (c.issues) det.appendChild(h('div', 'iss', c.issues));
        c.body.forEach((t) => {
          const p = h('p', '', t);
          det.appendChild(ln(p));
        });
        const ims = [c.img, c.img2].filter(Boolean);
        if (ims.length) {
          const pr = h('div', 'pair');
          for (const n of ims) pr.appendChild(img(n, `Pilot capture for ${c.tag}`));
          det.appendChild(pr);
          det.appendChild(
            h('p', 'fine', 'Software-renderer captures: they show the look, not phone frame rate.'),
          );
        }
        det.scrollIntoView?.({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
      };
      det.appendChild(h('p', '', 'Flip a chit. The slate writes what it says.'));
      b.appendChild(h('h3', 'chalk', 'What counts as signed off'));
      const so = h('div', 'signoff');
      WL.signedOff.forEach(([t, x]) => {
        const d = h('div');
        d.append(h('b', '', t), h('span', '', x));
        so.appendChild(d);
      });
      b.appendChild(so);
      b.appendChild(
        h(
          'p',
          'fine',
          'One owner per package and one writer per shared file area. Stage evidence lives here; a live game release is a separate decision.',
        ),
      );
      updTally();
      refresher = updTally;
    });
  }

  /* -- boiler: the Stage 1 gauge -- */
  function openBoiler(valves) {
    openSheet('iron', 'Boiler room · Stage 1', (b) => {
      const R = 138,
        cx = 180,
        cy = 190;
      const pt = (f, r) => {
        const a = Math.PI * (1 - f);
        return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
      };
      const arc = (f0, f1, r) => {
        const [x0, y0] = pt(f0, r),
          [x1, y1] = pt(f1, r);
        return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
      };
      const LINE = 0.72,
        REST = 0.56;
      const [lx0, ly0] = pt(LINE, R - 26),
        [lx1, ly1] = pt(LINE, R + 14),
        [lt, lty] = pt(LINE, R + 28);
      const ticks = Array.from({ length: 21 }, (_, k) => {
        const [a, bb] = pt(k / 20, R - 6),
          [c, d] = pt(k / 20, R - (k % 5 === 0 ? 20 : 13));
        return `<path d="M${a.toFixed(1)} ${bb.toFixed(1)}L${c.toFixed(1)} ${d.toFixed(1)}" stroke="#2a1e12" stroke-width="${k % 5 === 0 ? 2.6 : 1.4}"/>`;
      }).join('');
      const rot = (REST - 0.5) * 180;
      const gbtn = h('button', 'gauge', null, {
        type: 'button',
        'aria-label': 'Rap the gauge. The needle stays below the real-iPhone line',
      });
      gbtn.innerHTML = `<svg viewBox="0 0 360 250" role="img" aria-label="Stage 1 gauge. The needle rests in the emulated zone, below the red real-iPhone line."><defs><radialGradient id="gf" cx=".5" cy=".6" r=".7"><stop offset="0" stop-color="#f3ead0"/><stop offset="1" stop-color="#cdbd92"/></radialGradient></defs>
        <path d="M${cx - R - 34} ${cy}A${R + 34} ${R + 34} 0 0 1 ${cx + R + 34} ${cy}Z" fill="url(#gBr)"/><path d="M${cx - R - 22} ${cy}A${R + 22} ${R + 22} 0 0 1 ${cx + R + 22} ${cy}Z" fill="#1b1612"/><rect x="${cx - R - 34}" y="${cy}" width="${2 * R + 68}" height="58" rx="6" fill="#1b1612" stroke="url(#gBr)" stroke-width="4"/><path d="M${cx - R - 14} ${cy}A${R + 14} ${R + 14} 0 0 1 ${cx + R + 14} ${cy}Z" fill="url(#gf)"/>
        <path d="${arc(0, 0.3, R - 10)}" stroke="#8d8a82" stroke-width="14" fill="none"/><path d="${arc(0.3, LINE, R - 10)}" stroke="#d29636" stroke-width="14" fill="none"/><path d="${arc(LINE, 1, R - 10)}" stroke="#4a8a68" stroke-width="14" fill="none"/>
        ${ticks}<path d="M${lx0.toFixed(1)} ${ly0.toFixed(1)}L${lx1.toFixed(1)} ${ly1.toFixed(1)}" stroke="#c4452d" stroke-width="5"/>
        <text x="${lt.toFixed(1)}" y="${(lty - 2).toFixed(1)}" font-family="Special Elite, monospace" font-size="11" fill="#ffb3a3" text-anchor="start">REAL iPHONE</text>
        <text x="${cx - 100}" y="${cy - 28}" font-family="Special Elite, monospace" font-size="11" fill="#2a1e12" text-anchor="middle">NO EVIDENCE</text><text x="${cx - 10}" y="${cy - 84}" font-family="Special Elite, monospace" font-size="11" fill="#2a1e12" text-anchor="middle">EMULATED</text>
        <g class="needle-g" style="--na:${rot}deg"><path d="M${cx - 5} ${cy}L${cx} ${cy - R + 10}L${cx + 5} ${cy}Z" fill="#1b1612"/></g><circle cx="${cx}" cy="${cy}" r="11" fill="url(#gBr)" stroke="#1b1612" stroke-width="3"/>
        <text x="${cx}" y="${cy + 40}" text-anchor="middle" font-family="Fraunces, serif" font-weight="700" font-size="17" fill="#e9dfc3">STAGE 1 · ESTABLISH THE VIEW</text></svg>`;
      const wrap = h('div', 'gaugebox');
      wrap.appendChild(gbtn);
      b.appendChild(wrap);
      const ng = $('.needle-g', gbtn);
      const pl = h('div', 'plate');
      const pt_ = h('h3'),
        pb = h('p'),
        pc = h('p', 'fine');
      pl.append(pt_, pb, pc);
      let ri = -1;
      const rap = () => {
        ri = (ri + 1) % WL.raps.length;
        const r = WL.raps[ri];
        ng.classList.remove('rap');
        void ng.getBoundingClientRect();
        if (!reduced()) ng.classList.add('rap');
        snd.rap();
        pt_.textContent = r.t;
        pb.textContent = r.b;
        pc.textContent = `Rap ${ri + 1} of ${WL.raps.length}. The needle falls back below the line: no real-iPhone measurement exists yet.`;
      };
      gbtn.addEventListener('click', rap);
      const rbtn = h('button', 'btn', 'Rap the gauge', { type: 'button' });
      rbtn.addEventListener('click', rap);
      b.append(h('div', 'btnrow'), pl);
      $('.btnrow', b).appendChild(rbtn);
      b.appendChild(
        h(
          'p',
          'fine',
          'Stage 1 is current and not accepted. The needle may cross the red line only on a real-iPhone measurement; it can’t be nudged by emulation. Its resting spot is illustrative, because no handset reading exists.',
        ),
      );
      /* stage valves */
      b.appendChild(
        h('h3', '', 'The five stage valves', { style: 'font:700 19px var(--disp);margin-bottom:0' }),
      );
      const vrow = h('div', 'valves');
      const sp = h('div', 'plate');
      const sh = h('h3'),
        sb = h('p');
      sp.append(sh, sb);
      const vb = [];
      WL.stages.forEach((s, k) => {
        const v = h('button', 'valve', null, { type: 'button', 'aria-label': `Stage ${s.n}: ${s.name}` });
        v.innerHTML =
          '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="none" stroke="#a2502f" stroke-width="5"/><path d="M20 4v32M4 20h32" stroke="#a2502f" stroke-width="3.5"/><circle cx="20" cy="20" r="4" fill="#1b1612"/></svg>';
        v.appendChild(h('small', '', `Stage ${s.n}`));
        v.addEventListener('click', () => {
          for (const x of vb) x.classList.remove('sel', 'on');
          v.classList.add('sel', 'on');
          v.style.setProperty('--vr', `${90 + k * 40}deg`);
          sh.textContent = `Stage ${s.n} · ${s.name}${s.cur ? ' · current' : ''}`;
          sb.textContent = s.text;
          snd.creak();
        });
        vrow.appendChild(v);
        vb.push(v);
      });
      b.append(vrow, sp);
      vb[0].click();
      if (valves)
        setTimeout(
          () => vrow.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' }),
          500,
        );
      else rap();
    });
  }

  /* -- chart drawer -- */
  function openDrawer() {
    snd.drawer();
    openSheet('wood', 'The chart drawer', (b) => {
      b.appendChild(h('p', '', WL.drawerNote));
      const chips = h('div', 'chips', null, { role: 'group', 'aria-label': 'Plate groups' });
      const cards = h('div', 'cards', null, { tabindex: '0', 'aria-label': 'Plates. Swipe sideways' });
      const cnt = h('p', 'fine');
      let cur = 'All';
      const statCls = (s) =>
        /^Approved/.test(s) ? 'ok' : /Proposed/.test(s) ? 'no' : /Direction/.test(s) ? 'q' : 'mid';
      const draw = () => {
        cards.replaceChildren();
        const list = WL.plates.filter((p) => cur === 'All' || p.g === cur);
        list.forEach((p, k) => {
          const c = h('article', 'pcard');
          c.style.setProperty('--r', `${(((k * 29) % 5) - 2) * 0.35}deg`);
          c.style.animationDelay = `${Math.min(k, 4) * 0.06}s`;
          c.appendChild(img(p.id, `Painting: ${p.t}`));
          c.appendChild(h('h3', '', p.t));
          const row = h('div', 'row');
          row.appendChild(h('span', `stamp ${statCls(p.s)}`, p.s.split(' · ')[0]));
          if (p.s.indexOf(' · ') > 0)
            row.appendChild(h('span', 'fine', p.s.split(' · ').slice(1).join(' · ')));
          c.appendChild(row);
          c.appendChild(h('p', '', p.c));
          cards.appendChild(c);
        });
        cards.scrollLeft = 0;
        cnt.textContent = `${list.length} plate${list.length === 1 ? '' : 's'}${cur === 'All' ? '' : ` · ${cur}`}. Swipe to pull the next one out.`;
      };
      ['All'].concat(WL.groups).forEach((g) => {
        const bt = h('button', 'btn', g, { type: 'button', 'aria-pressed': g === cur ? 'true' : 'false' });
        bt.addEventListener('click', () => {
          cur = g;
          chips.querySelectorAll('.btn').forEach((x) => {
            x.setAttribute('aria-pressed', x === bt ? 'true' : 'false');
          });
          draw();
          snd.tick();
        });
        chips.appendChild(bt);
      });
      b.append(chips, cards, cnt);
      const d = h('details', 'd');
      d.append(h('summary', '', 'Designer handoff'), h('p', '', WL.handoffNotes));
      b.appendChild(d);
      draw();
    });
  }

  /* -- net loft: samples (all fictional) -- */
  function openLoft(id) {
    const tg = WL.tags.find((t) => t.id === id) || WL.tags[0];
    openSheet('net', `Net loft · ${tg.t}`, (b) => {
      add(b, h('span', 'fict', 'Fictional sample'), h('p', '', tg.c));
      if (id === 'catch') {
        let bi = 0;
        const sel = h('div', 'btnrow', null, { role: 'group', 'aria-label': 'Score band' });
        const body = h('div', 'sample');
        const draw = () => {
          const d = WL.bands[bi];
          body.replaceChildren();
          const fr = h('div', 'fishrow');
          fr.appendChild(img(d.img, `Painted fish for the ${d.label} band`));
          const dp = h('div', 'dispatch');
          add(
            dp,
            h('p', 'kick', `${d.from} · wet dispatch`),
            h('h3', '', d.role),
            h('div', 'co', d.co),
            h('p', 'q', d.line),
          );
          fr.appendChild(dp);
          body.appendChild(fr);
          const open = h('button', 'btn', 'Open in the Logbook', {
            type: 'button',
            'aria-expanded': 'false',
          });
          body.appendChild(open);
          const lg = h('div', 'ledger');
          lg.hidden = true;
          add(
            lg,
            h('h4', '', 'What you’d do'),
            h('p', '', d.doThis),
            h('h4', '', `In the margin · ${d.margin[0]}`),
            h('p', '', d.margin[1]),
            h('h4', '', 'Ask at the pier'),
            h('p', '', d.ask),
            h('h4', '', 'For the letter'),
            h('p', '', d.letter),
            h('p', 'fine', 'Pay, location and work arrangement aren’t stated in this sample.'),
          );
          body.appendChild(lg);
          open.addEventListener('click', () => {
            lg.hidden = !lg.hidden;
            open.setAttribute('aria-expanded', String(!lg.hidden));
            open.textContent = lg.hidden ? 'Open in the Logbook' : 'Close the Logbook';
            snd.tick();
          });
        };
        WL.bands.forEach((d, k) => {
          const bt = h('button', 'btn', d.label, {
            type: 'button',
            'aria-pressed': k === bi ? 'true' : 'false',
          });
          bt.addEventListener('click', () => {
            bi = k;
            sel.querySelectorAll('.btn').forEach((x, j) => {
              x.setAttribute('aria-pressed', String(j === k));
            });
            draw();
            snd.tick();
          });
          sel.appendChild(bt);
        });
        b.append(sel, body);
        draw();
        b.appendChild(h('p', 'fine', WL.catchNotes));
      } else if (id === 'log') {
        const cr = h('div', 'carousel', null, {
          tabindex: '0',
          'aria-label': 'Ship’s Log art. Swipe sideways',
        });
        [
          [
            'ships-log-layout',
            'The Ship’s Log’s illustrated harbour, stamped controls and parchment entries.',
          ],
          ['ship-art-engineering', 'Layout study before the final catch illustration: engineering.'],
          ['ship-art-support', 'Layout study: support.'],
          ['ship-art-data', 'Layout study: data.'],
          ['ship-art-spare', 'Layout study: spare.'],
        ].forEach(([n, c]) => {
          const f = h('figure');
          f.append(img(n, c), h('figcaption', '', c));
          cr.appendChild(f);
        });
        b.appendChild(cr);
        b.appendChild(
          h(
            'p',
            'fine',
            'Hand-painted catches, short evidence notes in the margin, and a themed letter desk: open a catch, or go straight to Jobs. Demo only; changes stay in the tab.',
          ),
        );
      } else if (id === 'margin') {
        [
          [
            'margin-platform',
            'Platform Engineer · 91: handwritten notes lead with a lab CI strength and a specific draft angle.',
          ],
          [
            'margin-sre',
            'Associate SRE · 75: handwritten notes lead with the on-call gap and a question about day one.',
          ],
        ].forEach(([n, c]) => {
          const f = h('figure');
          f.style.margin = '0';
          f.append(img(n, c, 'samp-img'), h('figcaption', 'fc', c));
          b.appendChild(f);
        });
      } else if (id === 'lamps') {
        let k = 0;
        const tabs = h('div', 'btnrow', null, { role: 'group', 'aria-label': 'Scene' });
        const area = h('div', 'sample');
        const draw = () => {
          const s = WL.lampShots[k];
          area.replaceChildren();
          if (s.b) {
            const cmp = h('div', 'compare');
            cmp.appendChild(img(s.a, 'Before the lighting change'));
            const top = h('div', 'top');
            top.appendChild(img(s.b, 'After the lighting change'));
            cmp.append(top, h('div', 'bar'), h('span', 'tagl', 'BEFORE'), h('span', 'tagr', 'AFTER'));
            const rg = h('input', 'rng', null, {
              type: 'range',
              min: '0',
              max: '100',
              value: '50',
              'aria-label': 'Reveal the after view. 50 percent',
            });
            const set = (v) => {
              cmp.style.setProperty('--cut', `${v}%`);
              rg.setAttribute('aria-label', `Reveal the after view. ${Math.round(100 - v)} percent`);
            };
            rg.addEventListener('input', () => set(+rg.value));
            area.append(cmp, rg);
          } else area.appendChild(img(s.a, s.c, 'samp-img'));
          area.appendChild(h('p', 'fine', s.c));
        };
        WL.lampShots.forEach((s, j) => {
          const bt = h('button', 'btn', s.t, { type: 'button', 'aria-pressed': j === k ? 'true' : 'false' });
          bt.addEventListener('click', () => {
            k = j;
            tabs.querySelectorAll('.btn').forEach((x, m) => {
              x.setAttribute('aria-pressed', String(m === j));
            });
            draw();
          });
          tabs.appendChild(bt);
        });
        b.append(tabs, area);
        draw();
        for (const t of WL.lampProof) b.appendChild(h('p', 'fine', t));
      } else {
        const L = [
          [
            'Captain’s ledger',
            'A sorting table, then the ledger. Evening haul of 18 December: a wet note (Associate SRE, Lantern Quay Labs) is sorted into the ledger with job findings, follow-ups and a private captain’s note that stays out of the letter. Export concept only.',
          ],
          [
            'Harbour log · 03',
            'The ledger layout with the same job findings, follow-ups and captain’s note, kept as the third draft of the book.',
          ],
          [
            'Ship’s log · 04',
            'The haul, follow-ups and captain’s note on the final paper, with and without the art pass.',
          ],
          [
            'Original Logbook',
            'One note at dusk: open Jobs or unfold the catch and both lead to the same role. Requirements carry posting §1 supported by practice log F1, and flag the missing on-call evidence (§2) to leave out of the letter. Only your paragraph is editable; PDF and Word export are unavailable.',
          ],
        ];
        L.forEach(([t, x]) => {
          const l = h('div', 'ledger');
          l.append(h('h4', '', t), h('p', '', x));
          b.appendChild(l);
        });
      }
      b.appendChild(h('p', 'fine', WL.loftFine));
    });
  }

  /* -- lamp post: tear down a notice -- */
  function tearNotice(id) {
    const el = document.querySelector(`.notice[data-nid="${id}"]`);
    if (el) {
      el.classList.add('torn');
      snd.tear();
    }
    prog.torn[id] = true;
    save();
    const st = stopEls[stops.findIndex((s) => s.id === 'lamp')];
    st?._tornUpdate?.();
    openSheet('paper', 'Pinned at the lamp post', (b) => showNotice(b, id));
  }
  function showNotice(b, id) {
    b.replaceChildren();
    const n = WL.notices.find((x) => x.id === id);
    const r = h('article', 'reading');
    const vc =
      n.verdict === 'Adopt' ? 'ok' : n.verdict === 'Benchmark' ? 'mid' : n.verdict === 'Watch' ? 'q' : 'q';
    add(r, h('span', `stamp ${vc}`, n.verdict), h('h3', '', n.title), h('div', 'dt', n.date));
    for (const t of n.p) r.appendChild(h('p', '', t));
    if (n.test) {
      const t = h('div', 'test');
      t.append(h('b', '', 'The small test'), document.createTextNode(n.test));
      r.appendChild(t);
    }
    if (n.defer) r.appendChild(h('p', '', n.defer));
    b.appendChild(r);
    const left = WL.notices.filter((x) => !prog.torn[x.id]).length;
    b.appendChild(
      h(
        'p',
        'kick',
        `${Object.keys(prog.torn).length} of ${WL.notices.length} torn down${left ? ` · ${left} still pinned. Close this and tear another.` : ' · the post is bare.'}`,
      ),
    );
    const lst = h('div', 'torn-list', null, { role: 'group', 'aria-label': 'Notices you have read' });
    WL.notices
      .filter((x) => prog.torn[x.id])
      .forEach((x) => {
        const bt = h('button', '', x.title, {
          type: 'button',
          'aria-current': x.id === id ? 'true' : 'false',
        });
        bt.addEventListener('click', () => {
          showNotice(b, x.id);
          sBody.scrollTop = 0;
        });
        lst.appendChild(bt);
      });
    b.appendChild(lst);
    b.appendChild(h('p', 'fine', WL.researchRule));
  }

  /* -- end of the pier: what is still unproven -- */
  function openEnd() {
    openSheet('rope', 'End of the pier', (b) => {
      const tot = WL.unproven.length;
      const cnt = h('p', 'kick');
      const upd = () => {
        cnt.textContent = `${Object.keys(prog.untied).length} of ${tot} knots untied`;
      };
      add(
        b,
        h(
          'p',
          '',
          'Past this rail nothing is proven. Each knot is something Field Notes could not verify. Untie one to read it.',
        ),
        cnt,
      );
      const wrap = h('div', 'knots');
      WL.unproven.forEach((u, k) => {
        const d = h('div', `knot${prog.untied[k] ? ' open' : ''}`);
        const bt = h('button', '', null, { type: 'button', 'aria-expanded': String(!!prog.untied[k]) });
        bt.innerHTML =
          '<svg viewBox="0 0 36 36"><path d="M4 22Q12 6 18 18T32 14" fill="none" stroke="#c9b583" stroke-width="4" stroke-linecap="round"/><g class="tied"><circle cx="18" cy="18" r="8" fill="#8b7646" stroke="#c9b583" stroke-width="3"/><path d="M13 13l10 10M23 13L13 23" stroke="#14100c" stroke-width="2"/></g></svg>';
        bt.appendChild(h('span', '', u.t));
        const bd = h('div', 'kn-body');
        bd.appendChild(h('p', '', u.b));
        d.append(bt, bd);
        bt.addEventListener('click', () => {
          const o = d.classList.toggle('open');
          bt.setAttribute('aria-expanded', String(o));
          if (o) {
            prog.untied[k] = true;
            save();
            snd.creak();
          }
          upd();
        });
        wrap.appendChild(d);
      });
      b.appendChild(wrap);
      upd();
      b.appendChild(
        h('h3', '', 'What counts as signed off', { style: 'font:700 19px var(--disp);margin-bottom:0' }),
      );
      WL.signedOff.forEach(([t, x]) => {
        const p = h('p', 'rule');
        p.append(h('b', '', `${t}. `), document.createTextNode(x));
        b.appendChild(p);
      });
      b.appendChild(h('p', 'rule', WL.receipt));
      b.appendChild(h('p', 'fine', 'Stage 1 is not accepted. No real-iPhone proof is recorded.'));
    });
  }

  /* ---------- boot ---------- */
  build();
  window.addEventListener('resize', () => {
    layout();
  });
  window.addEventListener('orientationchange', () => setTimeout(layout, 200));
  moveLantern(vw / 2, vh * 0.6, true);
  stage.focus({ preventScroll: true });
  setTimeout(() => hint.classList.add('gone'), 11000);
  connectDb();
  const hs = window.claude?.hot;
  if (hs?.ready)
    hs.ready((d) => {
      if (d && typeof d.t === 'number') {
        target = clamp(d.t, 0, maxCam());
        cam = target;
        apply(true);
      }
    });
  if (hs?.snapshot) hs.snapshot(() => ({ t: target }));
})();
