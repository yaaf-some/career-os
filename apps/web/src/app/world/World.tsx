import { useQueries } from '@tanstack/react-query';
import { AnimatePresence, domAnimation, LazyMotion, m, useMotionValue } from 'motion/react';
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
  usePlace,
  usePolicy,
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
import { Defs, svgBox, useSvgIds } from './art';
import { Boat } from './Boat';
import { Chart } from './Chart';
import {
  boatLean,
  boatPose,
  type CamState,
  clamp,
  createCamera,
  diveTint,
  GIVE,
  LANTERN_SWING,
  LANTERN_SWING_MS,
  lampLight,
  lampScreenY,
  mistAt,
  nearest,
  releaseTarget,
  rubber,
} from './camera';
import { rgba } from './colour';
import { Deep } from './Deep';
import { Horizon } from './Horizon';
import { Logbook } from './Logbook';
import { DriftLog, LetterLog, StationLog, StoneLog, SunkLog, WeightLog } from './Logbooks';
import { paletteAt, paletteOf, skyAt, skyOf, sunAt, sunFromClock, timeOf } from './light';
import { WetNote } from './Note';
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
  computeViewport,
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
  litStations,
  PLACE_NAMES,
  type Place,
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
  themeColorFor,
  tideOf,
  type ViewportFit,
  visiblePlaces,
  W,
  WATER,
  type Weight,
  weightsOf,
} from './scene';
import { lightPath, moonPhase, SUN_FOR } from './skyMath';
import { createSkyPainter, type SkyLook, type SkyPainter } from './skyPaint';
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
/** A cast takes 380 ms to land its lure, then the tag reels up to the boat: the note opens after both. */
const DECK_MS = 920;

/** One decaying swing of the boat's lantern, the way the boat was going; none under reduced motion. */
function swingLantern(boat: SVGGElement | null, dir: number, reduce: boolean) {
  const el = boat?.querySelector<SVGGElement>('.w-lantern');
  if (!el || reduce || typeof el.animate !== 'function') return;
  try {
    el.animate(
      LANTERN_SWING.map((k) => ({ offset: k.offset, rotate: `${k.deg * (dir < 0 ? -1 : 1)}deg` })),
      { duration: LANTERN_SWING_MS, easing: 'ease-in-out' },
    );
  } catch {
    // A swing is garnish: a browser that cannot animate `rotate` just leaves the lantern still.
  }
}

/** The send moment: the boat's lantern swells warm for a breath and settles; none under reduced motion. */
function flareLantern(boat: SVGGElement | null, reduce: boolean) {
  const el = boat?.querySelector<SVGGElement>('.w-lantern');
  if (!el || reduce || typeof el.animate !== 'function') return;
  try {
    el.animate(
      [
        { scale: 1, offset: 0 },
        { scale: 1.7, offset: 0.3 },
        { scale: 1, offset: 1 },
      ],
      { duration: 1500, easing: 'ease-in-out' },
    );
  } catch {
    // A flare is garnish: a browser that cannot animate `scale` just leaves the lantern as it is.
  }
}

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

function readViewport(): ViewportFit {
  if (typeof window === 'undefined') return computeViewport(W, H);
  const w = window.visualViewport?.width ?? window.innerWidth;
  const h = window.visualViewport?.height ?? window.innerHeight;
  return computeViewport(w, h);
}

/** Keeps the stage filling the full viewport across resize, Safari toolbar collapse, and rotation. */
function useFit(): ViewportFit {
  const [fit, setFit] = useState(readViewport);
  useEffect(() => {
    const on = () => setFit(readViewport());
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
      vv?.removeEventListener('resize', on);
    };
  }, []);
  return fit;
}

/**
 * A signboard: painted wood on two ropes whose pointed end faces the way it sails. The point is
 * the arrow, so the words are only the place (and, for the dive, what the line does).
 */
