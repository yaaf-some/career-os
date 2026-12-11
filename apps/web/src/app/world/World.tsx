import { useQueries } from '@tanstack/react-query';
import {
  type CSSProperties,
  memo,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  api,
  type Job,
  type StripItem,
  useCvTemplates,
  useFacts,
  useJobs,
  useSources,
  useTemplates,
  useTracker,
  useUsage,
} from '@/api/api';
import { AddJobSheet } from '../AddJob';
import { ACCENTS } from '../accents';
import { useShell } from '../context';
import { RowSheet } from '../RowSheet';
import { useShared } from '../Today';
import { Chart } from './Chart';
import { clamp, createCamera, diveTint, fogAt, fogBoatX, nearest, releaseTarget, rubber } from './camera';
import { Deep } from './Deep';
import { Horizon } from './Horizon';
import { CatchLog, DriftLog, LetterLog, StationLog, StoneLog, SunkLog, WeightLog } from './Logbooks';
import { Port } from './Port';
import { Sea } from './Sea';
import { Seabed } from './Seabed';
import { Shallows } from './Shallows';
import { Shore } from './Shore';
import { Sky } from './Sky';
import { type Fate, Surface } from './Surface';
import {
  bottleOf,
  COLUMN,
  COLUMN_END,
  COLUMN_NAMES,
  COLUMN_TOP,
  type Drift,
  deepJobs,
  furthest,
  H,
  headFor,
  holdCount,
  horizonOf,
  iceBlocks,
  iceLeft,
  LINE_X,
  type Light,
  lineJobs,
  PLACE_NAMES,
  type Place,
  pickClock,
  ROW,
  ROW_END,
  ROW_NAMES,
  readLight,
  STOPS,
  type Station,
  type Sunk,
  saveLight,
  seaBottles,
  seabedOf,
  shallowJobs,
  shoreCounts,
  stationStatus,
  tideOf,
  W,
  WATER,
  type Weight,
  weightsOf,
} from './world';
import './world.css';

const PortM = memo(Port);
const ShoreM = memo(Shore);
const SurfaceM = memo(Surface);
const ShallowsM = memo(Shallows);
const SeaM = memo(Sea);
const HorizonM = memo(Horizon);
const SkyM = memo(Sky);
const DeepM = memo(Deep);
const SeabedM = memo(Seabed);

const BOTTLE_KEY = 'career-os-world-bottle';
const readBottle = () => {
  try {
    return localStorage.getItem(BOTTLE_KEY);
  } catch {
    return null;
  }
};

/** How far the finger moves before a drag picks an axis. */
const SLOP = 8;
const HINT_MS = 9000;
const DECK_MS = 1100;

