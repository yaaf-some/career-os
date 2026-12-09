// Prototype: briefing home, one-at-a-time session, status board, accent palette. Synthetic data only.
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const app = $('#app'), nav = $('#nav'), sheet = $('#sheet'), sheetIn = $('#sheet-in'), toast = $('#toast');

  // ---------- Accent palette, kept on this device ----------
  const ACCENTS = [['cobalt', 'Cobalt'], ['violet', 'Ultraviolet'], ['emerald', 'Emerald'], ['tangerine', 'Tangerine'], ['chartreuse', 'Chartreuse'], ['sky', 'Sky'], ['red', 'Red'], ['rose', 'Rose'], ['teal', 'Teal'], ['gold', 'Gold'], ['plum', 'Plum'], ['graphite', 'Graphite']];
  function setAccent(id) {
    const r = document.documentElement.style;
    r.setProperty('--accent', 'var(--' + id + ')');
    r.setProperty('--on-accent', 'var(--' + id + '-on)');
    r.setProperty('--accent-text', 'var(--' + id + '-text)');
    r.setProperty('--accent-tint', 'var(--' + id + '-tint)');
    try { localStorage.setItem('accent', id); } catch (e) { /* private mode */ }
  }
  let saved = 'cobalt';
  try { saved = localStorage.getItem('accent') || 'cobalt'; } catch (e) { /* private mode */ }
  if (!ACCENTS.some((a) => a[0] === saved)) saved = 'cobalt';
  setAccent(saved);

  // ---------- Data ----------
  const O = {
    pe: { role: 'Platform Engineer', co: 'Example Cloud', reqs: [['Linux administration', 'covered', 'Ran the build servers for a student team'], ['Scripting (Bash or Python)', 'covered', 'Wrote the deploy scripts in the capstone'], ['Infrastructure as code', 'covered', 'OpenTofu for this very app'], ['Kubernetes', 'stretch', 'A home-lab cluster, not production'], ['CI/CD pipelines', 'covered', 'GitHub Actions gates on every change'], ['Cloud networking', 'stretch', 'Course work on VPCs'], ['On-call experience', 'missing', '']] },
    se: { role: 'Support Engineer', co: 'Sample Systems', reqs: [['Customer communication', 'covered', 'Two years at a help desk'], ['Troubleshooting', 'covered', 'Tier 1 and 2 tickets'], ['SQL', 'stretch', 'Queries for reports, nothing large'], ['Ticketing tools', 'missing', '']] },
    ce: { role: 'Cloud Engineer', co: 'Fixture Labs' },
    cs: { role: 'Cloud Support', co: 'Mock Networks' }
  };
  const CLAIMS = [['I keep infrastructure in code: this app is deployed by OpenTofu through gated CI.', 'From your facts: infra as code'], ['I have run Linux servers for a student team, including backups and updates.', 'From your facts: Linux'], ['I am comfortable on call and have led incident response.', 'Not in your facts. Remove or rewrite.', true]];

  const S = {
    queue: [
      { kind: 'decide', id: 'pe' },
      { kind: 'decide', id: 'se' },
      { kind: 'send', id: 'ce', conf: [false, false, null] },
      { kind: 'follow', id: 'cs' }
    ],
    pos: 0,
    log: [],
    board: [
      { id: 'pe', state: 'Decide', you: true },
      { id: 'ce', state: 'Send', you: true },
      { id: 'cs', state: 'Nudge', you: true },
      { role: 'Solutions Engineer', co: 'Placeholder Cloud', state: 'Call Thu 10:00' },
      { id: 'se', state: 'Decide', you: true },
      { role: 'Infra Analyst', co: 'Sample Systems', state: 'Closed', closed: true }
    ],
    facts: ['Linux administration', 'Scripting (Bash, Python)', 'Infrastructure as code (OpenTofu)', 'CI/CD (GitHub Actions)', 'Help desk, two years'],
    sources: [['Example job board', 'Daily, 7:00'], ['Company careers pages (12)', 'Daily, 7:00']],
    digest: true
  };
  const role = (x) => x.id ? O[x.id].role : x.role;
  const co = (x) => x.id ? O[x.id].co : x.co;
  const left = () => S.queue.length - S.pos;

  // ---------- Feedback ----------
  function haptic() { try { $('#hap-label').click(); } catch (e) { /* not supported */ } if (navigator.vibrate) navigator.vibrate(12); }
  let toastT;
  function say(t) { toast.textContent = t; toast.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { toast.hidden = true; }, 2400); }
  const CHECK = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const covered = (o) => o.reqs.filter((r) => r[1] === 'covered').length;
  const strip = (o) => '<span class="strip" aria-hidden="true">' + o.reqs.map((r) => '<i data-s="' + r[1] + '"></i>').join('') + '</span>';
  const head = (big) => '<div class="top"><span>' + new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + '</span><button type="button" class="link" data-you>You</button></div><h1 class="big" tabindex="-1">' + big + '</h1>';

  // ---------- Today: the briefing ----------
  function today() {
    const done = (k) => S.queue.findIndex((q) => q.id === k) < S.pos;
    const news = [
      ['Two new openings match', O.pe.role + ' at ' + O.pe.co + ' covers ' + covered(O.pe) + ' of ' + O.pe.reqs.length + '. ' + O.se.role + ' at ' + O.se.co + ' covers ' + covered(O.se) + ' of ' + O.se.reqs.length + '.', !(done('pe') && done('se'))],
      ['Placeholder Cloud replied', 'Call booked for Thursday at 10:00. Prep: two examples of explaining a failure.', true, true],
      ['Mock Networks went quiet', 'Nine days since you applied. A nudge is drafted.', !done('cs')],
      ['Fixture Labs note is ready', 'Three lines to confirm, then send.', !done('ce')]
    ];
    const n = left();
    app.innerHTML = '<main class="screen">' + head(n ? 'Since <em>yesterday.</em>' : 'All <em>clear.</em>')
      + '<ul class="news">' + news.map((x, i) => '<li style="--n:' + i + '" class="' + (x[3] ? 'hot' : x[2] ? 'hot' : 'done') + '"><p class="t">' + x[0] + (x[2] || x[3] ? '' : ', done') + '</p><p class="s">' + x[1] + '</p></li>').join('') + '</ul>'
      + (n ? '<button type="button" class="btn go wide start" data-start>' + (S.pos ? 'Carry on: ' + n + ' left' : 'Start: ' + n + ' things, about two minutes') + '</button>'
        : '<p class="quiet">Nothing else needs you today. Tomorrow starts fresh.</p>')
      + '</main>';
  }

  // ---------- Search: the board ----------
  function search() {
    const you = S.board.filter((b) => b.you && !b.closed), wait = S.board.filter((b) => !b.you && !b.closed), shut = S.board.filter((b) => b.closed);
    const group = (t, rows) => rows.length ? '<div class="gh"><h2>' + t + '</h2><p>' + rows.length + '</p></div><ul>' + rows.map((b) => '<li><button type="button" class="row" data-row="' + S.board.indexOf(b) + '"><div><p class="t">' + esc(role(b)) + '</p><p class="s"><span>' + esc(co(b)) + '</span>' + (b.id && O[b.id].reqs ? strip(O[b.id]) : '') + '</p></div><span class="state' + (b.you ? ' you' : '') + '">' + esc(b.state) + '</span></button></li>').join('') + '</ul>' : '';
    app.innerHTML = '<main class="screen">' + head('Your <em>search.</em>') + '<div class="board">' + group('Needs you', you) + group('Waiting on them', wait) + group('Closed', shut) + '</div></main>';
  }

  // ---------- The session: one thing at a time ----------
  let undoT;
  function session(slide) {
    nav.hidden = true;
    const prog = '<div class="prog" aria-hidden="true">' + S.queue.map((q, k) => '<i class="' + (k < S.pos ? 'on' : k === S.pos ? 'now' : '') + (k === S.pos - 1 && slide ? ' pop' : '') + '"></i>').join('') + '</div>';
    const top = '<div class="bar-top"><button type="button" class="link" data-leave>Done for now</button>' + prog + '</div>';
    const last = S.log[S.log.length - 1];
    const undo = last && last.at === S.pos ? '<p class="undo" role="status"><span>' + esc(last.msg) + '</span><button type="button" class="link" data-undo>Undo</button></p>' : '';
    if (S.pos >= S.queue.length) { app.innerHTML = '<main class="session"><div class="bar-top">' + prog + '</div>' + finish() + '<div class="dock">' + undo + '<button type="button" class="btn go wide" data-leave>Back to today</button></div></main>'; focusH(); return; }
    const q = S.queue[S.pos], o = O[q.id];
    const label = { decide: 'Decide', send: 'Send', follow: 'Follow up' }[q.kind] + ', ' + (S.pos + 1) + ' of ' + S.queue.length;
    let body = '', acts = '';
    if (q.kind === 'decide') {
      body = '<div class="strip big' + (slide ? ' in' : '') + '" role="group" aria-label="Requirements, tap one to read it">' + o.reqs.map((r, i) => '<button type="button" data-req="' + i + '" data-s="' + r[1] + '" aria-pressed="false" aria-label="' + esc(r[0]) + ': ' + r[1] + '" style="--n:' + i + '"><span class="b"></span></button>').join('') + '</div>'
        + '<p class="verdict"><b>' + covered(o) + ' of ' + o.reqs.length + '</b><span>covered by your facts</span></p>'
        + '<p class="read" id="read" aria-live="polite">Run a finger along the bars, or tap one, to see what each stands for.</p>'
        + '<button type="button" class="link more" data-post aria-expanded="false">Read the posting</button><div class="post" id="post" hidden><p>' + esc(o.co) + ' is hiring a ' + esc(o.role) + ' to keep its systems running and help the team ship. You will ' + o.reqs.map((r) => '<span class="mk" data-s="' + r[1] + '">' + esc(r[0].toLowerCase()) + '</span>').join(', ') + '.</p><p>This is sample text, not a real posting.</p></div>';
      acts = '<div class="acts"><button type="button" class="btn" data-act="pass">Pass</button><button type="button" class="btn" data-act="later">Later</button><button type="button" class="btn go" data-act="pursue">Pursue</button></div>';
    } else if (q.kind === 'send') {
      const ok = q.conf.every((c) => c !== false);
      body = '<p class="read">Confirm each line of the cover note is true. A line your facts do not back is already crossed out.</p><ul class="claims">' + CLAIMS.map((c, i) => c[2]
        ? '<li class="out"><span></span><div><p>' + esc(c[0]) + '</p><span class="src">' + esc(c[1]) + '</span></div></li>'
        : '<li><button type="button" class="tick" data-conf="' + i + '" aria-pressed="' + q.conf[i] + '" aria-label="True: ' + esc(c[0]) + '"><span class="box">' + CHECK + '</span></button><div><p>' + esc(c[0]) + '</p><span class="src">' + esc(c[1]) + '</span></div></li>').join('') + '</ul>';
      acts = '<div class="acts two"><button type="button" class="btn" data-act="later">Later</button><button type="button" class="btn go hold" data-hold' + (ok ? '' : ' disabled') + '>' + (ok ? 'Hold to mark sent' : 'Confirm the lines first') + '</button></div>';
    } else {
      body = '<p class="read">Applied nine days ago, no reply. A short nudge is usually welcome after a week.</p><div class="note" id="nudge">Hello, I applied for the ' + esc(o.role) + ' role on 30 November and wanted to check where things stand. I am still very interested. Thank you for your time.</div>';
      acts = '<div class="acts"><button type="button" class="btn" data-act="skip">Skip</button><button type="button" class="btn" data-act="later">Later</button><button type="button" class="btn go" data-act="nudge">Copy nudge</button></div>';
    }
    app.innerHTML = '<main class="session">' + top + '<section class="card' + (slide ? ' slide' : '') + '"><p class="kind">' + label + '</p><h1 tabindex="-1">' + esc(o.role) + '</h1><p class="co">' + esc(o.co) + '</p>' + body + '<div class="spacer"></div></section><div class="dock">' + undo + acts + '</div></main>';
    focusH();
    if (q.kind === 'send') wireHold();
    if (q.kind === 'decide') wireScrub(o);
  }

  // Pick one requirement: its bar rises and the readout explains it.
  function pick(o, n) {
    const req = o.reqs[n];
    app.querySelectorAll('[data-req]').forEach((x, k) => x.setAttribute('aria-pressed', String(k === n)));
    $('#read').innerHTML = '<b>' + esc(req[0]) + '</b>' + (req[1] === 'covered' ? 'Covered: ' + esc(req[2]) : req[1] === 'stretch' ? 'A stretch: ' + esc(req[2]) : 'Missing. Nothing in your facts backs this yet.');
  }
  // Drag a finger along the strip to read each bar; a tap works too. Buttons keep keyboard and VoiceOver access.
  function wireScrub(o) {
    const st = $('.strip.big', app); if (!st) return;
    const bars = [...st.children];
    let active = false, cur = -1;
    const at = (x) => { const r = st.getBoundingClientRect(); return Math.min(Math.max(Math.floor((x - r.left) / (r.width / bars.length)), 0), bars.length - 1); };
    const go = (n) => { if (n === cur) return; cur = n; pick(o, n); haptic(); };
    st.addEventListener('pointerdown', (e) => { active = true; st.classList.add('scrub'); try { st.setPointerCapture(e.pointerId); } catch (x) { /* lost pointer */ } cur = -1; go(at(e.clientX)); });
    st.addEventListener('pointermove', (e) => { if (active) go(at(e.clientX)); });
    const lift = () => { if (!active) return; active = false; st.classList.remove('scrub'); };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => st.addEventListener(ev, lift));
  }
  function focusH() { const h = $('h1', app); if (h) h.focus({ preventScroll: true }); }

  function finish() {
    const c = (k) => S.log.filter((l) => l.kind === k).length;
    return '<section class="finish"><p class="kind">That was everything</p><h1 class="big" tabindex="-1">All <em>clear.</em></h1><p class="sub">Tomorrow starts fresh.</p><div class="stats">'
      + [[c('pursue') + c('pass') + c('later-d'), 'decided'], [c('sent'), 'sent'], [c('nudge'), 'nudged']].map((s, i) => '<div style="--n:' + i + '"><b>' + s[0] + '</b><span>' + s[1] + '</span></div>').join('') + '</div></section>';
  }

  const MSG = { pursue: 'Pursuing. Its note goes on tomorrow’s list.', pass: 'Passed. It won’t come back.', 'later-d': 'Saved for later.', later: 'Saved for later.', sent: 'Marked sent.', nudge: 'Nudge copied.', skip: 'Skipped for today.' };
  function act(kind) {
    const q = S.queue[S.pos];
    const k = kind === 'later' && q.kind === 'decide' ? 'later-d' : kind;
    const row = S.board.find((b) => b.id === q.id), prev = row && { state: row.state, you: row.you, closed: row.closed };
    if (row) {
      if (k === 'pursue') Object.assign(row, { state: 'Note tomorrow', you: false });
      if (k === 'pass') Object.assign(row, { state: 'Passed', you: false, closed: true });
      if (k === 'sent') Object.assign(row, { state: 'Sent today', you: false });
      if (k === 'nudge') Object.assign(row, { state: 'Nudged today', you: false });
      if (k === 'later-d' || k === 'later' || k === 'skip') Object.assign(row, { state: 'Later', you: false });
    }
    S.pos++;
    S.log.push({ kind: k, at: S.pos, row, prev, msg: MSG[k] });
    haptic();
    if (k === 'nudge' && navigator.clipboard) navigator.clipboard.writeText($('#nudge').textContent).catch(() => {});
    if (k === 'pursue') { const st = $('.strip.big', app); if (st && !reduce.matches) { st.classList.add('lock'); setTimeout(() => session(true), 420); return; } }
    if (k === 'sent') { flood(); return; }
    session(true);
  }
  function undo() {
    const l = S.log.pop(); if (!l) return;
    if (l.row) Object.assign(l.row, l.prev);
    S.pos = l.at - 1;
    session(false);
  }

  // Hold to mark sent: the biggest moment in the app.
  function wireHold() {
    const b = $('[data-hold]', app); if (!b || b.disabled || b.dataset.wired) return;
    b.dataset.wired = '1';
    let t;
    const start = (e) => { e.preventDefault(); b.classList.add('charging'); t = setTimeout(() => { b.classList.remove('charging'); act('sent'); }, 700); };
    const stop = () => { clearTimeout(t); b.classList.remove('charging'); };
    b.addEventListener('pointerdown', start);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, stop));
    b.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) start(e); });
    b.addEventListener('keyup', stop);
  }
  function flood() {
    const f = document.createElement('div');
    f.className = 'flood'; f.setAttribute('role', 'status');
    f.innerHTML = '<h2>Sent.</h2><p>One application out today.</p>' + (reduce.matches ? '' : [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((r) => '<span class="burst" style="--r:' + r + 'deg"></span>').join(''));
    document.body.append(f);
    haptic();
    setTimeout(() => { f.remove(); session(true); }, reduce.matches ? 900 : 1500);
  }

  // ---------- Sheets ----------
  const BAR = '<div class="grab"><button type="button" class="btn sm" data-close>Close</button></div>';
  function open(html, wire) {
    sheetIn.innerHTML = BAR + '<div class="sheet-body">' + html + '</div>';
    if (!sheet.open) sheet.showModal();
    const h = $('h2', sheetIn); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    if (wire) wire();
    dragToClose();
  }
  sheet.addEventListener('click', (e) => { if (e.target === sheet) { const r = sheet.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) sheet.close(); } if (e.target.closest('[data-close]')) sheet.close(); });
  function dragToClose() {
    const g = $('.grab', sheetIn); let y0 = null, dy = 0;
    g.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; y0 = e.clientY; dy = 0; g.setPointerCapture(e.pointerId); sheet.style.transition = 'none'; });
    g.addEventListener('pointermove', (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = 'translateY(' + dy + 'px)'; });
    const end = () => { if (y0 === null) return; y0 = null; sheet.style.transition = ''; sheet.style.transform = ''; if (dy > 90) sheet.close(); };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  }

  function youSheet() {
    open('<h2>You</h2>'
      + '<div class="sec"><h3>Accent</h3><div class="swatches" role="group" aria-label="Accent colour">' + ACCENTS.map((a) => '<button type="button" class="swatch" data-accent="' + a[0] + '" aria-pressed="' + (a[0] === saved) + '" style="background:var(--' + a[0] + ');color:var(--' + a[0] + '-on)">' + a[1] + '</button>').join('') + '</div></div>'
      + '<div class="sec"><h3>Facts about you</h3><ul class="list">' + S.facts.map((f) => '<li class="one">' + esc(f) + '</li>').join('') + '</ul><p class="sub">Cover notes only say what is here.</p></div>'
      + '<div class="sec"><h3>Where openings come from</h3><ul class="list">' + S.sources.map((s) => '<li class="one">' + esc(s[0]) + ' <span class="sub">' + esc(s[1]) + '</span></li>').join('') + '</ul></div>'
      + '<div class="sec"><h3>Notifications</h3><div class="row2"><label>Morning briefing at 8:00<input type="checkbox" id="digest"' + (S.digest ? ' checked' : '') + '></label></div></div>'
      + '<div class="sec"><h3>Free tier use today</h3><p class="sub">AI checks, 12 of 100</p><div class="use"><i style="width:12%"></i></div></div>', () => {
      sheetIn.addEventListener('click', (e) => { const s = e.target.closest('[data-accent]'); if (!s) return; saved = s.dataset.accent; setAccent(saved); haptic(); sheetIn.querySelectorAll('[data-accent]').forEach((x) => x.setAttribute('aria-pressed', String(x === s))); });
      $('#digest').addEventListener('change', (e) => { S.digest = e.target.checked; });
    });
  }
  function rowSheet(b) {
    const o = b.id && O[b.id];
    const hist = [['Today', b.state], ['2 Dec', 'Found on Example job board']];
    open('<h2>' + esc(role(b)) + '</h2><p class="sub">' + esc(co(b)) + '</p>'
      + (o && o.reqs ? '<div class="sec"><h3>Requirements, ' + covered(o) + ' of ' + o.reqs.length + ' covered</h3><ul class="list">' + o.reqs.map((r) => '<li><span class="strip" aria-hidden="true"><i data-s="' + r[1] + '"></i></span><span>' + esc(r[0]) + (r[2] ? '<span class="sub" style="display:block;margin-top:0">' + esc(r[2]) + '</span>' : '') + '</span></li>').join('') + '</ul></div>' : '')
      + '<div class="sec"><h3>History</h3><ul class="list">' + hist.map((h) => '<li><time>' + h[0] + '</time><span>' + esc(h[1]) + '</span></li>').join('') + '</ul></div>'
      + (b.you && S.pos < S.queue.length ? '<div class="sec"><button type="button" class="btn go wide" data-start>Do it now, in the session</button></div>' : ''));
  }

  // ---------- Routing and events ----------
  function route() {
    if (sheet.open) sheet.close();
    nav.hidden = false;
    const h = location.hash === '#search' ? 'search' : 'today';
    nav.querySelectorAll('a').forEach((a) => { if (a.getAttribute('href') === '#' + h) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    (h === 'search' ? search : today)();
    scrollTo(0, 0);
  }
  addEventListener('hashchange', route);
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-start]')) { if (sheet.open) sheet.close(); session(true); scrollTo(0, 0); return; }
    if (t.closest('[data-leave]')) { route(); return; }
    if (t.closest('[data-you]')) { youSheet(); return; }
    if (t.closest('[data-undo]')) { undo(); return; }
    const a = t.closest('[data-act]'); if (a) { act(a.dataset.act); return; }
    const r = t.closest('[data-row]'); if (r) { rowSheet(S.board[r.dataset.row]); return; }
    const q = t.closest('[data-req]');
    if (q) { if (e.detail === 0) pick(O[S.queue[S.pos].id], +q.dataset.req); return; } // pointer taps are handled by the scrub
    const p = t.closest('[data-post]'); if (p) { const el = $('#post'); el.hidden = !el.hidden; p.setAttribute('aria-expanded', String(!el.hidden)); p.textContent = el.hidden ? 'Read the posting' : 'Hide the posting'; return; }
    const c = t.closest('[data-conf]');
    if (c) {
      const q2 = S.queue[S.pos], i = c.dataset.conf;
      q2.conf[i] = !q2.conf[i]; c.setAttribute('aria-pressed', String(q2.conf[i])); haptic();
      const ok = q2.conf.every((x) => x !== false), h = $('[data-hold]', app);
      if (ok === h.disabled) { h.disabled = !ok; h.textContent = ok ? 'Hold to mark sent' : 'Confirm the lines first'; if (ok) wireHold(); }
    }
  });
  route();
})();