type HintSpec = {
  label: string;
  /** A second, smaller line on the board. */
  sub?: string;
  to: Place;
  dir: 'left' | 'right' | 'up' | 'down';
  edge: 'bottom' | 'topRow';
  align: 'left' | 'center' | 'right';
};

const HINTS: Record<Place, HintSpec[]> = {
  sky: [{ label: 'Surface', to: 'surface', dir: 'down', edge: 'bottom', align: 'center' }],
  port: [{ label: 'Shore', to: 'shore', dir: 'right', edge: 'bottom', align: 'right' }],
  shore: [
    { label: 'Port', to: 'port', dir: 'left', edge: 'bottom', align: 'left' },
    { label: 'Surface', to: 'surface', dir: 'right', edge: 'bottom', align: 'right' },
  ],
  surface: [
    { label: 'Shore', to: 'shore', dir: 'left', edge: 'topRow', align: 'left' },
    { label: 'Sky', to: 'sky', dir: 'up', edge: 'topRow', align: 'center' },
    { label: 'Out at sea', to: 'sea', dir: 'right', edge: 'topRow', align: 'right' },
    {
      label: 'Lower the lantern',
      sub: 'Shallows',
      to: 'shallows',
      dir: 'down',
      edge: 'bottom',
      align: 'center',
    },
  ],
  sea: [
    { label: 'Surface', to: 'surface', dir: 'left', edge: 'bottom', align: 'left' },
    { label: 'Horizon', to: 'horizon', dir: 'right', edge: 'bottom', align: 'right' },
  ],
  horizon: [{ label: 'Out at sea', to: 'sea', dir: 'left', edge: 'bottom', align: 'left' }],
  shallows: [
    { label: 'Surface', to: 'surface', dir: 'up', edge: 'bottom', align: 'left' },
    { label: 'Deep', to: 'deep', dir: 'down', edge: 'bottom', align: 'right' },
  ],
  deep: [
    { label: 'Shallows', to: 'shallows', dir: 'up', edge: 'bottom', align: 'left' },
    { label: 'Seabed', to: 'seabed', dir: 'down', edge: 'bottom', align: 'right' },
  ],
  seabed: [{ label: 'Deep', to: 'deep', dir: 'up', edge: 'topRow', align: 'left' }],
};