function useReducedMotion() {
  const q = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [reduce, setReduce] = useState(() => q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const on = () => setReduce(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [q]);
  return reduce;
}

function readViewport() {
  const w = typeof window === 'undefined' ? W : window.innerWidth;
  const h = typeof window === 'undefined' ? H : window.innerHeight;
  const s = Math.min(w / W, h / H);
  return { s, ox: (w - W * s) / 2, oy: (h - H * s) / 2 };
}

/** Fits the 390 by 844 stage inside the window, letterboxed. */
function useFit() {
  const [fit, setFit] = useState(readViewport);
  useEffect(() => {
    const on = () => setFit(readViewport());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return fit;
}

const HINTS: Record<Place, { label: string; to: Place; at: CSSProperties; light?: boolean }[]> = {
  sky: [
    { label: 'Surface ⌄', to: 'surface', at: { left: '50%', bottom: 16, translate: '-50% 0' }, light: true },
  ],
  port: [{ label: 'Shore ›', to: 'shore', at: { right: 12, bottom: 16 }, light: true }],
  shore: [
    { label: '‹ Port', to: 'port', at: { left: 12, bottom: 16 } },
    { label: 'Surface ›', to: 'surface', at: { right: 12, bottom: 16 } },
  ],
  surface: [
    { label: '‹ Shore', to: 'shore', at: { left: 12, top: 214 } },
    { label: '⌃ Sky', to: 'sky', at: { left: '50%', top: 214, translate: '-50% 0' } },
    { label: 'Out at sea ›', to: 'sea', at: { right: 12, top: 214 } },
    {
      label: 'Lower the lantern · Shallows ⌄',
      to: 'shallows',
      at: { left: '50%', bottom: 16, translate: '-50% 0' },
      light: true,
    },
  ],
  sea: [
    { label: '‹ Surface', to: 'surface', at: { left: 12, bottom: 16 }, light: true },
    { label: 'Horizon ›', to: 'horizon', at: { right: 12, bottom: 16 }, light: true },
  ],
  horizon: [{ label: '‹ Out at sea', to: 'sea', at: { left: 12, bottom: 16 }, light: true }],
  shallows: [
    { label: '⌃ Surface', to: 'surface', at: { left: 16, bottom: 16 }, light: true },
    { label: 'Deep ⌄', to: 'deep', at: { right: 16, bottom: 16 }, light: true },
  ],
  deep: [
    { label: '⌃ Shallows', to: 'shallows', at: { left: 16, bottom: 16 }, light: true },
    { label: 'Seabed ⌄', to: 'seabed', at: { right: 16, bottom: 16 }, light: true },
  ],
  seabed: [{ label: '⌃ Deep', to: 'deep', at: { left: 16, top: 214 }, light: true }],
};

/** Positions given in stage units, turned into screen pixels for the unscaled HUD. */
const scaled = (at: CSSProperties, s: number): CSSProperties => {
  const out: Record<string, unknown> = { ...at };
  for (const k of ['left', 'right', 'top', 'bottom'] as const)
    if (typeof at[k] === 'number') out[k] = (at[k] as number) * s;
  return out as CSSProperties;
};

/**
 * The world: one sea, nine places you sail between. The Sky shows the market's weather, the
 * Port keeps your settings, the Shore shows how far what you sent got, the Surface holds the
 * openings over your match line, Out at sea what you sent and nobody has answered yet, the
 * Horizon what has been quiet for four weeks, the Shallows the openings just under the line,
 * the Deep what holds the rest further down, and the Seabed what you let go.
 * Everything shown comes from the API.
 */
export default function World() {
  const shell = useShell();
  const reduce = useReducedMotion();
  const reduceRef = useRef(reduce);
  reduceRef.current = reduce;
  const fit = useFit();

  const [light, setLightState] = useState<Light>(readLight);
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const t = setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => clearInterval(t);
  }, []);
  const time = light === 'auto' ? pickClock(hour) : light;
  const setLight = useCallback((l: Light) => {
    saveLight(l);
    setLightState(l);
  }, []);

  // Data.
  const jobs = useJobs();
  const tracker = useTracker();
  const usage = useUsage();
  const sources = useSources();
  const facts = useFacts();
  const templates = useTemplates();
  const cvTemplates = useCvTemplates();
  const all = jobs.data?.jobs;
  const entries = tracker.data?.entries;
  const line = useMemo(() => lineJobs(all ?? []), [all]);
  const shallow = useMemo(() => shallowJobs(all ?? []), [all]);
  const hold = useMemo(() => holdCount(entries ?? []), [entries]);
  const counts = useMemo(() => shoreCounts(entries ?? []), [entries]);
  const bottle = useMemo(() => bottleOf(entries ?? []), [entries]);
  // The day moves on while the sea is open, so a follow-up can come due: the hour keeps it fresh.
  const hourlyNow = useMemo(() => {
    void hour;
    return new Date();
  }, [hour]);
  const sea = useMemo(() => seaBottles(entries ?? [], hourlyNow), [entries, hourlyNow]);
  const edge = useMemo(() => horizonOf(entries ?? [], hourlyNow), [entries, hourlyNow]);
  const tide = useMemo(
    () => tideOf(all ?? [], jobs.data?.total ?? 0, hourlyNow),
    [all, jobs.data?.total, hourlyNow],
  );
  const bed = useMemo(() => seabedOf(all ?? [], entries ?? []), [all, entries]);
  const bottleId = bottle ? `${bottle.applicationId}:${bottle.lastActivityAt}` : null;
  const [bottleSeen, setBottleSeen] = useState(readBottle);
  const bottleRead = bottleId !== null && bottleSeen === bottleId;
  const left = iceLeft(usage.data);
  const ice = useMemo(() => iceBlocks(left), [left]);
  const accentLabel = ACCENTS.find((a) => a.id === shell.accent)?.label ?? '';

  const status = useCallback(
    (id: Station['id']) =>
      stationStatus(id, {
        sources: sources.data,
        facts: facts.data,
        templates: templates.data,
        cvTemplates: cvTemplates.data,
        usage: usage.data,
        accentLabel,
      }),
    [sources.data, facts.data, templates.data, cvTemplates.data, usage.data, accentLabel],
  );

  // The camera, and where it is.
  const [cam] = useState(() => createCamera('surface', { reduce: () => reduceRef.current }));
  const [here, setHere] = useState<Place>('surface');
  const hereRef = useRef<Place>('surface');
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const fog = useRef<HTMLDivElement>(null);
  const fogBoat = useRef<SVGGElement>(null);
  const tint = useRef<HTMLDivElement>(null);
  const diver = useRef<SVGSVGElement>(null);
  const diverLine = useRef<SVGLineElement>(null);
  const diverLamp = useRef<SVGGElement>(null);
  const diverGlow = useRef<SVGCircleElement>(null);
  const dot = useRef<SVGGElement>(null);
  const timeRef = useRef(time);
  timeRef.current = time;

  useEffect(() => () => cam.dispose(), [cam]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const pars = Array.from(el.querySelectorAll<SVGGElement>('[data-par]')).map((g) => ({
      g,
      k: Number(g.dataset.par),
      px: Number(g.dataset.px),
    }));
    return cam.subscribe((s) => {
      if (layer.current) layer.current.style.transform = `translate3d(${-s.x}px, ${-s.y}px, 0)`;
      for (const p of pars) p.g.style.transform = `translate(${(s.x - p.px) * p.k}px, 0)`;
      const f = fogAt(s.x, s.y);
      if (fog.current) fog.current.style.opacity = String(f * 0.9);
      if (fogBoat.current)
        fogBoat.current.style.transform = `translate(${fogBoatX(s.x)}px, 452px) scale(${s.dir}, 1)`;
      if (tint.current) tint.current.style.opacity = String(diveTint(s.x, s.y));
      const onColumn = Math.abs(s.x - 2 * W) < W;
      if (diver.current) diver.current.style.opacity = onColumn && s.y > 1 ? '1' : '0';
      if (onColumn && s.y > 1) {
        const x = LINE_X + 2 * W - s.x;
        const y = 718 - s.y * 0.5782;
        const depth = clamp(s.y / H, 0, 1);
        diverLine.current?.setAttribute('x1', String(x));
        diverLine.current?.setAttribute('x2', String(x));
        diverLine.current?.setAttribute('y1', String(WATER - s.y + 6));
        diverLine.current?.setAttribute('y2', String(y));
        if (diverLamp.current) diverLamp.current.style.transform = `translate(${x}px, ${y}px)`;
        diverGlow.current?.setAttribute('r', String((timeRef.current === 'night' ? 40 : 28) + depth * 64));
      }
      if (dot.current)
        dot.current.style.transform = `translate(${8 + (s.x / W) * 11}px, ${19 + (s.y / H) * 11}px)`;
      const n = nearest(s.x, s.y);
      if (n !== hereRef.current) {
        hereRef.current = n;
        setHere(n);
      }
    });
  }, [cam]);

  const go = useCallback((p: Place) => void cam.go(p), [cam]);

  // The hint shows until the first drag, or for nine seconds.
  const [hint, setHint] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setHint(false), HINT_MS);
    return () => clearTimeout(t);
  }, []);

  // Dragging: sideways along the row, up and down at the Surface.
  const drag = useRef<{
    id: number;
    x0: number;
    y0: number;
    cx: number;
    cy: number;
    axis: 'x' | 'y' | null;
    t: number;
    v: number;
    last: number;
  } | null>(null);
  const dragged = useRef(false);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('dialog')) return;
    const s = cam.get();
    dragged.current = false;
    drag.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      cx: s.x,
      cy: s.y,
      axis: null,
      t: e.timeStamp,
      v: 0,
      last: 0,
    };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.axis) {
      if (Math.hypot(dx, dy) < SLOP) return;
      const canX = Math.abs(d.cy) < 1;
      const canY = Math.abs(d.cx - 2 * W) < 1;
      d.axis = Math.abs(dx) >= Math.abs(dy) ? (canX ? 'x' : null) : canY ? 'y' : null;
      if (!d.axis) {
        drag.current = null;
        return;
      }
      dragged.current = true;
      setHint(false);
      cam.stop();
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const delta = (d.axis === 'x' ? dx : dy) / fit.s;
    const raw = (d.axis === 'x' ? d.cx : d.cy) - delta;
    const v = d.axis === 'x' ? rubber(raw, 0, ROW_END) : rubber(raw, COLUMN_TOP, COLUMN_END);
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = 0.8 * (((v - d.last) / dt) * 1000) + 0.2 * d.v;
    d.last = v;
    d.t = e.timeStamp;
    cam.drag(d.axis, v);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.axis || d.id !== e.pointerId) return;
    const s = cam.get();
    if (d.axis === 'x') {
      const start = ROW.reduce((a, b) => (Math.abs(b - d.cx) < Math.abs(a - d.cx) ? b : a));
      cam.release('x', d.v, releaseTarget(s.x, d.v, start, ROW, W));
    } else {
      const start = COLUMN.reduce((a, b) => (Math.abs(b - d.cy) < Math.abs(a - d.cy) ? b : a));
      cam.release('y', d.v, releaseTarget(s.y, d.v, start, COLUMN, H));
    }
  };

  // Arrow keys sail and dive while no sheet is open. A layout effect, so the keys work
  // from the moment the place name shows: with a plain effect, a key pressed in the
  // frame after the first paint was lost (WebKit e2e on #355, Dec 11).
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      const p = hereRef.current;
      const row = ROW_NAMES;
      const col = COLUMN_NAMES;
      const onRow = row.includes(p);
      const onCol = col.includes(p);
      let to: Place | null = null;
      if (e.key === 'ArrowLeft' && onRow) to = row[Math.max(0, row.indexOf(p) - 1)];
      if (e.key === 'ArrowRight' && onRow) to = row[Math.min(row.length - 1, row.indexOf(p) + 1)];
      if (e.key === 'ArrowUp' && onCol) to = col[Math.max(0, col.indexOf(p) - 1)];
      if (e.key === 'ArrowDown' && onCol) to = col[Math.min(col.length - 1, col.indexOf(p) + 1)];
      if (to && to !== p) {
        e.preventDefault();
        setHint(false);
        void cam.go(to);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cam]);

  // Sheets.
  const [station, setStation] = useState<Station['id'] | null>(null);
  const [sweep, setSweep] = useState(0);
  const onStation = useCallback(
    (id: Station['id']) => {
      if (id === 'lamp') {
        const i = ACCENTS.findIndex((a) => a.id === shell.accent);
        shell.setAccent(ACCENTS[(i + 1) % ACCENTS.length].id);
        setSweep((n) => n + 1);
        return;
      }
      setStation(id);
    },
    [shell],
  );

  const [fates, setFates] = useState<Record<string, Fate>>({});
  const [caught, setCaught] = useState<Job | null>(null);
  const deckTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(deckTimer.current), []);
  const onFloat = useCallback((job: Job) => {
    setFates((f) => ({ ...f, [job.id]: 'deck' }));
    clearTimeout(deckTimer.current);
    deckTimer.current = setTimeout(() => setCaught(job), reduceRef.current ? 0 : DECK_MS);
  }, []);
  const releaseCatch = () => {
    if (caught) {
      const id = caught.id;
      setFates((f) => {
        if (f[id] !== 'deck') return f;
        const { [id]: _gone, ...rest } = f;
        return rest;
      });
    }
    setCaught(null);
  };
  const onDecided = (job: Job, fate: 'hold' | 'back') => {
    setFates((f) => ({ ...f, [job.id]: fate }));
    setCaught(null);
  };

  const [reading, setReading] = useState<Job | null>(null);

  // The Deep reads what holds its jobs down only once you have been below the Surface.
  const deep = useMemo(() => deepJobs(all ?? []), [all]);
  const [below, setBelow] = useState(false);
  useEffect(() => {
    if (here === 'shallows' || here === 'deep') setBelow(true);
  }, [here]);
  const deepFits = useQueries({
    queries: deep.read.map((j) => ({
      queryKey: ['fit', j.id],
      queryFn: () => api.fit(j.id),
      enabled: below,
    })),
  });
  const deepReading = deepFits.some((q) => q.isPending);
  // The fits change identity on every render; their update times say when their data changed.
  const fitsKey = deepFits.map((q) => q.dataUpdatedAt).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: fitsKey tracks dataUpdatedAt across queries
  const weights = useMemo(
    () => weightsOf(deep.read.map((job, i) => ({ job, fit: deepFits[i]?.data }))),
    [deep, fitsKey],
  );
  const [weight, setWeight] = useState<Weight | null>(null);
  const onWeight = useCallback((w: Weight) => setWeight(w), []);
  const [sunk, setSunk] = useState<Sunk | null>(null);
  const onSunk = useCallback((s: Sunk) => setSunk(s), []);

  const [stone, setStone] = useState<{ job: Job; item: StripItem | null } | null>(null);
  const onStone = useCallback((job: Job, item: StripItem | null) => setStone({ job, item }), []);
  const [letter, setLetter] = useState(false);
  const onBottle = useCallback(() => {
    setLetter(true);
    if (bottleId) {
      try {
        localStorage.setItem(BOTTLE_KEY, bottleId);
      } catch {
        // Private mode: the bottle stays on the sand for this visit.
      }
    }
  }, [bottleId]);
  const bottleJob = bottle ? (all?.find((j) => j.id === bottle.jobId) ?? null) : null;
  const [drift, setDrift] = useState<Drift | null>(null);
  const onDrift = useCallback((d: Drift) => setDrift(d), []);
  const driftJob = drift ? (all?.find((j) => j.id === drift.app.jobId) ?? null) : null;

  const [chart, setChart] = useState(false);
  const shared = useShared();
  const [adding, setAdding] = useState(shared !== null);

  const loading = jobs.isPending || tracker.isPending;
  const head = headFor(here, {
    lineTotal: line.total,
    hold,
    nearTotal: shallow.total,
    sent: counts[0],
    replied: counts[1],
    bottle,
    bottleRead,
    drifting: sea.total,
    nudges: sea.due,
    edge: edge.total,
    edgeDays: edge.edge?.days ?? 0,
    tideWeek: tide.weeks[tide.weeks.length - 1],
    tideUsual: tide.usual,
    deepTotal: deep.total,
    deepReading,
    passed: bed.passed,
    closed: bed.closed,
    loading,
  });
  const dark = here === 'shallows' || here === 'deep' || here === 'seabed';

  const stageStyle = {
    transform: `translate(${fit.ox}px, ${fit.oy}px) scale(${fit.s})`,
  } as CSSProperties;
  const hudStyle = {
    left: fit.ox,
    top: fit.oy,
    width: W * fit.s,
    height: H * fit.s,
    '--s': fit.s,
  } as CSSProperties;

  return (
    <div
      ref={root}
      className="world"
      data-time={time}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={(e) => {
        if (dragged.current) {
          e.preventDefault();
          e.stopPropagation();
          dragged.current = false;
        }
      }}
    >
      <div className="w-stage" style={stageStyle}>
        <div className="w-layer" ref={layer}>
          <section className="w-panel" style={{ left: 0, top: 0 }} inert={here !== 'port'} aria-label="Port">
            <PortM
              status={status}
              ice={ice}
              sail={(cvTemplates.data?.templates.length ?? 0) > 0}
              sweep={sweep}
              onStation={onStation}
            />
          </section>
          <section
            className="w-panel"
            style={{ left: W, top: 0 }}
            inert={here !== 'shore'}
            aria-label="Shore"
          >
            <ShoreM
              counts={counts}
              furthest={furthest(counts)}
              bottle={bottle !== null && !bottleRead}
              bottleLabel={bottle ? `A bottle from ${bottle.company}` : ''}
              onBottle={onBottle}
            />
          </section>
          <section
            className="w-panel"
            style={{ left: 2 * W, top: 0 }}
            inert={here !== 'surface'}
            aria-label="Surface"
          >
            <SurfaceM floats={line.floats} below={line.below} hold={hold} fates={fates} onFloat={onFloat} />
          </section>
          <section
            className="w-panel"
            style={{ left: STOPS.sea.x, top: 0 }}
            inert={here !== 'sea'}
            aria-label="Out at sea"
          >
            <SeaM bottles={sea.bottles} total={sea.total} nudge={sea.nudge} onBottle={onDrift} />
          </section>
          <section
            className="w-panel"
            style={{ left: STOPS.horizon.x, top: 0 }}
            inert={here !== 'horizon'}
            aria-label="Horizon"
          >
            <HorizonM edge={edge.edge} />
          </section>
          <section
            className="w-panel"
            style={{ left: STOPS.sky.x, top: STOPS.sky.y }}
            inert={here !== 'sky'}
            aria-label="Sky"
          >
            <SkyM tide={tide} />
          </section>
          <section
            className="w-panel"
            style={{ left: 2 * W, top: H }}
            inert={here !== 'shallows'}
            aria-label="Shallows"
          >
            <ShallowsM near={shallow.near} total={shallow.total} onStone={onStone} />
          </section>
          <section
            className="w-panel"
            style={{ left: STOPS.deep.x, top: STOPS.deep.y }}
            inert={here !== 'deep'}
            aria-label="Deep"
          >
            <DeepM weights={weights} total={deep.total} reading={deepReading} onWeight={onWeight} />
          </section>
          <section
            className="w-panel"
            style={{ left: STOPS.seabed.x, top: STOPS.seabed.y }}
            inert={here !== 'seabed'}
            aria-label="Seabed"
          >
            <SeabedM shown={bed.shown} total={bed.total} onSunk={onSunk} />
          </section>
        </div>

        <div className="w-tint" ref={tint} aria-hidden="true" />
        <svg className="w-diver" ref={diver} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <line ref={diverLine} className="s-line" strokeWidth={1} opacity={0.7} />
          <g ref={diverLamp}>
            <circle ref={diverGlow} cx={0} cy={9} r={28} className="f-lamp w-diver-glow" />
            <rect x={-2.5} y={-2} width={5} height={5} className="f-ink" />
            <path d="M-5 3 h10 l-1 -1.6 h-8 z" className="f-ink" />
            <rect x={-4.2} y={3.5} width={8.4} height={12} rx={2} className="f-lamp" />
            <rect x={-4.8} y={15.5} width={9.6} height={2} className="f-ink" />
          </g>
        </svg>
        <div className="w-fog" ref={fog} aria-hidden="true">
          <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            <rect width={W} height={H} className="f-fog" />
            <rect y={458} width={W} height={H - 458} className="f-sea" opacity={0.35} />
            <line x1={0} y1={457} x2={W} y2={457} className="s-line" strokeWidth={1} opacity={0.6} />
            <g ref={fogBoat} className="f-ink">
              <line x1={-6} y1={-70} x2={-6} y2={-6} className="s-ink" strokeWidth={2.4} />
              <path d="M-4 -66 L-4 -10 L36 -10 Z" className="f-paper" />
              <path d="M8 -28 h30 v22 h-30 z" />
              <path d="M-58 -6 L58 -6 L51 8 Q46 14 34 14 L-44 14 Q-54 13 -58 6 Z" />
              <path d="M-64 14 q-20 2 -46 -1" className="s-line" strokeWidth={1.2} fill="none" />
            </g>
          </svg>
        </div>
      </div>

      <div className="w-hud" style={hudStyle} data-dark={dark ? '' : undefined}>
        <div className="w-head" aria-live="polite">
          <p className="w-place">{PLACE_NAMES[here]}</p>
          <h1 className="w-title">{head.title}</h1>
          <p className="w-sub">{head.sub}</p>
        </div>
        <button
          type="button"
          className="w-corner"
          onClick={() => setChart(true)}
          aria-label="Open your chart"
        >
          <svg viewBox="0 0 60 60" aria-hidden="true">
            <rect width={60} height={60} rx={3} className="f-chart" />
            <g className="s-pencil" strokeWidth={1} strokeDasharray="2 2.5">
              <line x1={6} y1={19} x2={54} y2={19} />
              <line x1={30} y1={8} x2={30} y2={54} />
            </g>
            {[8, 19, 30, 41, 52].map((x) => (
              <circle key={x} cx={x} cy={19} r={1.4} className="f-pencil" />
            ))}
            <g ref={dot}>
              <circle r={4.6} className="s-accent" strokeWidth={1.4} fill="none" />
              <circle r={1.6} className="f-accent" />
            </g>
            <path d="M48 60 L60 48 L60 60 Z" className="f-chart-corner" />
          </svg>
        </button>
        {HINTS[here].map((h) => (
          <button
            key={h.label}
            type="button"
            className={h.light || dark ? 'w-hint light' : 'w-hint'}
            style={scaled(h.at, fit.s)}
            onClick={() => go(h.to)}
          >
            {h.label}
          </button>
        ))}
        {hint && (
          <p className="w-pill" role="status">
            Drag sideways to sail, down to dive
          </p>
        )}
      </div>

      <Chart
        open={chart}
        onClose={() => setChart(false)}
        here={here}
        onGo={(p) => {
          setChart(false);
          go(p);
        }}
        light={light}
        onLight={setLight}
        onAdd={() => {
          setChart(false);
          setAdding(true);
        }}
        onYou={() => {
          setChart(false);
          shell.openYou();
        }}
      />
      <StationLog id={station} onClose={() => setStation(null)} />
      <CatchLog
        job={caught}
        onDecided={onDecided}
        onClose={releaseCatch}
        onRead={(j) => {
          releaseCatch();
          setReading(j);
        }}
      />
      <SunkLog
        sunk={sunk}
        onClose={() => setSunk(null)}
        onRead={(j) => {
          setSunk(null);
          setReading(j);
        }}
      />
      <WeightLog
        weight={weight}
        onClose={() => setWeight(null)}
        onOpen={(j) => {
          setWeight(null);
          setReading(j);
        }}
        onFacts={() => {
          setWeight(null);
          setStation('facts');
        }}
      />
      <StoneLog
        stone={stone}
        onClose={() => setStone(null)}
        onFacts={() => {
          setStone(null);
          setStation('facts');
        }}
      />
      <LetterLog
        app={bottle}
        open={letter}
        job={bottleJob}
        onClose={() => {
          setLetter(false);
          setBottleSeen(bottleId);
        }}
        onOpen={(j) => {
          setLetter(false);
          setBottleSeen(bottleId);
          setReading(j);
        }}
      />
      <DriftLog
        drift={drift}
        job={driftJob}
        onClose={() => setDrift(null)}
        onOpen={(j) => {
          setDrift(null);
          setReading(j);
        }}
      />
      <RowSheet job={reading} onClose={() => setReading(null)} />
      <AddJobSheet open={adding} onClose={() => setAdding(false)} initial={shared ?? undefined} />
    </div>
  );
}
