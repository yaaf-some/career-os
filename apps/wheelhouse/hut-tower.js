/* The three-level Wheelhouse (the normal view): loft, main room and boat shed stacked in one tall
   picture. Touch scrolls it natively, a mouse drags it, the ladder buttons and arrow keys climb a
   level. The loft and shed are plain placeholders until their paintings are picked. */

const el = (tag, cls, text, attrs) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

/* Placeholder things. `say` is what a lean-in shows; things without it are not built yet ("later"). */
const SHED = [
  {
    cls: 'chart',
    name: 'Chart',
    hint: 'where to sail',
    say: 'Picking a course from the chart isn’t built yet.',
  },
  {
    cls: 'bench',
    name: 'Bench',
    hint: 'fit out the boat',
    say: 'Nothing on the bench yet. Parts you earn will wait here.',
  },
  {
    cls: 'boat',
    name: 'Your boat',
    hint: 'tap to set sail',
    say: 'This Wheelhouse can’t set sail yet. It isn’t joined to the sea.',
  },
];
const LOFT = [
  { cls: 'chair', name: 'Chair', hint: 'Later: rest and look back' },
  { cls: 'shelf', name: 'Shelf', hint: 'Later: finds you keep' },
];

export function buildTower({ root, main, reducedMQ, lean }) {
  const tower = el('nav', 'tower', '', { 'aria-label': 'Wheelhouse stations' });
  const level = (cls, name) => el('section', `level ${cls}`, '', { 'aria-label': name, 'data-level': cls });
  const loft = level('loft', 'Loft');
  const shed = level('shed', 'Boat shed');
  main.classList.add('level', 'room');
  main.dataset.level = 'room';
  main.setAttribute('aria-label', 'Main room');
  const levels = [loft, main, shed];
  let current = 1;

  function place(level) {
    return tower.offsetTop + level.offsetTop - (root.clientHeight - level.offsetHeight) / 2;
  }
  function go(index, instant = false) {
    current = Math.max(0, Math.min(levels.length - 1, index));
    root.scrollTo({
      top: place(levels[current]),
      behavior: instant || reducedMQ.matches ? 'auto' : 'smooth',
    });
  }
  /* Where the view is now: the level whose centre is nearest the screen's centre. */
  function nearest() {
    let best = 0;
    for (let i = 1; i < levels.length; i++)
      if (Math.abs(place(levels[i]) - root.scrollTop) < Math.abs(place(levels[best]) - root.scrollTop))
        best = i;
    return best;
  }

  function ladder(to, label, edge) {
    const b = el('button', `ladder ${edge}`, label, { type: 'button' });
    b.addEventListener('click', () => {
      go(to);
      /* Keep keyboard and VoiceOver focus on the level just reached. */
      levels[to].querySelector('.ladder')?.focus({ preventScroll: true });
    });
    return b;
  }

  function title(name) {
    const t = el('header', 'level-title');
    t.append(el('h2', '', name), el('p', '', 'Placeholder · painting to come'));
    return t;
  }

  loft.append(title('The loft'));
  for (const thing of LOFT) {
    const spot = el('div', `ph ${thing.cls}`);
    spot.append(el('strong', '', thing.name), el('small', '', thing.hint));
    loft.append(spot);
  }
  loft.append(ladder(1, '▼ Main room', 'down'));

  main.append(ladder(0, '▲ Loft', 'up'), ladder(2, '▼ Boat shed', 'down'));

  shed.append(ladder(1, '▲ Main room', 'up'), title('The boat shed'));
  for (const thing of SHED) {
    const spot = el('button', `station ph ${thing.cls}`, '', { type: 'button' });
    spot.append(el('strong', '', thing.name), el('small', '', thing.hint));
    spot.addEventListener('click', () => lean(thing.name, thing.say, spot));
    shed.append(spot);
  }

  tower.append(...levels);

  /* Open in the main room, and stay on the same level when the screen changes size. */
  let height = 0;
  new ResizeObserver(() => {
    const h = main.offsetHeight;
    if (!h) return;
    if (!height) go(current, true);
    else if (h !== height) go(current, true);
    height = h;
  }).observe(main);
  root.addEventListener(
    'scroll',
    () => {
      if (height && main.offsetHeight === height && !root.classList.contains('reading')) current = nearest();
    },
    { passive: true },
  );

  window.addEventListener('keydown', (e) => {
    if (root.classList.contains('reading') || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = { ArrowUp: -1, PageUp: -1, ArrowDown: 1, PageDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    go(nearest() + step);
  });

  /* A mouse drags the picture the way a finger does. Touch already scrolls it. */
  let drag = null,
    moved = false;
  root.addEventListener('pointerdown', (e) => {
    moved = false;
    if (e.pointerType !== 'mouse' || e.button || root.classList.contains('reading')) return;
    drag = { y: e.clientY, top: root.scrollTop };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 8) moved = true;
    if (moved) root.scrollTop = drag.top - dy;
  });
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => (drag = null));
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

  return {
    tower,
    go: (name, instant) =>
      go(
        levels.findIndex((l) => l.dataset.level === name),
        instant,
      ),
  };
}