/** Safe-area-aware screen positioning inside the crisp HUD column. */
function hintStyle(h: HintSpec, fit: ViewportFit): CSSProperties {
  const vertical: CSSProperties =
    h.edge === 'bottom'
      ? { bottom: 'max(14px, env(safe-area-inset-bottom, 0px))' }
      : {
          top: `max(calc(env(safe-area-inset-top, 0px) + 106px), ${Math.round(196 * fit.sy)}px)`,
        };
  const horizontal: CSSProperties =
    h.align === 'left'
      ? { left: 12 }
      : h.align === 'right'
        ? { right: 12 }
        : { left: '50%', translate: '-50% 0' };
  return { ...vertical, ...horizontal };
}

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

  // Nothing re-renders mid-glide: work that would (the minute clock, the hint timing out) waits here
  // until the camera has landed, and runs then.
  const settledRef = useRef(false);
  const afterGlide = useRef<(() => void)[]>([]);
  const whenStill = useCallback((f: () => void) => {
    if (settledRef.current) f();
    else afterGlide.current.push(f);
  }, []);

  const [light, setLightState] = useState<Light>(readLight);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => whenStill(() => setNow(new Date())), 60_000);
    return () => clearInterval(t);
  }, [whenStill]);
  // The sun stands where Cloudflare says the owner is (GET /api/place); with no place, or until it
  // arrives, it follows the clock.
  const place = usePlace().data?.place ?? null;
  const sun = useMemo(() => (place ? sunAt(now, place) : sunFromClock(now)), [place, now]);
  const time = light === 'auto' ? timeOf(sun) : light;
  const palette = useMemo(() => (light === 'auto' ? paletteAt(sun) : paletteOf(light)), [light, sun]);
  // The canvas sky is drawn from the same bands and palettes, with tonight's moon.
  const skyLook = useMemo<SkyLook>(
    () => ({
      ...(light === 'auto' ? skyAt(sun) : skyOf(light)),
      sun: light === 'auto' ? sun : SUN_FOR[light],
      phase: moonPhase(now),
    }),
    [light, sun, now],
  );
  const setLight = useCallback((l: Light) => {
    saveLight(l);
    setLightState(l);
  }, []);

  // Data.
  const jobs = useJobs();
  const tracker = useTracker();
  const usage = useUsage();
  const sources = useSources();
  const policy = usePolicy();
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
  // The day moves on while the sea is open, so a follow-up can come due: the minute clock keeps it fresh.
  const hourlyNow = now;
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

  // The Port's lit windows: each says something there wants you, from data already loaded.
  const lit = useMemo(
    () =>
      litStations({
        sources: sources.data,
        templates: templates.data,
        cvTemplates: cvTemplates.data,
        usage: usage.data,
        accentLabel,
        policy: policy.data,
        unread: tide.mist,
      }),
    [sources.data, templates.data, cvTemplates.data, usage.data, policy.data, accentLabel, tide.mist],
  );
  // Touching a building writes its name for a moment.
  const [named, setNamed] = useState<Station['id'] | null>(null);
  const nameTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(nameTimer.current), []);
  const nameStation = useCallback((id: Station['id']) => {
    setNamed(id);
    clearTimeout(nameTimer.current);
    nameTimer.current = setTimeout(() => setNamed(null), 1400);
  }, []);

  // The camera, and where it is.
  const [cam] = useState(() => createCamera('surface', { reduce: () => reduceRef.current }));
  // `here` is the place the camera last landed on: it changes only once a glide or drag is over.
  const [here, setHere] = useState<Place>('surface');
  const hereRef = useRef<Place>('surface');
  const targetRef = useRef<Place | null>(null);
  // Dragging: sideways along the row, up and down at the Surface (1:1 finger tracking).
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
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const root = useRef<HTMLDivElement>(null);
  const fog = useRef<HTMLDivElement>(null);
  const boat = useRef<SVGGElement>(null);
  const tint = useRef<HTMLDivElement>(null);
  const diver = useRef<SVGSVGElement>(null);
  const diverLine = useRef<SVGGElement>(null);
  const diverLamp = useRef<SVGGElement>(null);
  const diverGlow = useRef<SVGCircleElement>(null);
  const dot = useRef<SVGGElement>(null);
  const timeRef = useRef(time);
  timeRef.current = time;
  const parsRef = useRef<{ g: SVGGElement; k: number; px: number; panel: HTMLElement | null }[]>([]);
  const heave = useRef<HTMLDivElement>(null);
  const movingRef = useRef(false);
  const skyBox = useRef<HTMLDivElement>(null);
  const skyGrad = useRef<HTMLCanvasElement>(null);
  const skyFar = useRef<HTMLCanvasElement>(null);
  const skyRef = useRef<SkyPainter | null>(null);

  const layerX = useMotionValue(-(STOPS.surface.x / W) * fit.stageW);
  const layerY = useMotionValue(-(STOPS.surface.y / H) * fit.stageH);

  useEffect(() => () => cam.dispose(), [cam]);

  useEffect(() => {
    document
      .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
      ?.setAttribute('content', themeColorFor(time, here));
  }, [time, here]);

  useEffect(() => {
    return () => {
      document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', '#ffffff');
    };
  }, []);

  /**
   * Shows the places in `show` (and, with `hideRest`, hides the others) by toggling `data-idle`
   * straight on the panels: React never owns the attribute, so it never flips mid-glide.
   */
  const paintIdle = useCallback((show: Set<Place>, hideRest: boolean) => {
    for (const el of root.current?.querySelectorAll<HTMLElement>('.w-panel[data-place]') ?? []) {
      const shown = show.has(el.dataset.place as Place);
      if (shown) el.removeAttribute('data-idle');
      else if (hideRest) el.setAttribute('data-idle', '');
    }
  }, []);

  const applyFrame = useCallback(
    (s: CamState, f = fitRef.current) => {
      if (s.target && s.target !== targetRef.current) {
        // A glide sets off: wake every place it can pass before the first frame moves, so none
        // pops in (or paints one stale frame) on the way.
        const show = visiblePlaces(hereRef.current, s.target);
        for (const p of visiblePlaces(nearest(s.x, s.y), s.target)) show.add(p);
        paintIdle(show, false);
      }
      targetRef.current = s.target;
      layerX.set(-(s.x / W) * f.stageW);
      layerY.set(-(s.y / H) * f.stageH);
      skyRef.current?.frame(s, f);
      for (const p of parsRef.current) {
        if (p.panel?.hasAttribute('data-idle')) continue;
        p.g.style.transform = `translate3d(${(s.x - p.px) * p.k}px, 0, 0)`;
      }
      const m = mistAt(s.x, s.y);
      if (fog.current) fog.current.style.opacity = String(m);
      if (boat.current) {
        const b = boatPose(s.x, s.y, f.viewH);
        boat.current.style.transform = `translate3d(${b.dx}px, ${b.dy}px, 0) scale(${b.scale}) rotate(${boatLean(s.vx)}deg)`;
      }
      if (tint.current) tint.current.style.opacity = String(diveTint(s.x, s.y));
      const onColumn = Math.abs(s.x - 2 * W) < W;
      if (diver.current) diver.current.style.opacity = onColumn && s.y > 1 ? String(lampLight(s.y)) : '0';
      if (onColumn && s.y > 1) {
        const x = LINE_X + 2 * W - s.x;
        const y = lampScreenY(s.y);
        const topY = WATER - s.y * (f.viewH / H) + 6;
        const depth = clamp(s.y / H, 0, 1);
        const lineLen = Math.max(0, y - topY);
        if (diverLine.current)
          diverLine.current.style.transform = `translate3d(${x}px, ${topY}px, 0) scale(1, ${lineLen})`;
        if (diverLamp.current) {
          diverLamp.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        }
        if (diverGlow.current) {
          const glowR = (timeRef.current === 'night' ? 40 : 28) + depth * 64;
          diverGlow.current.style.transform = `scale(${glowR / 100})`;
        }
      }
      if (dot.current)
        dot.current.style.transform = `translate3d(${8 + (s.x / W) * 11}px, ${19 + (s.y / H) * 11}px, 0)`;
      const moving = s.target !== null || !!drag.current?.axis;
      if (moving !== movingRef.current) {
        movingRef.current = moving;
        heave.current?.toggleAttribute('data-moving', moving);
      }
      if (moving) {
        settledRef.current = false;
        return;
      }
      // A jump under reduced motion lands without ever moving, so a new place counts as landing too.
      const n = nearest(s.x, s.y);
      if (settledRef.current && n === hereRef.current) return;
      // Landed: now, and only now, the place changes, far panels rest, and deferred work runs.
      settledRef.current = true;
      paintIdle(visiblePlaces(n), true);
      const arrived = n !== hereRef.current;
      hereRef.current = n;
      setHere(n);
      const waiting = afterGlide.current;
      afterGlide.current = [];
      for (const w of waiting) w();
      // Last, so a browser that balks at the swing can never hold the landing back.
      if (arrived) swingLantern(boat.current, s.dir, reduceRef.current);
    },
    [layerX, layerY, paintIdle],
  );

  // The sky painter comes first, so the subscribe below finds it. (No 2D canvas: no painter, no sky.)
  useLayoutEffect(() => {
    const [box, gradient, far] = [skyBox.current, skyGrad.current, skyFar.current];
    const painter = box && gradient && far ? createSkyPainter({ box, gradient, far }) : null;
    skyRef.current = painter;
    return () => {
      painter?.dispose();
      skyRef.current = null;
    };
  }, []);

  // A new light (the sun moved on, a light was chosen) eases the canvas as the tokens ease.
  useLayoutEffect(() => {
    skyRef.current?.look(skyLook, reduceRef.current);
    // The light's path on the Horizon's water follows the body the canvas shows (the tokens ease it).
    const path = lightPath(skyLook.sun);
    const style = root.current?.style;
    style?.setProperty('--w-path-x', `${path.x - 195}px`);
    style?.setProperty('--w-path-o', String(Math.round(path.strength * 100) / 100));
    style?.setProperty('--w-path', rgba(path.colour));
  }, [skyLook]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    parsRef.current = Array.from(el.querySelectorAll<SVGGElement>('[data-par]')).map((g) => ({
      g,
      k: Number(g.dataset.par),
      px: Number(g.dataset.px),
      panel: g.closest<HTMLElement>('.w-panel'),
    }));
    return cam.subscribe(applyFrame);
  }, [cam, applyFrame]);

  useLayoutEffect(() => {
    applyFrame(cam.get(), fit);
  }, [fit, cam, applyFrame]);

  const go = useCallback((p: Place) => void cam.go(p), [cam]);

  // The hint shows until the first drag, or for nine seconds.
  const [hint, setHint] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => whenStill(() => setHint(false)), HINT_MS);
    return () => clearTimeout(t);
  }, [whenStill]);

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
      d.last = d.axis === 'x' ? d.cx : d.cy;
      d.t = e.timeStamp;
      d.v = 0;
      setHint(false);
      cam.stop();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in tests may not map to an active pointer.
      }
    }
    const f = fitRef.current;
    const delta = d.axis === 'x' ? (dx / f.stageW) * W : (dy / f.stageH) * H;
    const raw = (d.axis === 'x' ? d.cx : d.cy) - delta;
    const v = d.axis === 'x' ? rubber(raw, 0, ROW_END, GIVE.x) : rubber(raw, COLUMN_TOP, COLUMN_END, GIVE.y);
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
    const vel = clamp(d.v, -3200, 3200);
    if (d.axis === 'x') {
      const start = ROW.reduce((a, b) => (Math.abs(b - d.cx) < Math.abs(a - d.cx) ? b : a));
      cam.release('x', vel, releaseTarget(s.x, vel, start, ROW, W));
    } else {
      const start = COLUMN.reduce((a, b) => (Math.abs(b - d.cy) < Math.abs(a - d.cy) ? b : a));
      cam.release('y', vel, releaseTarget(s.y, vel, start, COLUMN, H));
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
      // Mid-glide, a key goes on from where the camera is heading, not from where it set off.
      const s = cam.get();
      const p = s.target ?? nearest(s.x, s.y);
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

  // The cabin keeps your logbook: touching it opens the index of what you kept and sent. A bottle whose
  // follow-up is due opens it on that job's own page (`at`), with the nudge ready.
  const [logbook, setLogbook] = useState<{ open: boolean; at: string | null }>({ open: false, at: null });
  const openLogbook = useCallback(() => setLogbook({ open: true, at: null }), []);
  const sealedRef = useRef(false);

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
  const onDrift = useCallback((d: Drift) => {
    if (d.due) setLogbook({ open: true, at: d.app.jobId });
    else setDrift(d);
  }, []);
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
  const box = useMemo(() => svgBox(fit), [fit]);
  const boatIds = useSvgIds();
  const panelAt = (p: Place): CSSProperties => ({
    left: (STOPS[p].x / W) * fit.stageW,
    top: (STOPS[p].y / H) * fit.stageH,
  });

  const stageStyle = {
    '--stage-w': `${fit.stageW}px`,
    '--stage-h': `${fit.stageH}px`,
  } as CSSProperties;
  const hudStyle = {
    left: fit.colOx,
    top: 0,
    width: fit.colW,
    height: fit.stageH,
  } as CSSProperties;

  return (
    <LazyMotion features={domAnimation} strict>
      <div
        ref={root}
        className="world"
        data-time={time}
        style={palette as CSSProperties}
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
          <div className="w-backdrop" aria-hidden="true" />
          <div className="w-sky" aria-hidden="true" ref={skyBox}>
            <canvas className="w-sky-grad" ref={skyGrad} />
            <canvas className="w-sky-far" ref={skyFar} />
          </div>
          {/* The places and the boat rise and fall a little together, like a boat at anchor; it holds still while the camera moves. */}
          <div className="w-heave" ref={heave}>
            <m.div className="w-layer" style={{ x: layerX, y: layerY }}>
              <section
                className="w-panel"
                style={panelAt('port')}
                data-place="port"
                inert={here !== 'port'}
                aria-label="Port"
              >
                <PortM
                  fit={fit}
                  status={status}
                  lit={lit}
                  named={named}
                  ice={ice}
                  sail={(cvTemplates.data?.templates.length ?? 0) > 0}
                  sweep={sweep}
                  onTouch={nameStation}
                  onStation={onStation}
                />
              </section>
              <section
                className="w-panel"
                style={panelAt('shore')}
                data-place="shore"
                inert={here !== 'shore'}
                aria-label="Shore"
              >
                <ShoreM
                  fit={fit}
                  counts={counts}
                  furthest={furthest(counts)}
                  bottle={bottle !== null && !bottleRead}
                  bottleLabel={bottle ? `A bottle from ${bottle.company}` : ''}
                  onBottle={onBottle}
                />
              </section>
              <section
                className="w-panel"
                style={panelAt('surface')}
                data-place="surface"
                inert={here !== 'surface'}
                aria-label="Surface"
              >
                <SurfaceM fit={fit} floats={line.floats} below={line.below} fates={fates} onFloat={onFloat} />
              </section>
              <section
                className="w-panel"
                style={panelAt('sea')}
                data-place="sea"
                inert={here !== 'sea'}
                aria-label="Out at sea"
              >
                <SeaM
                  fit={fit}
                  bottles={sea.bottles}
                  total={sea.total}
                  nudge={sea.nudge}
                  onBottle={onDrift}
                />
              </section>
              <section
                className="w-panel"
                style={panelAt('horizon')}
                data-place="horizon"
                inert={here !== 'horizon'}
                aria-label="Horizon"
              >
                <HorizonM fit={fit} edge={edge.edge} />
              </section>
              <section
                className="w-panel"
                style={panelAt('sky')}
                data-place="sky"
                inert={here !== 'sky'}
                aria-label="Sky"
              >
                <SkyM fit={fit} tide={tide} />
              </section>
              <section
                className="w-panel"
                style={panelAt('shallows')}
                data-place="shallows"
                inert={here !== 'shallows'}
                aria-label="Shallows"
              >
                <ShallowsM fit={fit} near={shallow.near} total={shallow.total} onStone={onStone} />
              </section>
              <section
                className="w-panel"
                style={panelAt('deep')}
                data-place="deep"
                inert={here !== 'deep'}
                aria-label="Deep"
              >
                <DeepM
                  fit={fit}
                  weights={weights}
                  total={deep.total}
                  reading={deepReading}
                  onWeight={onWeight}
                />
              </section>
              <section
                className="w-panel"
                style={panelAt('seabed')}
                data-place="seabed"
                inert={here !== 'seabed'}
                aria-label="Seabed"
              >
                <SeabedM fit={fit} shown={bed.shown} total={bed.total} onSunk={onSunk} />
              </section>
            </m.div>

            <svg className="w-boat" viewBox={box.viewBox} aria-hidden="true">
              <Defs id={boatIds.id} />
              <g ref={boat} style={{ transformOrigin: '96px 384px' }}>
                <Boat id={boatIds.id} hold={hold} onCabin={openLogbook} />
              </g>
            </svg>
            <button type="button" className="vh" onClick={openLogbook}>
              {hold > 0 ? `Open your logbook, ${hold} kept` : 'Open your logbook'}
            </button>
          </div>
          <div className="w-tint" ref={tint} aria-hidden="true" />
          <svg className="w-diver" ref={diver} viewBox={box.viewBox} aria-hidden="true">
            <defs>
              <radialGradient id="w-diver-rad">
                <stop offset="0" className="c-lamp" stopOpacity="0.9" />
                <stop offset="0.35" className="c-lamp" stopOpacity="0.35" />
                <stop offset="1" className="c-lamp" stopOpacity="0" />
              </radialGradient>
            </defs>
            <g ref={diverLine} style={{ transformOrigin: '0px 0px' }}>
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={1}
                vectorEffect="non-scaling-stroke"
                className="s-line"
                strokeWidth={1}
                opacity={0.7}
              />
            </g>
            <g ref={diverLamp}>
              <circle
                ref={diverGlow}
                cx={0}
                cy={9}
                r={100}
                fill="url(#w-diver-rad)"
                className="w-diver-glow"
              />
              <rect x={-2.5} y={-2} width={5} height={5} className="f-ink" />
              <path d="M-5 3 h10 l-1 -1.6 h-8 z" className="f-ink" />
              <rect x={-4.2} y={3.5} width={8.4} height={12} rx={2} className="f-lamp" />
              <rect x={-4.8} y={15.5} width={9.6} height={2} className="f-ink" />
            </g>
          </svg>
          <div className="w-fog" ref={fog} aria-hidden="true">
            <svg viewBox={box.viewBox} aria-hidden="true">
              <defs>
                <radialGradient id="w-fog-rad" cx="50%" cy="50%" r="68%">
                  <stop offset="0" className="c-fog" stopOpacity="0.15" />
                  <stop offset="0.6" className="c-fog" stopOpacity="0.55" />
                  <stop offset="1" className="c-fog" stopOpacity="0.88" />
                </radialGradient>
              </defs>
              <rect x={box.x0} y={box.y0} width={box.fullW} height={box.fullH} fill="url(#w-fog-rad)" />
            </svg>
          </div>
        </div>

        <div className="w-hud" style={hudStyle} data-dark={dark ? '' : undefined}>
          <div className="w-head" aria-live="polite">
            <m.div
              key={here}
              initial={reduce ? false : { opacity: 0.35, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduce ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
            >
              <p className="w-place">{PLACE_NAMES[here]}</p>
              <h1 className="w-title">{head.title}</h1>
              <p className="w-sub">{head.sub}</p>
            </m.div>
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
          {HINTS[here].map((h, i) => (
            <button
              key={h.label}
              type="button"
              className="w-board"
              data-dir={h.dir}
              style={{ ...hintStyle(h, fit), '--dl': `${-1.7 * (i + 1)}s` } as CSSProperties}
              onClick={() => go(h.to)}
            >
              <span className="w-board-name">{h.label}</span>
              {h.sub && <span className="w-board-sub">{h.sub}</span>}
            </button>
          ))}
          <AnimatePresence>
            {hint && (
              <m.p
                className="w-pill"
                role="status"
                initial={reduce ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: reduce ? 0 : 0.28 }}
              >
                Drag sideways to sail, down to dive
              </m.p>
            )}
          </AnimatePresence>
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
        <WetNote
          job={caught}
          onDecided={onDecided}
          onClose={releaseCatch}
          onRead={(j) => {
            releaseCatch();
            setReading(j);
          }}
        />
        <Logbook
          open={logbook.open}
          at={logbook.at}
          entries={entries ?? []}
          jobs={all ?? []}
          onClose={() => {
            setLogbook({ open: false, at: null });
            // Sealing a letter marks it sent: the lantern flares warm once the page is shut and the boat is in view.
            if (sealedRef.current) {
              sealedRef.current = false;
              window.setTimeout(() => flareLantern(boat.current, reduceRef.current), 260);
            }
          }}
          onSealed={() => {
            sealedRef.current = true;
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
    </LazyMotion>
  );
}
