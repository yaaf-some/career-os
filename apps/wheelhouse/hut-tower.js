/* The three-level Wheelhouse cutaway (normal view): Loft, Main room and Boat shed in one
   continuous hand-painted cross-section (H/wheelhouse.webp, 941 × 1671).
   Dragging vertically, clicking the subtle timber floor tabs, or pressing the arrow keys moves
   focus between levels; tapping any station zooms smoothly onto it and Back (or Escape) returns. */

const el = (tag, cls, text, attrs) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

/* One-word labels only — no hints, captions or explaining lines. */
const LOFT = ['Chair', 'Shelf'];
const SHED = ['Chart', 'Bench', 'Boat'];

/* Ambient light pools placed in % of the 941 × 1671 cutaway painting (non-interactive). */
const LIGHTS = [
  ['candle c-chair', 11.8, 24.8, 12],
  ['candle c-shelf', 84.5, 13.8, 10],
  ['ember e-stove', 79.8, 25.0, 12],
  ['gas g-room', 45.8, 38.2, 24],
  ['candle c-desk', 86.2, 45.6, 12],
  ['gas g-shed', 11.4, 68.8, 22],
  ['water-glint', 77.0, 91.5, 28],
];

export function buildTower({ root, main, reducedMQ, lean }) {
  const tower = el('nav', 'tower', '', { 'aria-label': 'Wheelhouse stations' });
  const canvas = el('div', 'cutaway');
  const level = (cls, name) => el('section', `level ${cls}`, '', { 'aria-label': name, 'data-level': cls });
  const loft = level('loft', 'Loft');
  const shed = level('shed', 'Boat shed');
  main.classList.add('level', 'room');
  main.dataset.level = 'room';
  main.setAttribute('aria-label', 'Main room');
  const levels = [loft, main, shed];
  let current = 1;
  let focused = false;

  /* Subtle ambient glow layers matching candles, gas-lamps, stove embers and slipway water. */
  const glows = el('div', 'glows', '', { 'aria-hidden': 'true' });
  for (const [cls, x, y, size] of LIGHTS) {
    const g = el('i', cls);
    g.style.left = `${x}%`;
    g.style.top = `${y}%`;
    g.style.width = `${size}%`;
    glows.append(g);
  }
  const smoke = el('i', 'chimney-smoke', '', { 'aria-hidden': 'true' });
  glows.append(smoke);

  function setLevel(index, zoom = false) {
    current = Math.max(0, Math.min(levels.length - 1, index));
    focused = zoom;
    canvas.dataset.focus = zoom ? levels[current].dataset.level : 'all';
    for (let i = 0; i < levels.length; i++) {
      levels[i].classList.toggle('active', i === current);
    }
    if (!zoom) {
      canvas.style.transform = '';
      canvas.style.transformOrigin = '';
    } else if (!reducedMQ.matches) {
      const originY = [16, 46, 78][current];
      canvas.style.transformOrigin = `50% ${originY}%`;
      canvas.style.transform = 'scale(1.3)';
    } else {
      canvas.style.transform = '';
    }
  }

  function ladder(to, label, edge) {
    const b = el('button', `ladder ${edge}`, label, { type: 'button' });
    b.addEventListener('click', () => {
      setLevel(to, true);
      levels[to].querySelector('.station, .ladder')?.focus({ preventScroll: true });
    });
    return b;
  }

  for (const name of LOFT) {
    const spot = el('button', `station spot ${name.toLowerCase()}`, '', {
      type: 'button',
      'aria-label': name,
    });
    spot.append(el('span', 'lbl', name));
    spot.addEventListener('click', () => lean(name, spot));
    loft.append(spot);
  }
  loft.append(ladder(1, '▼ Main room', 'down'));

  main.append(ladder(0, '▲ Loft', 'up'), ladder(2, '▼ Boat shed', 'down'));

  shed.append(ladder(1, '▲ Main room', 'up'));
  for (const name of SHED) {
    const spot = el('button', `station spot ${name.toLowerCase()}`, '', {
      type: 'button',
      'aria-label': name,
    });
    spot.append(el('span', 'lbl', name));
    spot.addEventListener('click', () => lean(name, spot));
    shed.append(spot);
  }

  canvas.append(glows, ...levels);
  tower.append(canvas);

  function leanInto(from) {
    const lvl = from.closest('.level');
    if (!lvl) return;
    current = Math.max(0, levels.indexOf(lvl));
    lvl.classList.add('leaning');
    canvas.classList.add('leaning');
    if (reducedMQ.matches) {
      canvas.style.transform = '';
      return;
    }
    const rect = from.getBoundingClientRect();
    const bounds = canvas.getBoundingClientRect();
    const ox = ((rect.left + rect.width / 2 - bounds.left) / bounds.width) * 100;
    const oy = ((rect.top + rect.height / 2 - bounds.top) / bounds.height) * 100;
    canvas.style.transformOrigin = `${ox}% ${oy}%`;
    canvas.style.transform = 'scale(1.95)';
  }

  function leanOut() {
    for (const lvl of levels) lvl.classList.remove('leaning');
    canvas.classList.remove('leaning');
    if (focused && !reducedMQ.matches) setLevel(current, true);
    else {
      canvas.style.transform = '';
      canvas.style.transformOrigin = '';
    }
  }

  /* Open showing the full glowing cutaway anchored on the main room. */
  setLevel(1, false);

  window.addEventListener('keydown', (e) => {
    if (root.classList.contains('reading') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && focused) {
      setLevel(1, false);
      return;
    }
    const step = { ArrowUp: -1, PageUp: -1, ArrowDown: 1, PageDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setLevel(current + step, true);
  });

  /* Vertical drag (touch or mouse) climbs up/down between Loft, Main room and Boat shed. */
  let startY = null;
  let pointerId = null;
  let moved = false;
  root.addEventListener('pointerdown', (e) => {
    moved = false;
    if (e.button || root.classList.contains('reading')) return;
    startY = e.clientY;
    pointerId = e.pointerId;
  });
  root.addEventListener('pointermove', (e) => {
    if (startY == null || e.pointerId !== pointerId) return;
    if (Math.abs(e.clientY - startY) > 12) moved = true;
  });
  const finishDrag = (e) => {
    if (startY == null || (e.pointerId != null && e.pointerId !== pointerId)) return;
    const dy = e.clientY - startY;
    startY = null;
    pointerId = null;
    if (Math.abs(dy) >= 48) {
      /* Swipe down moves up to Loft; swipe up moves down to Boat shed. */
      const next = current + (dy < 0 ? 1 : -1);
      setLevel(next, true);
    }
  };
  root.addEventListener('pointerup', finishDrag);
  root.addEventListener('pointercancel', () => {
    startY = null;
    pointerId = null;
  });
  root.addEventListener(
    'click',
    (e) => {
      if (!moved || !e.detail) return;
      moved = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );

  /* Clicking empty twilight sky/sea outside the tower zooms back out to the full house. */
  root.addEventListener('click', (e) => {
    if (root.classList.contains('reading') || !focused) return;
    if (e.target === root || e.target === tower) setLevel(1, false);
  });

  /* Focusing any station via keyboard brings its floor clearly into view. */
  root.addEventListener('focusin', (e) => {
    if (root.classList.contains('reading')) return;
    const lvl = e.target.closest?.('.level');
    if (!lvl) return;
    const idx = levels.indexOf(lvl);
    if (idx !== -1 && idx !== current) setLevel(idx, focused);
  });

  return {
    tower,
    leanInto,
    leanOut,
    go: (name, zoom = false) =>
      setLevel(
        levels.findIndex((l) => l.dataset.level === name),
        zoom,
      ),
  };
}
