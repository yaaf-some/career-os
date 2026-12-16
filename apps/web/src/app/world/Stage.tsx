import { useQueries } from '@tanstack/react-query';
import {
  type CSSProperties,
  lazy,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  api,
  type Job,
  useCvTemplates,
  useFacts,
  useFit,
  useJobs,
  usePlace,
  usePolicy,
  useSources,
  useTemplates,
  useTracker,
  useUsage,
} from '@/api/api';
import { AddJobSheet } from '../AddJob';
import { lampOf } from '../accents';
import { useShell } from '../context';
import { stepUpLanded } from '../stepUp';
import posterUrl from './art/boat-night-poster.webp';
import { Chart } from './Chart';
import { Cues } from './Cues';
import { usePlaceCrossfade } from './crossfade';
import { HarbourSheet } from './HarbourSheets';
import { Logbook } from './Logbook';
import { SunkLog } from './Logbooks';
import { paletteAt, paletteOf, sunAt, sunFromClock, timeOf } from './light';
import { WetNote } from './Note';
import {
  bottleOf,
  cuesFrom,
  deepJobs,
  type HarbourBuildingId,
  harbourLit,
  headFor,
  holdCount,
  horizonOf,
  type Light,
  lineJobs,
  type Place,
  readLight,
  type Sunk,
  saveLight,
  seaBottles,
  seabedOf,
  shallowJobs,
  shoreCounts,
  stoneOf,
  sunkName,
  sunkWhen,
  themeColorFor,
  tideOf,
  waitingPlaces,
  weatherOf,
  weightNote,
  weightsOf,
} from './scene';
import { useShared } from './shared';
import {
  type BayBottle,
  type BayBuoy,
  type BayReefStone,
  BELOW_ANCHOR,
  type BoatState,
  CAST_RANGE,
  type CatchRing,
  computeCameraPose,
  createBoatState,
  createCatchRing,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  deconflictPills,
  HARBOUR,
  HARBOUR_ANCHOR,
  HARBOUR_BUILDINGS,
  isCatchSweetSpot,
  isInHarbourZone,
  OPEN_WATER_ANCHOR,
  OPEN_WATER_THRESHOLD_X,
  parseLookdevParams,
  placeBottles,
  placeBuoys,
  placeReefStones,
  placeSeabedItems,
  placeWeights,
  projectWorldPoint,
  type ScreenPill,
  stepCatchRing,
  type WorldTuning,
  waveHeight,
} from './stage/bay';
import type { Backend, BoatScene, HudScreenSpots, SceneTelemetry } from './stage/boatScene';
import { TagText } from './TagText';
import './stage/stage.css';

const TechInspector = lazy(() => import('./TechInspector'));
const A2HS_KEY = 'career-os-a2hs-dismissed';

function shouldShowA2hs(stats: boolean, debug: boolean): boolean {
  if (stats || debug || typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ios = /(iPhone|iPad|iPod)/i.test(navigator.userAgent);
  if (!ios) return false;
  const navStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const mediaStandalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  if (navStandalone || mediaStandalone) return false;
  try {
    return localStorage.getItem(A2HS_KEY) !== '1';
  } catch {
    return true;
  }
}

type Shown = 'poster' | 'live';
type Fate = 'deck' | 'hold' | 'back';
type Depth = 'surface' | 'below' | 'seabed';

/** True when the browser offers WebGPU or WebGL 2; without either the poster stays. */
function canDraw(): boolean {
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) return true;
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

const FISH_ICON = 'M0 0 C5 -4 14 -4 19 0 C14 4 5 4 0 0 Z M18 0 L24 -4 L22 0 L24 4 Z';

/** Describe a circle SVG arc from angle `start` spanning `span` radians on radius `r` centered at `(cx, cy)`. */
function arcPath(cx: number, cy: number, r: number, start: number, span: number): string {
  const x1 = cx + Math.cos(start) * r;
  const y1 = cy + Math.sin(start) * r;
  const end = start + span;
  const x2 = cx + Math.cos(end) * r;
  const y2 = cy + Math.sin(end) * r;
  const large = span > Math.PI ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Near-miss job hovering on an underwater reef stone with its missing skill stone. */
function StoneButton({
  stone,
  fb,
  btnRef,
  onOpen,
}: {
  stone: BayReefStone;
  fb: { x: number; y: number; visible: boolean };
  btnRef: (el: HTMLButtonElement | null) => void;
  onOpen: (job: Job) => void;
}) {
  const fit = useFit(stone.job.id);
  const s = stoneOf(fit.data);
  const label = fit.isPending
    ? 'Reading what holds it'
    : s
      ? `${s.skill} holds it under`
      : 'Nothing found holding it';
  return (
    <button
      ref={btnRef}
      type="button"
      className="wl-stone-tag"
      hidden={!fb.visible}
      style={{
        transform: `translate3d(${fb.x.toFixed(1)}px, ${fb.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
      }}
      onClick={() => onOpen(stone.job)}
    >
      <TagText job={stone.job} />
      {s && <span className="wl-stone-ink">{s.skill}</span>}
      <span className="vh"> · {label}.</span>
    </button>
  );
}

/**
 * The Boat (`W3b`, #526): zoomed-out ~28° 3/4 sculpted 3D continuous bay (`three/webgpu` + TSL
 * Gerstner ocean, Harbour headland & rotating lighthouse, abyssal leviathan, split-screen floating
 * joystick & upper camera orbit, diegetic buoys with Dredge timing-ring catch -> WetNote -> Logbook).
 */
export default function Stage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<BoatScene | null>(null);
  const [shown, setShown] = useState<Shown>('poster');
  const [backend, setBackend] = useState<Backend | 'none'>('none');
  const [fps, setFps] = useState(0);
  const [losses, setLosses] = useState(0);
  const [size, setSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 390,
    h: typeof window !== 'undefined' ? window.innerHeight : 844,
  }));

  const params = new URLSearchParams(window.location.search);
  const forceWebGL = params.get('renderer') === 'webgl';
  const stats = params.has('stats');
  const debug = params.has('debug');
  const lookdev = useMemo(() => parseLookdevParams(window.location.search), []);
  const [still] = useState(reduceMotion);
  const { phase: xfadePhase, transition: xfade } = usePlaceCrossfade(still);
  const shell = useShell();
  const lamp = lampOf(shell.accent);
  const [telemetry, setTelemetry] = useState<SceneTelemetry>({
    backend: 'none',
    fps: 0,
    frameMs: 16.6,
    dpr: 1,
    drawCalls: 0,
    paused: false,
  });
  const [dayOverride, setDayOverride] = useState<number | null>(null);
  const [swellOverride, setSwellOverride] = useState<number | null>(null);
  const [tuning, setTuning] = useState<WorldTuning>(() => DEFAULT_WORLD_TUNING);
  const [a2hsOpen, setA2hsOpen] = useState(() => shouldShowA2hs(stats, debug));
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const wakeWantedRef = useRef(false);

  const jobs = useJobs();
  const tracker = useTracker();
  const place = usePlace();
  const sources = useSources();
  const policy = usePolicy();
  const cvTemplates = useCvTemplates();
  const templates = useTemplates();
  const usage = useUsage();
  const facts = useFacts();
  const all = jobs.data?.jobs ?? [];
  const entries = tracker.data?.entries ?? [];
  const line = useMemo(() => lineJobs(all), [all]);
  const shallow = useMemo(() => shallowJobs(all), [all]);
  const hold = useMemo(() => holdCount(entries), [entries]);
  const sentCount = useMemo(
    () => entries.filter((e) => e.stage !== 'shortlisted' && e.stage !== 'closed').length,
    [entries],
  );
  const counts = useMemo(() => shoreCounts(entries), [entries]);
  const repliedCount = counts[1] ?? 0;
  const bottle = useMemo(() => bottleOf(entries), [entries]);
  const bottleId = bottle?.applicationId ?? null;
  const [bottleSeenId, setBottleSeenId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('career-os-world-bottle');
    } catch {
      return null;
    }
  });
  const replyUnread = bottleId !== null && bottleSeenId !== bottleId;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const tide = useMemo(() => tideOf(all, jobs.data?.total ?? all.length, now), [all, jobs.data?.total, now]);
  const sea = useMemo(() => seaBottles(entries, now), [entries, now]);
  const edge = useMemo(() => horizonOf(entries, now), [entries, now]);
  const weather = useMemo(() => weatherOf(entries, now), [entries, now]);
  const swell = weather.swell;

  const litBuildings = useMemo(
    () =>
      harbourLit({
        sources: sources.data,
        facts: facts.data,
        templates: templates.data,
        cvTemplates: cvTemplates.data,
        usage: usage.data,
        accentLabel: shell.accent,
        policy: policy.data,
        unread: tide.mist,
        replyUnread,
      }),
    [
      sources.data,
      facts.data,
      templates.data,
      cvTemplates.data,
      usage.data,
      shell.accent,
      policy.data,
      tide.mist,
      replyUnread,
    ],
  );
  const harbourLitFlags = useMemo(
    () => ({
      lighthouse: litBuildings.lighthouse !== null,
      boathouse: litBuildings.boathouse !== null,
      office: litBuildings.office !== null,
      urgent: (usage.data?.credentials.lines.length ?? 0) > 0,
    }),
    [litBuildings, usage.data?.credentials.lines.length],
  );

  // Solar light progression (usePlace -> clock -> optional Chart light pin).
  const [lightChoice, setLightChoice] = useState<Light>(() => readLight());
  const sun = useMemo(
    () => (place.data?.place ? sunAt(now, place.data.place) : sunFromClock(now)),
    [place.data, now],
  );
  const activeTime = lightChoice === 'auto' ? timeOf(sun) : lightChoice;
  const dayMix = useMemo(() => {
    if (lightChoice !== 'auto') {
      return lightChoice === 'day' ? 1 : lightChoice === 'dawn' ? 0.45 : lightChoice === 'dusk' ? 0.32 : 0;
    }
    return clamp01((sun.alt + 10) / 30);
  }, [lightChoice, sun.alt]);
  const worldTokens = useMemo(
    () => (lightChoice === 'auto' ? paletteAt(sun) : paletteOf(lightChoice)),
    [lightChoice, sun],
  );

  const waiting = useMemo(
    () =>
      waitingPlaces({
        reply: replyUnread,
        due: sea.due,
        fresh: line.floats.length,
        edge: edge.total,
        under: shallow.total,
      }),
    [replyUnread, sea.due, line.floats.length, edge.total, shallow.total],
  );
  const deep = useMemo(() => deepJobs(all), [all]);
  const seabed = useMemo(() => seabedOf(all, entries), [all, entries]);
  const [depth, setDepth] = useState<Depth>('surface');
  const depthRef = useRef<Depth>(depth);
  depthRef.current = depth;
  const below = depth !== 'surface';
  const [openWater, setOpenWater] = useState(false);
  const [harbourZone, setHarbourZone] = useState(() => stepUpLanded() !== null);
  const harbourZoneRef = useRef(harbourZone);
  harbourZoneRef.current = harbourZone;
  const [activeBuilding, setActiveBuilding] = useState<HarbourBuildingId | null>(() =>
    stepUpLanded() ? 'lighthouse' : null,
  );
  const deepFits = useQueries({
    queries: deep.read.map((j) => ({
      queryKey: ['fit', j.id] as const,
      queryFn: () => api.fit(j.id),
      enabled: below,
    })),
  });
  const weights = useMemo(
    () => weightsOf(deep.read.map((job, i) => ({ job, fit: deepFits[i]?.data }))),
    [deep.read, deepFits],
  );
  const nearStones = useMemo(() => placeReefStones(shallow.near), [shallow.near]);
  const bayWeights = useMemo(() => placeWeights(weights), [weights]);
  const baySeabed = useMemo(() => placeSeabedItems(seabed.shown), [seabed.shown]);

  const herePlace: Place =
    depth === 'seabed'
      ? 'seabed'
      : depth === 'below'
        ? 'shallows'
        : harbourZone
          ? 'port'
          : openWater
            ? 'sea'
            : 'surface';
  const cues = useMemo(() => cuesFrom(herePlace, waiting), [herePlace, waiting]);
  const head = headFor(herePlace, {
    lineTotal: line.total,
    hold,
    nearTotal: shallow.total,
    sent: harbourZone ? counts[0] : sea.total,
    replied: repliedCount,
    bottle,
    bottleRead: !replyUnread,
    drifting: sea.total,
    nudges: sea.due,
    edge: edge.total,
    edgeDays: edge.edge?.days ?? 0,
    tideWeek: tide.weeks[tide.weeks.length - 1],
    tideUsual: tide.usual,
    deepTotal: deep.total,
    deepReading: below && deepFits.some((q) => q.isPending),
    passed: seabed.passed,
    closed: seabed.closed,
    loading: jobs.isPending || tracker.isPending,
  });

  const [fates, setFates] = useState<Record<string, Fate>>({});
  const visibleFloats = useMemo(
    () => line.floats.filter((j) => fates[j.id] === undefined),
    [line.floats, fates],
  );
  const buoys = useMemo(() => placeBuoys(visibleFloats), [visibleFloats]);
  const bayBottles = useMemo(() => placeBottles(sea.bottles, edge.edge), [sea.bottles, edge.edge]);
  const [caught, setCaught] = useState<Job | null>(null);
  const [liftedSkill, setLiftedSkill] = useState<string | null>(null);
  const liftedWeight = useMemo(
    () => (liftedSkill ? (weights.find((w) => w.skill === liftedSkill) ?? null) : null),
    [liftedSkill, weights],
  );
  const [activeSunk, setActiveSunk] = useState<Sunk | null>(null);
  const [ring, setRing] = useState<CatchRing | null>(null);
  const ringRef = useRef<CatchRing | null>(null);
  ringRef.current = ring;
  const ringNeedleRef = useRef<SVGCircleElement>(null);

  const boatPosRef = useRef<BoatState>(createBoatState());
  const pendingCastRef = useRef<BayBuoy | null>(null);
  const pendingBottleRef = useRef<BayBottle | null>(null);
  const pendingBuildingRef = useRef<HarbourBuildingId | null>(null);
  const cabinBtnRef = useRef<HTMLButtonElement>(null);
  const harbourBtnRef = useRef<HTMLButtonElement>(null);
  const buoyBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const bottleBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const buildingBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const stoneBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const weightBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const seabedBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [logbook, setLogbook] = useState<{ open: boolean; at: string | null }>({ open: false, at: null });
  const sealedRef = useRef(false);
  const [chart, setChart] = useState(false);

  // A job shared to the app (share sheet or iPhone Shortcut, docs/runbooks/add-a-job.md) opens AddJobSheet.
  const shared = useShared();
  const [adding, setAdding] = useState(shared !== null);

  // Split-screen joystick & upper camera orbit gesture tracking.
  const [joyVisual, setJoyVisual] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const gestureRef = useRef<
    | { kind: 'joy'; id: number; ox: number; oy: number }
    | { kind: 'orbit'; id: number; lx: number; ly: number }
    | null
  >(null);

  // Deterministic initial screen projection before WebGL/WebGPU renders (keeps jsdom/poster layout exact).
  const fallbackSpots = useMemo(() => {
    const sampleBoat =
      shown === 'poster'
        ? below
          ? BELOW_ANCHOR
          : harbourZone
            ? HARBOUR_ANCHOR
            : openWater
              ? OPEN_WATER_ANCHOR
              : boatPosRef.current
        : boatPosRef.current;
    const cam = computeCameraPose(
      sampleBoat.x,
      sampleBoat.z,
      DEFAULT_ORBIT.yaw,
      DEFAULT_ORBIT.pitch,
      depth === 'seabed' ? 2 : depth === 'below' ? 1 : 0,
      size.w / Math.max(1, size.h),
    );
    const cabinP = projectWorldPoint(sampleBoat.x, 0.5, sampleBoat.z, cam, size.w, size.h);
    const harbourP = projectWorldPoint(HARBOUR.x + 1.4, 1.35, HARBOUR.z + 1.2, cam, size.w, size.h);
    const rawBuoyList = buoys.map((b) => {
      const p = projectWorldPoint(b.x, waveHeight(b.x, b.z, 0, swell) + 0.35, b.z, cam, size.w, size.h);
      const visible =
        !below &&
        !harbourZone &&
        p.visible &&
        p.x >= -12 &&
        p.x <= size.w + 12 &&
        p.y >= 40 &&
        p.y <= size.h + 12;
      return { id: `buoy:${b.id}`, rawId: b.id, x: p.x, y: p.y, visible };
    });
    const rawBottleList = bayBottles.map((b) => {
      const p = projectWorldPoint(b.x, waveHeight(b.x, b.z, 0, swell) + 0.28, b.z, cam, size.w, size.h);
      const visible =
        !below &&
        !harbourZone &&
        p.visible &&
        p.x >= -12 &&
        p.x <= size.w + 12 &&
        p.y >= 40 &&
        p.y <= size.h + 12;
      return { id: `bottle:${b.id}`, rawId: b.id, x: p.x, y: p.y, visible };
    });
    const rawBuildingList = HARBOUR_BUILDINGS.map((b) => {
      const p = projectWorldPoint(b.x, b.y, b.z, cam, size.w, size.h);
      const visible =
        !below &&
        harbourZone &&
        p.visible &&
        p.x >= -12 &&
        p.x <= size.w + 12 &&
        p.y >= 40 &&
        p.y <= size.h + 12;
      return { id: `bld:${b.id}`, rawId: b.id, x: p.x, y: p.y, visible };
    });
    const rawStoneList = nearStones.map((s) => {
      const p = projectWorldPoint(s.x, s.y + 0.2, s.z, cam, size.w, size.h);
      const visible = depth === 'below' && p.visible;
      return { id: `stone:${s.id}`, rawId: s.id, x: p.x, y: Math.max(196, p.y), visible };
    });
    const rawWeightList = bayWeights.map((wt) => {
      const p = projectWorldPoint(wt.x, wt.y + 0.25, wt.z, cam, size.w, size.h);
      const visible = depth === 'below' && p.visible;
      return { id: `weight:${wt.id}`, rawId: wt.id, x: p.x, y: Math.max(240, p.y), visible };
    });
    const rawSeabedList = baySeabed.map((sb) => {
      const p = projectWorldPoint(sb.x, sb.y + 0.14, sb.z, cam, size.w, size.h);
      const visible = depth === 'seabed' && p.visible;
      return { id: `seabed:${sb.id}`, rawId: sb.id, x: p.x, y: Math.max(210, p.y), visible };
    });
    const cabinAnchor = {
      id: 'cabin',
      x: Math.max(40, Math.min(size.w - 40, cabinP.x)),
      y: Math.max(110, Math.min(size.h - 48, cabinP.y)),
    };
    const harbourAnchor = {
      id: 'harbour',
      x: Math.max(54, Math.min(size.w - 54, harbourP.x)),
      y: Math.max(106, Math.min(size.h - 60, harbourP.y)),
    };
    const anchors = below ? [] : harbourZone ? [cabinAnchor] : [cabinAnchor, harbourAnchor];
    const visiblePills = [
      ...rawBuoyList,
      ...rawBottleList,
      ...rawBuildingList,
      ...rawStoneList,
      ...rawWeightList,
      ...rawSeabedList,
    ]
      .filter((p) => p.visible)
      .map(({ id, x, y }) => ({ id, x, y }));
    const resolved = deconflictPills(visiblePills, size.w, size.h, 144, 54, anchors);
    const resolvedMap = new Map(resolved.map((p) => [p.id, p]));
    return {
      cabin: { x: cabinAnchor.x, y: cabinAnchor.y },
      harbour: { x: harbourAnchor.x, y: harbourAnchor.y },
      buoys: Object.fromEntries(
        rawBuoyList.map((b) => {
          const placed = resolvedMap.get(b.id);
          return [b.rawId, { x: placed?.x ?? b.x, y: placed?.y ?? b.y, visible: b.visible }];
        }),
      ),
      bottles: Object.fromEntries(
        rawBottleList.map((b) => {
          const placed = resolvedMap.get(b.id);
          return [b.rawId, { x: placed?.x ?? b.x, y: placed?.y ?? b.y, visible: b.visible }];
        }),
      ),
      buildings: Object.fromEntries(
        rawBuildingList.map((b) => {
          const placed = resolvedMap.get(b.id);
          return [b.rawId, { x: placed?.x ?? b.x, y: placed?.y ?? b.y, visible: b.visible }];
        }),
      ),
      stones: Object.fromEntries(
        rawStoneList.map((s) => {
          const placed = resolvedMap.get(s.id);
          return [s.rawId, { x: placed?.x ?? s.x, y: placed?.y ?? s.y, visible: s.visible }];
        }),
      ),
      weights: Object.fromEntries(
        rawWeightList.map((wt) => {
          const placed = resolvedMap.get(wt.id);
          return [wt.rawId, { x: placed?.x ?? wt.x, y: placed?.y ?? wt.y, visible: wt.visible }];
        }),
      ),
      seabed: Object.fromEntries(
        rawSeabedList.map((sb) => {
          const placed = resolvedMap.get(sb.id);
          return [sb.rawId, { x: placed?.x ?? sb.x, y: placed?.y ?? sb.y, visible: sb.visible }];
        }),
      ),
    };
  }, [
    buoys,
    bayBottles,
    nearStones,
    bayWeights,
    baySeabed,
    size.w,
    size.h,
    depth,
    below,
    openWater,
    harbourZone,
    shown,
    swell,
  ]);

  const applyHudSpots = useCallback(
    (spots: HudScreenSpots) => {
      const w = size.w;
      const h = size.h;
      const d = depthRef.current;
      const inBelow = d !== 'surface';
      const inHarbour = harbourZoneRef.current;
      const anchors: ScreenPill[] = [];
      if (!inBelow) {
        const cabinEl = cabinBtnRef.current;
        if (cabinEl && spots.cabin.visible) {
          const cx = Math.max(36, Math.min(w - 36, spots.cabin.x));
          const cy = Math.max(104, Math.min(h - 40, spots.cabin.y));
          cabinEl.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) translate(-50%, -50%)`;
          anchors.push({ id: 'cabin', x: cx, y: cy });
        }
        const harEl = harbourBtnRef.current;
        if (harEl && spots.harbour.visible) {
          const hx = Math.max(48, Math.min(w - 48, spots.harbour.x));
          const hy = Math.max(100, Math.min(h - 48, spots.harbour.y));
          harEl.style.transform = `translate3d(${hx.toFixed(1)}px, ${hy.toFixed(1)}px, 0) translate(-50%, -50%)`;
          anchors.push({ id: 'harbour', x: hx, y: hy });
        }
      }
      const rawPills: ScreenPill[] = [];
      for (const [id, p] of Object.entries(spots.buoys)) {
        const btn = buoyBtnRefs.current[id];
        if (!inBelow && !inHarbour && p.visible) {
          rawPills.push({ id: `buoy:${id}`, x: p.x, y: p.y });
        } else if (btn) {
          btn.hidden = true;
        }
      }
      for (const [id, p] of Object.entries(spots.bottles)) {
        const btn = bottleBtnRefs.current[id];
        if (!inBelow && !inHarbour && p.visible) {
          rawPills.push({ id: `bottle:${id}`, x: p.x, y: p.y });
        } else if (btn) {
          btn.hidden = true;
        }
      }
      for (const [id, p] of Object.entries(spots.buildings)) {
        const btn = buildingBtnRefs.current[id];
        if (!inBelow && inHarbour && p.visible) {
          rawPills.push({ id: `bld:${id}`, x: p.x, y: p.y });
        } else if (btn) {
          btn.hidden = true;
        }
      }
      for (const [id, p] of Object.entries(spots.stones)) {
        const btn = stoneBtnRefs.current[id];
        if (d === 'below' && p.visible) {
          rawPills.push({ id: `stone:${id}`, x: p.x, y: Math.max(196, p.y) });
        } else if (btn) {
          btn.hidden = true;
        }
      }
      for (const [id, p] of Object.entries(spots.weights)) {
        const btn = weightBtnRefs.current[id];
        if (d === 'below' && p.visible) {
          rawPills.push({ id: `weight:${id}`, x: p.x, y: Math.max(240, p.y) });
        } else if (btn) {
          btn.hidden = true;
        }
      }
      for (const [id, p] of Object.entries(spots.seabed)) {
        const btn = seabedBtnRefs.current[id];
        if (d === 'seabed' && p.visible) {
          rawPills.push({ id: `seabed:${id}`, x: p.x, y: Math.max(210, p.y) });
        } else if (btn) {
          btn.hidden = true;
        }
      }
      const placed = deconflictPills(rawPills, w, h, 144, 54, anchors);
      for (const p of placed) {
        const btn = p.id.startsWith('bottle:')
          ? bottleBtnRefs.current[p.id.slice(7)]
          : p.id.startsWith('bld:')
            ? buildingBtnRefs.current[p.id.slice(4)]
            : p.id.startsWith('stone:')
              ? stoneBtnRefs.current[p.id.slice(6)]
              : p.id.startsWith('weight:')
                ? weightBtnRefs.current[p.id.slice(7)]
                : p.id.startsWith('seabed:')
                  ? seabedBtnRefs.current[p.id.slice(7)]
                  : buoyBtnRefs.current[p.id.slice(5)];
        if (btn) {
          btn.hidden = false;
          btn.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        }
      }
    },
    [size.w, size.h],
  );
  const applyHudRef = useRef(applyHudSpots);
  applyHudRef.current = applyHudSpots;

  // Track viewport resize cleanly.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const w = el.clientWidth || window.innerWidth;
      const h = el.clientHeight || window.innerHeight;
      setSize((cur) => (cur.w === w && cur.h === h ? cur : { w, h }));
    };
    sync();
    return watchSize(el, sync);
  }, []);

  // Sync browser chrome theme-color with active solar sky / depth.
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    meta?.setAttribute('content', themeColorFor(activeTime, herePlace));
    return () => meta?.setAttribute('content', '#040d14');
  }, [activeTime, herePlace]);

  // Screen Wake Lock on first interaction + automatic re-acquire on visibility return.
  useEffect(() => {
    type WakeNavigator = Navigator & {
      wakeLock?: { request?: (kind: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    const wl = (navigator as WakeNavigator).wakeLock;
    if (!wl?.request) return;

    const requestLock = async () => {
      if (document.hidden || wakeLockRef.current) return;
      try {
        wakeLockRef.current = await wl.request('screen');
      } catch {
        // Ignored when battery saver or browser policy declines wake lock.
      }
    };

    const onFirstTouch = () => {
      wakeWantedRef.current = true;
      void requestLock();
    };
    const onVisibility = () => {
      if (document.hidden) {
        wakeLockRef.current = null;
      } else if (wakeWantedRef.current) {
        void requestLock();
      }
    };

    window.addEventListener('pointerdown', onFirstTouch, { once: true, passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointerdown', onFirstTouch);
      document.removeEventListener('visibilitychange', onVisibility);
      void wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
    };
  }, []);

  // Sync reactive uniforms into live Three.js scene without restarting WebGPU/WebGL context.
  useEffect(() => {
    sceneRef.current?.setLamp(lamp.glow);
  }, [lamp]);
  useEffect(() => {
    sceneRef.current?.setSolar(dayMix, swell, weather.starry);
  }, [dayMix, swell, weather.starry]);
  useEffect(() => {
    sceneRef.current?.setSolarOverride(dayOverride, swellOverride);
  }, [dayOverride, swellOverride]);
  useEffect(() => {
    sceneRef.current?.setTuning(tuning);
  }, [tuning]);
  useEffect(() => {
    sceneRef.current?.setMilestones(hold, sentCount, repliedCount);
  }, [hold, sentCount, repliedCount]);
  useEffect(() => {
    sceneRef.current?.setHarbourState(harbourLitFlags);
  }, [harbourLitFlags]);
  useEffect(() => {
    sceneRef.current?.setBuoys(buoys);
  }, [buoys]);
  useEffect(() => {
    sceneRef.current?.setBottles(bayBottles);
  }, [bayBottles]);
  useEffect(() => {
    sceneRef.current?.setNearStones(nearStones);
  }, [nearStones]);
  useEffect(() => {
    sceneRef.current?.setWeights(bayWeights);
  }, [bayWeights]);
  useEffect(() => {
    sceneRef.current?.setSeabedItems(baySeabed);
  }, [baySeabed]);
  useEffect(() => {
    sceneRef.current?.setBelow(depth);
  }, [depth]);

  const initRef = useRef({
    lamp: lamp.glow,
    dayMix,
    swell,
    starry: weather.starry,
    hold,
    sentCount,
    repliedCount,
    harbourLit: harbourLitFlags,
    buoys,
    bottles: bayBottles,
    nearStones,
    weights: bayWeights,
    seabedItems: baySeabed,
    tuning,
  });
  initRef.current = {
    lamp: lamp.glow,
    dayMix,
    swell,
    starry: weather.starry,
    hold,
    sentCount,
    repliedCount,
    harbourLit: harbourLitFlags,
    buoys,
    bottles: bayBottles,
    nearStones,
    weights: bayWeights,
    seabedItems: baySeabed,
    tuning,
  };

  const startCatchRingFor = useCallback((b: BayBuoy) => {
    setFates((f) => ({ ...f, [b.id]: 'deck' }));
    sceneRef.current?.setCastLine(b.id);
    sceneRef.current?.triggerPulse(true);
    setRing(createCatchRing(b.job, b.highFit));
  }, []);

  // Boot lazy `three/webgpu` scene.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !canDraw()) return;
    let live: BoatScene | null = null;
    let unwatch: (() => void) | null = null;
    let gone = false;
    let retried = false;

    const begin = async () => {
      try {
        const { startBoatScene } = await import('./stage/boatScene');
        if (gone) return;
        const snap = initRef.current;
        const scene = await startBoatScene(el, {
          still: lookdev ? false : still,
          forceWebGL,
          lookdev,
          tuning: snap.tuning,
          lamp: snap.lamp,
          dayMix: snap.dayMix,
          swell: snap.swell,
          starry: snap.starry,
          holdCount: snap.hold,
          sentCount: snap.sentCount,
          repliedCount: snap.repliedCount,
          harbourLit: snap.harbourLit,
          buoys: snap.buoys,
          bottles: snap.bottles,
          nearStones: snap.nearStones,
          weights: snap.weights,
          seabedItems: snap.seabedItems,
          onShown: () => setShown('live'),
          onFps: setFps,
          onTelemetry: setTelemetry,
          onHudUpdate: (spots) => applyHudRef.current(spots),
          onBoatUpdate: (bState) => {
            boatPosRef.current = bState;
            const inSea = bState.x >= OPEN_WATER_THRESHOLD_X;
            const inHarbour = isInHarbourZone(bState.x, bState.z);
            setOpenWater((prev) => (prev === inSea ? prev : inSea));
            setHarbourZone((prev) => (prev === inHarbour ? prev : inHarbour));
            const pending = pendingCastRef.current;
            if (pending && Math.hypot(bState.x - pending.x, bState.z - pending.z) <= CAST_RANGE) {
              pendingCastRef.current = null;
              scene.setAutoTarget(null);
              startCatchRingFor(pending);
            }
            const pendingBottle = pendingBottleRef.current;
            if (
              pendingBottle &&
              Math.hypot(bState.x - pendingBottle.x, bState.z - pendingBottle.z) <= CAST_RANGE + 0.8
            ) {
              pendingBottleRef.current = null;
              scene.setAutoTarget(null);
              setLogbook({ open: true, at: pendingBottle.drift.app.jobId });
            }
            const pendingBld = pendingBuildingRef.current;
            if (pendingBld && isInHarbourZone(bState.x, bState.z)) {
              pendingBuildingRef.current = null;
              scene.setAutoTarget(null);
              setActiveBuilding(pendingBld);
            }
          },
          onLost: () => {
            setShown('poster');
            setLosses((n) => n + 1);
            live?.dispose();
            live = null;
            sceneRef.current = null;
            if (!retried && !gone) {
              retried = true;
              window.setTimeout(begin, 1500);
            }
          },
        });
        if (gone) {
          scene.dispose();
          return;
        }
        live = scene;
        sceneRef.current = scene;
        setBackend(scene.backend);
        unwatch?.();
        unwatch = watchSize(el, () => live?.resize(el.clientWidth, el.clientHeight));
      } catch (e) {
        console.warn('The Boat stays a still picture:', e);
      }
    };
    begin();
    return () => {
      gone = true;
      unwatch?.();
      sceneRef.current = null;
      live?.dispose();
    };
  }, [forceWebGL, still, lookdev, startCatchRingFor]);

  // Animate active Dredge catch timing ring smoothly via RAF.
  const ringJobId = ring?.job.id ?? null;
  const ringState = ring?.state ?? null;
  useEffect(() => {
    if (!ringJobId || !ringState || still) return;
    let raf = 0;
    let last = performance.now();
    const tick = (nowT: number) => {
      const dt = (nowT - last) / 1000;
      last = nowT;
      const cur = ringRef.current;
      if (!cur) return;
      const next = stepCatchRing(cur, dt);
      ringRef.current = next;
      const needle = ringNeedleRef.current;
      if (needle) {
        needle.setAttribute('cx', String(55 + Math.cos(next.angle) * 40));
        needle.setAttribute('cy', String(55 + Math.sin(next.angle) * 40));
      }
      if (next.state !== cur.state || (cur.state === 'hit' && next.flashLeft === 0)) {
        if (cur.state === 'hit' && next.flashLeft === 0) {
          sceneRef.current?.setCastLine(null);
          setRing(null);
          setCaught(cur.job);
          return;
        }
        setRing(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ringJobId, ringState, still]);

  const onBuoyClick = useCallback(
    (b: BayBuoy) => {
      pendingBottleRef.current = null;
      if (still) {
        // Reduce Motion / assistive quick path: skip timed sweep and open WetNote directly.
        setFates((f) => ({ ...f, [b.id]: 'deck' }));
        setCaught(b.job);
        return;
      }
      const dist = Math.hypot(boatPosRef.current.x - b.x, boatPosRef.current.z - b.z);
      if (dist <= CAST_RANGE || !sceneRef.current) {
        startCatchRingFor(b);
      } else {
        pendingCastRef.current = b;
        sceneRef.current.setAutoTarget({ x: b.x, z: b.z });
      }
    },
    [still, startCatchRingFor],
  );

  const onBottleClick = useCallback(
    (b: BayBottle) => {
      pendingCastRef.current = null;
      if (still) {
        sceneRef.current?.setAutoTarget({ x: b.x, z: b.z });
        setLogbook({ open: true, at: b.drift.app.jobId });
        return;
      }
      const dist = Math.hypot(boatPosRef.current.x - b.x, boatPosRef.current.z - b.z);
      if (dist <= CAST_RANGE + 0.8 || !sceneRef.current) {
        setLogbook({ open: true, at: b.drift.app.jobId });
      } else {
        pendingBottleRef.current = b;
        sceneRef.current.setAutoTarget({ x: b.x, z: b.z });
        sceneRef.current.triggerPulse(true);
      }
    },
    [still],
  );

  const strikeRing = useCallback(() => {
    const cur = ringRef.current;
    if (!cur || cur.state !== 'active') return;
    if (isCatchSweetSpot(cur)) {
      const hit: CatchRing = { ...cur, state: 'hit', flashLeft: 0.24 };
      ringRef.current = hit;
      setRing(hit);
    } else {
      const miss: CatchRing = { ...cur, state: 'miss', flashLeft: 0.34 };
      ringRef.current = miss;
      setRing(miss);
    }
  }, []);

  const cancelRing = useCallback(() => {
    const cur = ringRef.current;
    if (cur) {
      setFates((f) => {
        const { [cur.job.id]: _gone, ...rest } = f;
        return rest;
      });
    }
    sceneRef.current?.setCastLine(null);
    setRing(null);
  }, []);

  const releaseCatch = useCallback(() => {
    if (caught) {
      const id = caught.id;
      setFates((f) => {
        if (f[id] !== 'deck') return f;
        const { [id]: _gone, ...rest } = f;
        return rest;
      });
    }
    sceneRef.current?.setCastLine(null);
    setCaught(null);
  }, [caught]);

  const onDecided = useCallback((job: Job, fate: 'hold' | 'back') => {
    setFates((f) => ({ ...f, [job.id]: fate }));
    sceneRef.current?.setCastLine(null);
    setCaught(null);
  }, []);

  // Split-screen touch surface: bottom 1/3 floating joystick, upper 2/3 bounded 3D camera orbit.
  const onTouchDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const yRel = e.clientY - rect.top;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (yRel >= rect.height * 0.66) {
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      pendingBuildingRef.current = null;
      gestureRef.current = { kind: 'joy', id: e.pointerId, ox: e.clientX, oy: e.clientY };
      setJoyVisual({ x: e.clientX - rect.left, y: yRel, dx: 0, dy: 0 });
    } else {
      gestureRef.current = { kind: 'orbit', id: e.pointerId, lx: e.clientX, ly: e.clientY };
    }
  };

  const onTouchMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.id !== e.pointerId) return;
    if (g.kind === 'joy') {
      const maxR = 46;
      const rawX = e.clientX - g.ox;
      const rawY = e.clientY - g.oy;
      const len = Math.hypot(rawX, rawY);
      const scale = len > maxR ? maxR / len : 1;
      const dx = (rawX * scale) / maxR;
      const dy = (rawY * scale) / maxR;
      sceneRef.current?.setJoystick({ active: true, dx, dy });
      const rect = e.currentTarget.getBoundingClientRect();
      setJoyVisual({ x: g.ox - rect.left, y: g.oy - rect.top, dx: rawX * scale, dy: rawY * scale });
    } else {
      const dx = e.clientX - g.lx;
      const dy = e.clientY - g.ly;
      g.lx = e.clientX;
      g.ly = e.clientY;
      sceneRef.current?.setOrbit(-dx * 0.0055, dy * 0.0045);
    }
  };

  const onTouchEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.id !== e.pointerId) return;
    if (g.kind === 'joy') {
      sceneRef.current?.setJoystick({ active: false, dx: 0, dy: 0 });
      setJoyVisual(null);
    }
    gestureRef.current = null;
  };

  const goDepth = useCallback(
    (next: Depth) => {
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      pendingBuildingRef.current = null;
      setLiftedSkill(null);
      const fromAway =
        harbourZoneRef.current ||
        boatPosRef.current.x >= OPEN_WATER_THRESHOLD_X ||
        boatPosRef.current.x <= -2.2;
      xfade(() => {
        setDepth(next);
        if (next !== 'surface') {
          setHarbourZone(false);
          setOpenWater(false);
        }
      });
      if (next !== 'surface') {
        if (sceneRef.current) {
          if (fromAway) sceneRef.current.setAutoTarget({ x: BELOW_ANCHOR.x, z: BELOW_ANCHOR.z });
          sceneRef.current.triggerPulse(true);
        } else {
          boatPosRef.current = { ...boatPosRef.current, x: BELOW_ANCHOR.x, z: BELOW_ANCHOR.z };
        }
      } else {
        sceneRef.current?.setAutoTarget(null);
      }
    },
    [xfade],
  );

  const goHarbour = useCallback(() => {
    pendingCastRef.current = null;
    pendingBottleRef.current = null;
    pendingBuildingRef.current = null;
    xfade(() => {
      setDepth('surface');
      setOpenWater(false);
      setHarbourZone(true);
    });
    if (sceneRef.current) {
      sceneRef.current.setAutoTarget({ x: HARBOUR_ANCHOR.x, z: HARBOUR_ANCHOR.z });
      sceneRef.current.triggerPulse(true);
    } else {
      boatPosRef.current = { ...boatPosRef.current, x: HARBOUR_ANCHOR.x, z: HARBOUR_ANCHOR.z };
    }
  }, [xfade]);

  const goOpenWater = useCallback(() => {
    pendingCastRef.current = null;
    pendingBottleRef.current = null;
    pendingBuildingRef.current = null;
    xfade(() => {
      setDepth('surface');
      setHarbourZone(false);
      setOpenWater(true);
    });
    if (sceneRef.current) {
      sceneRef.current.setAutoTarget({ x: OPEN_WATER_ANCHOR.x, z: OPEN_WATER_ANCHOR.z });
      sceneRef.current.triggerPulse(true);
    } else {
      boatPosRef.current = { ...boatPosRef.current, x: OPEN_WATER_ANCHOR.x, z: OPEN_WATER_ANCHOR.z };
    }
  }, [xfade]);

  const goSurfaceSpot = useCallback(
    (target: { x: number; z: number }, seaZone: boolean) => {
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      pendingBuildingRef.current = null;
      xfade(() => {
        setDepth('surface');
        setHarbourZone(false);
        setOpenWater(seaZone);
      });
      if (sceneRef.current) {
        sceneRef.current.setAutoTarget(target);
      } else {
        boatPosRef.current = { ...boatPosRef.current, x: target.x, z: target.z };
      }
    },
    [xfade],
  );

  const onBuildingClick = useCallback(
    (id: HarbourBuildingId) => {
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      if (still || isInHarbourZone(boatPosRef.current.x, boatPosRef.current.z) || !sceneRef.current) {
        sceneRef.current?.setAutoTarget({ x: HARBOUR_ANCHOR.x, z: HARBOUR_ANCHOR.z });
        setHarbourZone(true);
        setActiveBuilding(id);
      } else {
        pendingBuildingRef.current = id;
        sceneRef.current.setAutoTarget({ x: HARBOUR_ANCHOR.x, z: HARBOUR_ANCHOR.z });
        sceneRef.current.triggerPulse(true);
      }
    },
    [still],
  );

  const uptime = useUptime(stats);
  const seaCueNote = waiting.sea ?? waiting.horizon ?? null;
  const buildingSub: Record<HarbourBuildingId, string> = {
    lighthouse: litBuildings.lighthouse ?? 'Boards & AI',
    boathouse: litBuildings.boathouse ?? 'Facts & templates',
    office: litBuildings.office ?? 'Replies & stakes',
  };

  // Sync light.ts palette tokens directly on main.wl for guaranteed contrast across every solar hour.
  const mainStyle = {
    '--w-lamp': lamp.lamp,
    '--w-sky': String(worldTokens.sky),
    '--w-skylow': String(worldTokens.skylow),
    '--w-sea': String(worldTokens.sea),
    '--w-deep': String(worldTokens.deep),
    '--w-paper': String(worldTokens.paper),
    '--w-text': String(worldTokens.text),
    '--w-textsoft': String(worldTokens.textsoft),
    '--w-hud': String(worldTokens.hud),
    '--w-hudsoft': String(worldTokens.hudsoft),
    '--w-line': String(worldTokens.line),
  } as CSSProperties;

  return (
    <main
      className="wl"
      data-shown={shown}
      data-backend={backend}
      data-motion={still ? 'still' : 'moving'}
      data-xfade={xfadePhase}
      data-time={activeTime}
      data-weather={weather.kind}
      data-below={below ? 'true' : 'false'}
      data-seabed={depth === 'seabed' ? 'true' : 'false'}
      data-sea={openWater ? 'true' : 'false'}
      data-harbour={harbourZone ? 'true' : 'false'}
      data-lamp={shell.accent}
      data-lookdev={lookdev ? lookdev.preset.id : undefined}
      data-lookdev-clean={lookdev?.hideHud ? 'true' : undefined}
      style={mainStyle}
    >
      {/* Hidden place list for keyboard and VoiceOver: first on screen, synced with living cues. */}
      <nav aria-label="Places" className="vh">
        <ul>
          <li>
            <button
              type="button"
              aria-current={!below && harbourZone ? 'location' : undefined}
              onClick={goHarbour}
            >
              Harbour{!below && harbourZone ? ', you are here' : ''}
              {waiting.shore ? `, ${waiting.shore}` : ''}
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={!below && !harbourZone && !openWater ? 'location' : undefined}
              onClick={() => goSurfaceSpot({ x: 0.3, z: 1.5 }, false)}
            >
              Boat{!below && !harbourZone && !openWater ? ', you are here' : ''}
              {waiting.surface ? `, ${waiting.surface}` : ''}
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={!below && !harbourZone && openWater ? 'location' : undefined}
              onClick={goOpenWater}
            >
              Open water{!below && !harbourZone && openWater ? ', you are here' : ''}
              {seaCueNote ? `, ${seaCueNote}` : ''}
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={depth === 'below' ? 'location' : undefined}
              onClick={() => goDepth('below')}
            >
              Below{depth === 'below' ? ', you are here' : ''}
              {waiting.shallows ? `, ${waiting.shallows}` : ''}
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={depth === 'seabed' ? 'location' : undefined}
              onClick={() => goDepth('seabed')}
            >
              Seabed{depth === 'seabed' ? ', you are here' : ''}
            </button>
          </li>
        </ul>
      </nav>

      <div className="wl-xfade">
        <div className="wl-stage" ref={stageRef} aria-hidden="true">
          <img className="wl-poster" src={posterUrl} alt="" decoding="async" />
        </div>

        {/* Full-screen split touch controller (bottom 1/3 floating joystick, upper 2/3 camera orbit). */}
        <div
          className="wl-bay-touch"
          aria-hidden="true"
          onPointerDown={onTouchDown}
          onPointerMove={onTouchMove}
          onPointerUp={onTouchEnd}
          onPointerCancel={onTouchEnd}
        >
          {joyVisual && (
            <div className="wl-joy" style={{ left: joyVisual.x, top: joyVisual.y }}>
              <span
                className="wl-joy-knob"
                style={{ transform: `translate3d(${joyVisual.dx}px, ${joyVisual.dy}px, 0)` }}
              />
            </div>
          )}
        </div>

        <div className="wl-hud">
          <header className="w-head" aria-live="polite">
            <p className="w-place">
              {depth === 'seabed'
                ? 'Seabed'
                : depth === 'below'
                  ? 'Below'
                  : harbourZone
                    ? 'Harbour'
                    : openWater
                      ? 'Open water'
                      : 'Boat'}
            </p>
            <h1 className="w-title">{head.title}</h1>
            <p className="w-sub">{head.sub}</p>
          </header>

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
              <g transform="translate(30 19)">
                <circle r={4.6} className="s-accent" strokeWidth={1.4} fill="none" />
                <circle r={1.6} className="f-accent" />
              </g>
              <path d="M48 60 L60 48 L60 60 Z" className="f-chart-corner" />
            </svg>
          </button>

          <button type="button" className="wl-below-btn" onClick={() => goDepth(below ? 'surface' : 'below')}>
            {below ? 'Back to boat' : 'Look below'}
          </button>

          {below && (
            <button
              type="button"
              className="wl-seabed-btn"
              onClick={() => goDepth(depth === 'seabed' ? 'below' : 'seabed')}
            >
              {depth === 'seabed' ? 'Up to Below' : 'Dive to Seabed'}
            </button>
          )}

          <button
            type="button"
            className="wl-pulse-btn"
            aria-label="Pulse the bay"
            onClick={() => sceneRef.current?.triggerPulse(false)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx={12} cy={12} r={2.2} />
              <circle cx={12} cy={12} r={5.8} opacity={0.75} />
              <circle cx={12} cy={12} r={9.4} opacity={0.45} />
            </svg>
          </button>

          <Cues cues={cues} />

          {/* Projected diegetic Harbour dock landmark (shown outside Harbour cove to sail dockside). */}
          {!below && !harbourZone && (
            <button
              ref={harbourBtnRef}
              type="button"
              className="wl-harbour-tag"
              style={{
                transform: `translate3d(${fallbackSpots.harbour.x.toFixed(1)}px, ${fallbackSpots.harbour.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
              }}
              onClick={goHarbour}
            >
              Harbour
            </button>
          )}

          {/* Projected interactive 3D Harbour buildings (Lighthouse, Boathouse, Harbour office). */}
          {!below &&
            harbourZone &&
            HARBOUR_BUILDINGS.map((bld) => {
              const fb = fallbackSpots.buildings[bld.id] ?? {
                x: size.w / 2,
                y: size.h * 0.45,
                visible: true,
              };
              const isLit = litBuildings[bld.id] !== null;
              return (
                <button
                  key={bld.id}
                  ref={(el) => {
                    buildingBtnRefs.current[bld.id] = el;
                  }}
                  type="button"
                  className="wl-bld-tag"
                  data-building={bld.id}
                  data-lit={isLit ? 'true' : undefined}
                  hidden={!fb.visible}
                  style={{
                    transform: `translate3d(${fb.x.toFixed(1)}px, ${fb.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                  }}
                  onClick={() => onBuildingClick(bld.id)}
                >
                  <span className="wl-bottle-dot" aria-hidden="true" />
                  <span className="w-tag-body">
                    <span className="w-tag-co">{bld.name}</span>
                    <span className="w-tag-role">{buildingSub[bld.id]}</span>
                  </span>
                </button>
              );
            })}

          {/* Projected diegetic Boat Cabin target -> Logbook */}
          {!below && (
            <button
              ref={cabinBtnRef}
              type="button"
              className="wl-cabin"
              style={{
                transform: `translate3d(${fallbackSpots.cabin.x.toFixed(1)}px, ${fallbackSpots.cabin.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
              }}
              aria-label={hold > 0 ? `Open your logbook, ${hold} kept` : 'Open your logbook'}
              onClick={() => setLogbook({ open: true, at: null })}
            >
              {hold > 0 && <span className="wl-cabin-warm" aria-hidden="true" />}
            </button>
          )}

          {/* Projected diegetic 3D Buoy tags in the bay (no bottom overlay shelf!) */}
          {!below &&
            buoys.map((b) => {
              const fb = fallbackSpots.buoys[b.id] ?? {
                x: size.w / 2,
                y: size.h * 0.62,
                visible: true,
              };
              return (
                <button
                  key={b.id}
                  ref={(el) => {
                    buoyBtnRefs.current[b.id] = el;
                  }}
                  type="button"
                  className="wl-buoy-tag"
                  data-hot={b.highFit ? 'true' : undefined}
                  hidden={!fb.visible}
                  style={{
                    transform: `translate3d(${fb.x.toFixed(1)}px, ${fb.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                  }}
                  onClick={() => onBuoyClick(b)}
                >
                  {b.highFit && (
                    <svg
                      className="wl-buoy-fish"
                      viewBox="-2 -6 28 12"
                      width="18"
                      height="8"
                      aria-hidden="true"
                    >
                      <path d={FISH_ICON} />
                    </svg>
                  )}
                  <TagText job={b.job} />
                </button>
              );
            })}

          {/* Projected diegetic 3D drifting bottle tags in Open water (visual urgency without numbers) */}
          {!below &&
            bayBottles.map((b) => {
              const fb = fallbackSpots.bottles[b.id] ?? {
                x: size.w * 0.72,
                y: size.h * 0.56,
                visible: false,
              };
              const isEdge = b.kind === 'edge';
              const urgency = isEdge ? 'Keep or let go?' : b.due ? 'Nudge ready' : 'Waiting';
              return (
                <button
                  key={b.id}
                  ref={(el) => {
                    bottleBtnRefs.current[b.id] = el;
                  }}
                  type="button"
                  className="wl-bottle-tag"
                  data-due={b.due ? 'true' : undefined}
                  data-edge={isEdge ? 'true' : undefined}
                  hidden={!fb.visible}
                  style={{
                    transform: `translate3d(${fb.x.toFixed(1)}px, ${fb.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                  }}
                  onClick={() => onBottleClick(b)}
                >
                  <span className="wl-bottle-dot" aria-hidden="true" />
                  <span className="w-tag-body">
                    <span className="w-tag-co">{b.drift.app.company}</span>
                    <span className="w-tag-role">{urgency}</span>
                  </span>
                </button>
              );
            })}

          {!below && !openWater && line.below > 0 && (
            <p className="wl-more-below">{line.below} more drifting below your line</p>
          )}

          {/* Projected Near-Miss Reef Stones in Below (`fit 50..64`) */}
          {depth === 'below' &&
            nearStones.map((stone) => {
              const fb = fallbackSpots.stones[stone.id] ?? {
                x: size.w / 2,
                y: size.h * 0.4,
                visible: true,
              };
              return (
                <StoneButton
                  key={stone.id}
                  stone={stone}
                  fb={fb}
                  btnRef={(el) => {
                    stoneBtnRefs.current[stone.id] = el;
                  }}
                  onOpen={(job) => setCaught(job)}
                />
              );
            })}

          {/* Projected Skill Weights in Below (`fit 1..49`) */}
          {depth === 'below' &&
            bayWeights.map((wt) => {
              const fb = fallbackSpots.weights[wt.id] ?? {
                x: size.w / 2,
                y: size.h * 0.62,
                visible: true,
              };
              const open = liftedSkill === wt.weight.skill;
              const holds = `Holds ${wt.weight.jobs.length} ${wt.weight.jobs.length === 1 ? 'job' : 'jobs'} under`;
              return (
                <button
                  key={wt.id}
                  ref={(el) => {
                    weightBtnRefs.current[wt.id] = el;
                  }}
                  type="button"
                  className="wl-weight-tag"
                  aria-expanded={open}
                  hidden={!fb.visible}
                  style={{
                    transform: `translate3d(${fb.x.toFixed(1)}px, ${fb.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                  }}
                  onClick={() => setLiftedSkill(open ? null : wt.weight.skill)}
                >
                  <span className="wl-weight-ink">{wt.weight.skill}</span>
                  <span className="wl-weight-holds">{holds}</span>
                  <span className="vh">. {weightNote(wt.weight)}.</span>
                </button>
              );
            })}

          {depth === 'below' && liftedWeight && (
            <section className="wl-lift-panel" aria-label={`Jobs held by ${liftedWeight.skill}`}>
              <div className="wl-lift-head">
                <p>
                  {liftedWeight.skill} · {weightNote(liftedWeight)}
                </p>
                <button type="button" className="wl-lift-close" onClick={() => setLiftedSkill(null)}>
                  Put down
                </button>
              </div>
              <ul className="wl-lift-list">
                {liftedWeight.jobs.map((job) => (
                  <li key={job.id}>
                    <button
                      type="button"
                      className="wl-lift-tag"
                      onClick={() => {
                        setLiftedSkill(null);
                        setCaught(job);
                      }}
                    >
                      <TagText job={job} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Projected Seabed resting plaques (`passed` & `closed`) */}
          {depth === 'seabed' &&
            baySeabed.map((sb) => {
              const fb = fallbackSpots.seabed[sb.id] ?? {
                x: size.w / 2,
                y: size.h * 0.56,
                visible: true,
              };
              const name = sunkName(sb.sunk);
              return (
                <button
                  key={sb.id}
                  ref={(el) => {
                    seabedBtnRefs.current[sb.id] = el;
                  }}
                  type="button"
                  className="wl-sunk-tag"
                  data-kind={sb.sunk.kind}
                  hidden={!fb.visible}
                  style={{
                    transform: `translate3d(${fb.x.toFixed(1)}px, ${fb.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                  }}
                  onClick={() => setActiveSunk(sb.sunk)}
                >
                  <span className="w-tag-body">
                    <span className="w-tag-co">{name.title}</span>
                    <span className="w-tag-role">
                      {name.company} · {sunkWhen(sb.sunk)}
                    </span>
                  </span>
                </button>
              );
            })}
        </div>
      </div>

      {/* Non-punishing ~1.5s Dredge catch timing ring */}
      {ring && (
        <div className="wl-ring-veil" role="dialog" aria-label={`Catching ${ring.job.title}`}>
          <div className="wl-ring-box">
            <svg className="wl-ring-svg" viewBox="0 0 110 110" width="132" height="132" aria-hidden="true">
              <circle cx={55} cy={55} r={40} className="wl-ring-track" />
              <path
                d={arcPath(55, 55, 40, ring.targetStart, ring.targetSpan)}
                className="wl-ring-arc"
                data-state={ring.state}
              />
              <circle
                ref={ringNeedleRef}
                cx={55 + Math.cos(ring.angle) * 40}
                cy={55 + Math.sin(ring.angle) * 40}
                r={5.5}
                className="wl-ring-needle"
              />
            </svg>
            <button type="button" className="wl-ring-tap" onClick={strikeRing}>
              {ring.state === 'hit' ? 'Caught!' : ring.state === 'miss' ? 'Try again' : 'Tap to catch'}
            </button>
            <button type="button" className="wl-ring-cancel" onClick={cancelRing}>
              Hang back
            </button>
          </div>
        </div>
      )}

      {stats && (
        <p className="wl-stats" aria-live="off">
          {backend === 'none' ? 'still picture' : backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} · {fps} fps ·{' '}
          {uptime} · DPR {telemetry.dpr.toFixed(2)}
          {losses > 0 ? ` · GPU lost ${losses}×` : ''}
        </p>
      )}

      {a2hsOpen && (
        <aside className="wl-a2hs" aria-label="Install app">
          <p>Tap Share then Add to Home Screen for full-screen sailing.</p>
          <button
            type="button"
            className="wl-a2hs-close"
            aria-label="Dismiss install hint"
            onClick={() => {
              setA2hsOpen(false);
              try {
                localStorage.setItem(A2HS_KEY, '1');
              } catch {
                // Storage disabled.
              }
            }}
          >
            Dismiss
          </button>
        </aside>
      )}

      {debug && (
        <Suspense fallback={null}>
          <TechInspector
            telemetry={telemetry}
            dayOverride={dayOverride}
            swellOverride={swellOverride}
            forceWebGL={forceWebGL}
            tuning={tuning}
            onDayOverride={setDayOverride}
            onSwellOverride={setSwellOverride}
            onTuningChange={setTuning}
            onApplyPreset={(presetId) => sceneRef.current?.applyLookdevPreset(presetId)}
            onPulse={() => sceneRef.current?.triggerPulse(false)}
          />
        </Suspense>
      )}

      <Chart
        open={chart}
        onClose={() => setChart(false)}
        here={herePlace}
        places="four"
        accent={shell.accent}
        onAccent={shell.setAccent}
        light={lightChoice}
        onLight={(next) => {
          saveLight(next);
          setLightChoice(next);
        }}
        onGo={(to) => {
          setChart(false);
          if (to === 'seabed') {
            goDepth('seabed');
          } else if (to === 'shallows' || to === 'deep') {
            goDepth('below');
          } else if (to === 'shore' || to === 'port') {
            goHarbour();
          } else if (to === 'sea' || to === 'horizon') {
            goOpenWater();
          } else {
            goSurfaceSpot({ x: 0.3, z: 1.5 }, false);
          }
        }}
        onAdd={() => {
          setChart(false);
          setAdding(true);
        }}
      />

      <HarbourSheet
        building={activeBuilding}
        onClose={() => setActiveBuilding(null)}
        onAdd={() => {
          setActiveBuilding(null);
          setAdding(true);
        }}
        onOpenJob={(jobId) => {
          setActiveBuilding(null);
          setLogbook({ open: true, at: jobId });
        }}
        unread={tide.mist}
        entries={entries}
        jobs={all}
        jobsTotal={jobs.data?.total ?? all.length}
        now={now}
        bottle={bottle}
        bottleRead={!replyUnread}
        onBottleSeen={() => {
          if (!bottleId) return;
          setBottleSeenId(bottleId);
          try {
            localStorage.setItem('career-os-world-bottle', bottleId);
          } catch {
            // Private mode: keep read state in memory for this visit.
          }
        }}
      />

      <SunkLog
        sunk={activeSunk}
        onClose={() => setActiveSunk(null)}
        onRead={(job) => {
          setActiveSunk(null);
          setLogbook({ open: true, at: job.id });
        }}
      />

      <WetNote
        job={caught}
        onDecided={onDecided}
        onClose={releaseCatch}
        onRead={(j) => {
          releaseCatch();
          setLogbook({ open: true, at: j.id });
        }}
      />

      <Logbook
        open={logbook.open}
        at={logbook.at}
        entries={entries}
        jobs={all}
        onClose={() => {
          setLogbook({ open: false, at: null });
          if (sealedRef.current) {
            sealedRef.current = false;
            window.setTimeout(() => sceneRef.current?.flare(), 260);
          }
        }}
        onSealed={() => {
          sealedRef.current = true;
        }}
      />

      <AddJobSheet open={adding} onClose={() => setAdding(false)} initial={shared ?? undefined} />
    </main>
  );
}

function watchSize(el: HTMLElement, on: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') {
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }
  const ro = new ResizeObserver(on);
  ro.observe(el);
  return () => ro.disconnect();
}

function useUptime(on: boolean): string {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  const s = Math.floor(now / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
