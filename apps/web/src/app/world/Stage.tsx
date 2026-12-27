import {
  type CSSProperties,
  lazy,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type Job,
  persistentCatchAvailable,
  useCatchBox,
  useCvTemplates,
  useFacts,
  useJob,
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
import { Chart } from './Chart';
import { usePlaceCrossfade } from './crossfade';
import { HarbourSheet } from './HarbourSheets';
import { Logbook } from './Logbook';
import { paletteAt, paletteOf, sunAt, sunFromClock, timeOf } from './light';
import { WetNote } from './Note';
import { SeaMenu } from './SeaMenu';
import {
  bottleOf,
  harbourLit,
  headFor,
  holdCount,
  horizonOf,
  type Light,
  lineJobs,
  type Place,
  readLight,
  saveLight,
  seaBottles,
  shoreCounts,
  type TownBuildingId,
  themeColorFor,
  tideOf,
  waitingPlaces,
  weatherOf,
} from './scene';
import { useShared } from './shared';
import {
  type BayBottle,
  type BayBuoy,
  type BoatState,
  CAST_RANGE,
  type CatchRing,
  CONTENT_ANCHOR,
  CONTENT_TOWN,
  computeCameraPose,
  createBoatState,
  createCatchRing,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  deconflictPills,
  isCatchSweetSpot,
  isInContentTown,
  isInSettingsTown,
  OPEN_WATER_ANCHOR,
  OPEN_WATER_THRESHOLD_X,
  PASSAGE,
  parseLookdevParams,
  placeBottles,
  placeBuoys,
  projectWorldPoint,
  type ScreenPill,
  SETTINGS_ANCHOR,
  SETTINGS_TOWN,
  SHOAL,
  type Sighting,
  stepCatchRing,
  TOWN_BUILDINGS,
  TRENCH,
  type WorldTuning,
  waveHeight,
} from './stage/bay';
import type { Backend, BoatScene, HudScreenSpots, SceneTelemetry } from './stage/boatScene';
import {
  DOCK_APPROACH,
  DOCK_BOAT_POSE,
  DOCK_STATIONS,
  type DockStationId,
  FISHING_BOAT_POSE,
} from './stage/dockPose';
import type { TestSailController } from './TestSailPanel';
import './stage/stage.css';
import './iron.css';

const TechInspector = lazy(() => import('./TechInspector'));
const MeasurePanel = lazy(() => import('./MeasurePanel'));
const TestSailPanel = lazy(() => import('./TestSailPanel'));

function townLabelPositions(settings: number, content: number, width: number) {
  const clamp = (x: number) => Math.max(64, Math.min(width - 64, x));
  const west = clamp(settings);
  const east = clamp(content);
  if (Math.abs(east - west) >= 128) return { west, east };
  const mid = Math.max(128, Math.min(width - 128, (east + west) / 2));
  const offset = settings <= content ? 64 : -64;
  return { west: mid - offset, east: mid + offset };
}

// The lamp follows the shore. Only the expanded labels need room for two names.
function placeHarbour(button: HTMLButtonElement, shore: { x: number; y: number }, x: number, y: number) {
  button.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
  button.style.setProperty('--shore-x', `${(shore.x - x).toFixed(1)}px`);
  button.style.setProperty('--shore-y', `${(shore.y - y).toFixed(1)}px`);
}

type Shown = 'fallback' | 'live';
type Fate = 'deck' | 'hold' | 'back';

/** Check only API availability here. The real renderer negotiates the context after
 * the dock blueprint loads, so a cancelled or invalid wharf never allocates a throwaway GPU context. */
function canDraw(): boolean {
  return (
    (typeof navigator !== 'undefined' && 'gpu' in navigator) || typeof WebGL2RenderingContext !== 'undefined'
  );
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Floating targets stop this far above the bottom edge, clear of the Menu and action buttons. */
const HELM_CLEAR = 104;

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

/**
 * The Boat (`W3b`, #526): zoomed-out ~28° 3/4 sculpted 3D continuous bay (`three/webgpu` + TSL
 * Gerstner ocean, Harbour headland & rotating lighthouse, abyssal leviathan, split-screen floating
 * joystick & upper camera orbit, diegetic buoys with Dredge timing-ring catch -> WetNote -> Logbook).
 */
export default function Stage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<BoatScene | null>(null);
  // Chart actions are available while the renderer and model kit are still loading.
  const pendingDestination = useRef<{ x: number; z: number } | null>(null);
  const [shown, setShown] = useState<Shown>('fallback');
  const [booting, setBooting] = useState(false);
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
  const measure = params.has('measure');
  const testSail = params.has('testsail');
  const lookdev = useMemo(() => parseLookdevParams(window.location.search), []);
  const [dockMode, setDockMode] = useState(() => params.get('wheelhouse') !== 'sea' && !lookdev && !testSail);
  const dockModeRef = useRef(dockMode);
  const [sceneGeneration, setSceneGeneration] = useState(0);
  const skipWharfRef = useRef(false);
  const recoverHomeRef = useRef(false);
  const returnRef = useRef(false);
  const [returning, setReturning] = useState(false);
  const [dockLean, setDockLean] = useState<DockStationId | null>(null);
  const dockReturnFocus = useRef<HTMLButtonElement | null>(null);
  const dockBtnRefs = useRef<Partial<Record<DockStationId, HTMLButtonElement | null>>>({});
  const haulBtnRef = useCallback((el: HTMLButtonElement | null) => {
    if (!el && document.activeElement === dockBtnRefs.current.haul) {
      document.querySelector<HTMLButtonElement>('.wl .h-menu')?.focus({ preventScroll: true });
    }
    dockBtnRefs.current.haul = el;
  }, []);
  const testSailCtrlRef = useRef<TestSailController | null>(null);
  const [still] = useState(reduceMotion);
  // While the models load there is no live frame to fade. Commit chart actions before
  // shader compilation can block the midpoint timer, then replay the destination on boot.
  const { phase: xfadePhase, transition: xfade } = usePlaceCrossfade(still && shown === 'live');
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
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const wakeWantedRef = useRef(false);

  const jobs = useJobs();
  const catchEnabled = persistentCatchAvailable() && !testSail && !lookdev;
  const catchBox = useCatchBox(catchEnabled);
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
  const held = catchEnabled ? (catchBox.data?.catches ?? []) : [];
  const heldCount = held.length;
  const firstOccurrence = held[0];
  const firstHeldId = firstOccurrence?.jobId;
  const fromList = all.find((j) => j.id === firstHeldId);
  const heldDetail = useJob(firstHeldId && !fromList ? firstHeldId : null);
  const firstHeld =
    fromList ??
    (heldDetail.data && heldDetail.data.job.id === firstHeldId
      ? {
          ...heldDetail.data.job,
          stage: heldDetail.data.application?.stage ?? null,
          nextFollowUpAt: heldDetail.data.application?.nextFollowUpAt ?? null,
        }
      : undefined);
  const fishingLine = useMemo(
    () =>
      catchEnabled && catchBox.data ? lineJobs(all.filter((j) => !catchBox.data?.ids.includes(j.id))) : line,
    [all, catchEnabled, catchBox.data, line],
  );
  const haulReady = heldCount > 0 && !!firstHeld && !catchBox.isError && !heldDetail.isError;
  const [catchNotice, setCatchNotice] = useState<string | null>(null);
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
      signal: false,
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
        fresh: fishingLine.floats.length,
        edge: edge.total,
      }),
    [replyUnread, sea.due, fishingLine.floats.length, edge.total],
  );
  const [openWater, setOpenWater] = useState(false);
  const [sightings, setSightings] = useState<Sighting[]>([]);
  const [showBearings, setShowBearings] = useState(false);
  const openWaterRef = useRef(openWater);
  openWaterRef.current = openWater;
  const [townZone, setTownZone] = useState<'settings' | 'content' | null>(() =>
    stepUpLanded() !== null ? 'settings' : null,
  );
  const townZoneRef = useRef(townZone);
  townZoneRef.current = townZone;
  const [activeBuilding, setActiveBuilding] = useState<TownBuildingId | null>(() =>
    stepUpLanded() ? 'lighthouse' : null,
  );

  const herePlace: Place =
    townZone === 'settings' ? 'port' : townZone === 'content' ? 'shore' : openWater ? 'sea' : 'surface';
  const seaHead = headFor(herePlace, {
    lineTotal: fishingLine.total,
    hold,
    sent: townZone !== null ? counts[0] : sea.total,
    replied: repliedCount,
    bottle,
    bottleRead: !replyUnread,
    drifting: sea.total,
    nudges: sea.due,
    edge: edge.total,
    edgeDays: edge.edge?.days ?? 0,
    loading: jobs.isPending || tracker.isPending,
  });

  const head = dockMode ? { title: 'Wheelhouse', sub: '' } : seaHead;

  const [fates, setFates] = useState<Record<string, Fate>>({});
  // Local fates prevent a one-frame repeat while the ledger mutation refreshes. In the
  // stateful game, the newly fetched authoritative list decides whether a role returns.
  useEffect(() => {
    if (!catchEnabled || !jobs.dataUpdatedAt) return;
    setFates((previous) => {
      if (!Object.values(previous).some((f) => f !== 'deck')) return previous;
      return Object.fromEntries(Object.entries(previous).filter(([, f]) => f === 'deck'));
    });
  }, [catchEnabled, jobs.dataUpdatedAt]);
  const visibleFloats = useMemo(
    () => fishingLine.floats.filter((j) => fates[j.id] === undefined),
    [fishingLine.floats, fates],
  );
  const buoys = useMemo(() => placeBuoys(visibleFloats), [visibleFloats]);
  const buoysRef = useRef(buoys);
  buoysRef.current = buoys;
  // The float the boat sits beside, if any. It puts the action button on the helm.
  const [besideId, setBesideId] = useState<string | null>(null);
  const beside = townZone === null ? buoys.find((b) => b.id === besideId) : undefined;
  const bayBottles = useMemo(() => placeBottles(sea.bottles, edge.edge), [sea.bottles, edge.edge]);
  const [caught, setCaught] = useState<Job | null>(null);
  const [caughtOccurrence, setCaughtOccurrence] = useState<string>();
  const caughtRef = useRef<Job | null>(null);
  caughtRef.current = caught;
  const [ring, setRing] = useState<CatchRing | null>(null);
  // The animation owns the live angle and countdown. React only paints the
  // transitions; renderer telemetry must not rewind the sweep or flash.
  const ringRef = useRef<CatchRing | null>(null);
  const ringNeedleRef = useRef<SVGCircleElement>(null);
  const ringDialogRef = useRef<HTMLDialogElement>(null);
  const ringOpen = ring !== null;
  useLayoutEffect(() => {
    const dialog = ringDialogRef.current;
    if (!ringOpen || !dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector<HTMLButtonElement>('.wl-ring-tap')?.focus({ preventScroll: true });
  }, [ringOpen]);

  const boatPosRef = useRef<BoatState>({
    ...createBoatState(),
    ...(dockMode ? DOCK_BOAT_POSE : FISHING_BOAT_POSE),
  });
  const pendingCastRef = useRef<BayBuoy | null>(null);
  const lastCancelledBuoyRef = useRef<string | null>(null);
  const pendingBottleRef = useRef<BayBottle | null>(null);
  const pendingBuildingRef = useRef<TownBuildingId | null>(null);
  const cabinBtnRef = useRef<HTMLButtonElement>(null);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const contentBtnRef = useRef<HTMLButtonElement>(null);
  const buoyBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const bottleBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [logbook, setLogbook] = useState<{
    open: boolean;
    at: string | null;
    jobs?: boolean;
    board?: boolean;
    catchOccurrence?: string;
    catchJob?: Job;
  }>({
    open: false,
    at: null,
  });
  const [autoCast, setAutoCast] = useState(false);
  const assistRef = useRef(false);
  const sealedRef = useRef(false);
  const [chart, setChart] = useState(false);

  // A job shared to the app (share sheet or iPhone Shortcut, docs/runbooks/add-a-job.md) opens AddJobSheet.
  const shared = useShared();
  const [adding, setAdding] = useState(shared !== null);
  assistRef.current = autoCast && !still && !logbook.open && !chart && !adding && !activeBuilding;

  // Split-screen joystick, upper camera orbit, and two-finger pinch zoom gesture tracking.
  const [joyVisual, setJoyVisual] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const touchRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<
    | { kind: 'joy'; id: number; ox: number; oy: number }
    | { kind: 'orbit'; id: number; lx: number; ly: number }
    | { kind: 'pinch'; dist: number; midX: number; midY: number }
    | null
  >(null);

  // Deterministic initial screen projection before WebGL/WebGPU renders (keeps jsdom/fallback layout exact).
  const fallbackSpots = useMemo(() => {
    const sampleBoat =
      shown === 'fallback'
        ? townZone === 'settings'
          ? SETTINGS_ANCHOR
          : townZone === 'content'
            ? CONTENT_ANCHOR
            : openWater
              ? OPEN_WATER_ANCHOR
              : { x: 0.3, z: 3.2 }
        : boatPosRef.current;
    const cam = computeCameraPose(
      sampleBoat.x,
      sampleBoat.z,
      DEFAULT_ORBIT.yaw,
      DEFAULT_ORBIT.pitch,
      size.w / Math.max(1, size.h),
    );
    const cabinP = projectWorldPoint(sampleBoat.x, 0.5, sampleBoat.z, cam, size.w, size.h);
    const settingsP = projectWorldPoint(
      SETTINGS_TOWN.x + 1.8,
      1.5,
      SETTINGS_TOWN.z + 1.5,
      cam,
      size.w,
      size.h,
    );
    const contentP = projectWorldPoint(CONTENT_TOWN.x - 1.8, 1.5, CONTENT_TOWN.z + 1.5, cam, size.w, size.h);
    const rawBuoyList = buoys.map((b) => {
      const p = projectWorldPoint(b.x, waveHeight(b.x, b.z, 0, swell) + 0.35, b.z, cam, size.w, size.h);
      const visible =
        townZone === null && p.visible && p.x >= -12 && p.x <= size.w + 12 && p.y >= 40 && p.y <= size.h + 12;
      return { id: `buoy:${b.id}`, rawId: b.id, x: p.x, y: p.y, visible };
    });
    const rawBottleList = bayBottles.map((b) => {
      const p = projectWorldPoint(b.x, waveHeight(b.x, b.z, 0, swell) + 0.28, b.z, cam, size.w, size.h);
      const visible =
        townZone === null &&
        openWater &&
        p.visible &&
        p.x >= -12 &&
        p.x <= size.w + 12 &&
        p.y >= 40 &&
        p.y <= size.h + 12;
      return { id: `bottle:${b.id}`, rawId: b.id, x: p.x, y: p.y, visible };
    });
    const cabinAnchor = {
      id: 'cabin',
      x: Math.max(40, Math.min(size.w - 40, cabinP.x)),
      y: Math.max(110, Math.min(size.h - HELM_CLEAR, cabinP.y)),
    };
    // At long range the two projections converge. Keep both touch targets reachable.
    const townX = townLabelPositions(settingsP.x, contentP.x, size.w);
    const settingsAnchor = {
      id: 'settingsTown',
      x: townX.west,
      y: openWater ? 148 : Math.max(106, Math.min(size.h - HELM_CLEAR, settingsP.y)),
    };
    const contentAnchor = {
      id: 'contentTown',
      x: townX.east,
      y: openWater ? 148 : Math.max(106, Math.min(size.h - HELM_CLEAR, contentP.y)),
    };
    const anchors = townZone !== null ? [cabinAnchor] : [cabinAnchor, settingsAnchor, contentAnchor];
    const visiblePills = [...rawBuoyList, ...rawBottleList]
      .filter((p) => p.visible)
      .map(({ id, x, y }) => ({ id, x, y }));
    const resolved = deconflictPills(visiblePills, size.w, size.h - HELM_CLEAR + 34, 144, 54, anchors);
    const resolvedMap = new Map(resolved.map((p) => [p.id, p]));
    return {
      // These are nonspatial navigation controls when no world can be drawn.
      // Preserve their reachable fallback layout; only a live frame may hide
      // a control based on actual camera visibility.
      cabin: { x: cabinAnchor.x, y: cabinAnchor.y, visible: true },
      settingsTown: { x: settingsAnchor.x, y: settingsAnchor.y, visible: townZone === null },
      contentTown: { x: contentAnchor.x, y: contentAnchor.y, visible: townZone === null },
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
    };
  }, [buoys, bayBottles, size.w, size.h, openWater, townZone, shown, swell]);

  const applyHudSpots = useCallback(
    (spots: HudScreenSpots) => {
      if (spots.testSail) testSailCtrlRef.current?.onSpots(spots.testSail);
      if (testSail) return;
      if (dockMode) {
        if (spots.dockStations) {
          for (const st of DOCK_STATIONS) {
            const btn = dockBtnRefs.current[st.id];
            const p = spots.dockStations[st.id];
            if (!btn) continue;
            if (p?.visible && (st.id !== 'haul' || haulReady)) {
              btn.hidden = false;
              const x = Math.max(44, Math.min(size.w - 44, p.x));
              const y = Math.max(60, Math.min(size.h - 72, p.y));
              btn.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            } else {
              if (document.activeElement === btn)
                document.querySelector<HTMLButtonElement>('.wl .h-menu')?.focus({ preventScroll: true });
              btn.hidden = true;
            }
          }
        }
        return;
      }
      const w = size.w;
      const h = size.h;
      const inTown = townZoneRef.current;
      const inSea = openWaterRef.current;
      const anchors: ScreenPill[] = [];
      const cabinEl = cabinBtnRef.current;
      if (cabinEl && spots.cabin.visible) {
        cabinEl.hidden = false;
        const cx = Math.max(36, Math.min(w - 36, spots.cabin.x));
        const cy = Math.max(104, Math.min(h - HELM_CLEAR, spots.cabin.y));
        cabinEl.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) translate(-50%, -50%)`;
        anchors.push({ id: 'cabin', x: cx, y: cy });
      } else if (cabinEl) cabinEl.hidden = true;
      const townX = townLabelPositions(spots.settingsTown.x, spots.contentTown.x, w);
      const settingsEl = settingsBtnRef.current;
      if (settingsEl) {
        if (inTown === null && spots.settingsTown.visible) {
          settingsEl.hidden = false;
          const sx = townX.west;
          const sy = openWater ? 148 : Math.max(104, Math.min(h - HELM_CLEAR, spots.settingsTown.y));
          placeHarbour(settingsEl, spots.settingsTown, sx, sy);
          anchors.push({ id: 'settingsTown', x: sx, y: sy });
        } else {
          settingsEl.hidden = true;
        }
      }
      const contentEl = contentBtnRef.current;
      if (contentEl) {
        if (inTown === null && spots.contentTown.visible) {
          contentEl.hidden = false;
          const tx = townX.east;
          const ty = openWater ? 148 : Math.max(104, Math.min(h - HELM_CLEAR, spots.contentTown.y));
          placeHarbour(contentEl, spots.contentTown, tx, ty);
          anchors.push({ id: 'contentTown', x: tx, y: ty });
        } else {
          contentEl.hidden = true;
        }
      }
      const rawPills: ScreenPill[] = [];
      for (const [id, button] of Object.entries(buoyBtnRefs.current))
        if (button && !spots.buoys[id]) button.hidden = true;
      for (const [id, button] of Object.entries(bottleBtnRefs.current))
        if (button && !spots.bottles[id]) button.hidden = true;
      for (const [id, p] of Object.entries(spots.buoys)) {
        const btn = buoyBtnRefs.current[id];
        if (!btn) continue;
        if (inTown === null && p.visible && p.x >= 0 && p.x <= w && p.y >= 72 && p.y <= h) {
          btn.hidden = false;
          const bx = Math.max(28, Math.min(w - 28, p.x));
          const by = Math.max(96, Math.min(h - HELM_CLEAR, p.y));
          btn.style.transform = `translate3d(${bx.toFixed(1)}px, ${by.toFixed(1)}px, 0) translate(-50%, -50%)`;
        } else {
          btn.hidden = true;
        }
      }
      for (const [id, p] of Object.entries(spots.bottles)) {
        const btn = bottleBtnRefs.current[id];
        if (inTown === null && inSea && p.visible) {
          rawPills.push({ id: `bottle:${id}`, x: p.x, y: p.y });
        } else if (btn) {
          btn.hidden = true;
        }
      }
      const placed = deconflictPills(rawPills, w, h - HELM_CLEAR + 34, 144, 54, anchors);
      for (const p of placed) {
        const btn = bottleBtnRefs.current[p.id.slice(7)];
        if (btn) {
          btn.hidden = false;
          btn.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        }
      }
    },
    [size.w, size.h, openWater, testSail, dockMode, haulReady],
  );
  const applyHudRef = useRef(applyHudSpots);
  applyHudRef.current = applyHudSpots;
  const lastHudRef = useRef<{ spots: HudScreenSpots; dock: boolean; width: number; height: number } | null>(
    null,
  );
  // React commits (first paint, dialogs, job changes) rewrite JSX's fallback
  // styles. A frozen scene has no next animation frame to repair them.
  useLayoutEffect(() => {
    if (shown !== 'live') return;
    const last = lastHudRef.current;
    if (last && last.dock === dockMode && last.width === size.w && last.height === size.h) {
      applyHudSpots(last.spots);
    } else {
      for (const el of [
        settingsBtnRef.current,
        contentBtnRef.current,
        cabinBtnRef.current,
        ...Object.values(buoyBtnRefs.current),
        ...Object.values(bottleBtnRefs.current),
        ...Object.values(dockBtnRefs.current),
      ])
        if (el) el.hidden = true;
    }
  });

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

  // Sync browser chrome theme-color with active solar sky.
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    meta?.setAttribute('content', themeColorFor(activeTime));
    return () => meta?.setAttribute('content', '#040d14');
  }, [activeTime]);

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
    tuning,
    dockCounts: { fish: heldCount, kept: hold, open: all.length },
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
    tuning,
    dockCounts: { fish: heldCount, kept: hold, open: all.length },
  };

  const startCatchRingFor = useCallback((b: BayBuoy) => {
    // A second cast must not strand the first float in its local deck fate.
    if (ringRef.current || caughtRef.current) return;
    setFates((f) => ({ ...f, [b.id]: 'deck' }));
    sceneRef.current?.setCastLine(b.id);
    sceneRef.current?.triggerPulse(true);
    const nextRing = createCatchRing(b.job, b.highFit);
    ringRef.current = nextRing;
    setRing(nextRing);
  }, []);

  const completeDock = useCallback(() => {
    returnRef.current = false;
    setReturning(false);
    setChart(false);
    setActiveBuilding(null);
    setDockLean(null);
    setTownZone(null);
    setOpenWater(false);
    dockModeRef.current = true;
    setDockMode(true);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete('wheelhouse');
    window.history.replaceState(null, '', nextUrl.toString());
    requestAnimationFrame(() => {
      if (!document.querySelector('dialog[open]'))
        document.querySelector<HTMLButtonElement>('.wl .h-menu')?.focus({ preventScroll: true });
    });
  }, []);
  // Boot lazy `three/webgpu` scene.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !canDraw()) return;
    el.dataset.generation = String(sceneGeneration);
    lastHudRef.current = null;
    let live: BoatScene | null = null;
    let unwatch: (() => void) | null = null;
    let gone = false;
    let retried = false;
    const bootAbort = new AbortController();

    const begin = async () => {
      if (gone) return;
      let lostDuringBoot = false;
      const recoveringHome = recoverHomeRef.current;
      let firstPaint = false;
      let recoveryInstalled = false;
      const markLive = () => {
        if (!gone && firstPaint && (!recoveringHome || recoveryInstalled)) {
          setShown('live');
          setBooting(false);
        }
      };
      setBooting(true);
      try {
        const { startBoatScene } = await import('./stage/boatScene');
        if (gone) return;
        const snap = initRef.current;
        const scene = await startBoatScene(el, {
          still: lookdev ? false : still,
          forceWebGL,
          testSail,
          dockMode: dockModeRef.current && !recoveringHome,
          recoverFromSea: recoveringHome,
          skipWharf: skipWharfRef.current,
          initialBoat: boatPosRef.current,
          onReturnCancelled: () => {
            if (gone) return;
            returnRef.current = false;
            setReturning(false);
          },
          onDocked: () => {
            if (!gone && returnRef.current) completeDock();
          },
          signal: bootAbort.signal,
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
          onSighting: (kind) => {
            if (!gone) setSightings((old) => (old.includes(kind) ? old : [...old, kind]));
          },
          onShown: () => {
            if (gone) return;
            firstPaint = true;
            markLive();
          },
          onFps: (next) => {
            if (!gone) setFps(next);
          },
          onTelemetry: (next) => {
            if (!gone) setTelemetry(next);
          },
          onHudUpdate: (spots) => {
            if (gone) return;
            const dock = spots.dockStations !== undefined;
            lastHudRef.current = { spots, dock, width: el.clientWidth, height: el.clientHeight };
            if (dock === dockModeRef.current) applyHudRef.current(spots);
          },
          onBoatUpdate: (bState) => {
            if (gone) return;
            boatPosRef.current = bState;
            if (stats && stageRef.current) {
              stageRef.current.dataset.heading = String(bState.yaw);
              stageRef.current.dataset.speed = String(bState.speed);
              stageRef.current.dataset.boatX = bState.x.toFixed(4);
              stageRef.current.dataset.boatZ = bState.z.toFixed(4);
            }
            if (dockModeRef.current) return;
            if (testSail) {
              testSailCtrlRef.current?.onBoat(bState.x, bState.z);
              return;
            }
            const inSea = bState.x >= OPEN_WATER_THRESHOLD_X && bState.z >= 3.0;
            const nextTown: 'settings' | 'content' | null = isInSettingsTown(bState.x, bState.z)
              ? 'settings'
              : isInContentTown(bState.x, bState.z)
                ? 'content'
                : null;
            setOpenWater((prev) => (prev === inSea ? prev : inSea));
            setTownZone((prev) => (prev === nextTown ? prev : nextTown));
            let nearest: string | null = null;
            let reach = CAST_RANGE;
            for (const b of buoysRef.current) {
              const gap = Math.hypot(bState.x - b.x, bState.z - b.z);
              if (gap <= reach) {
                reach = gap;
                nearest = b.id;
              }
            }
            setBesideId((prev) => (prev === nearest ? prev : nearest));
            if (returnRef.current) return;
            const pending = pendingCastRef.current;
            if (pending && Math.hypot(bState.x - pending.x, bState.z - pending.z) <= CAST_RANGE) {
              pendingCastRef.current = null;
              scene.setAutoTarget(null);
              startCatchRingFor(pending);
            } else if (
              assistRef.current &&
              nextTown === null &&
              !ringRef.current &&
              !caughtRef.current &&
              !pending &&
              !pendingBottleRef.current &&
              !pendingBuildingRef.current &&
              !document.hidden
            ) {
              const lastCancelled = lastCancelledBuoyRef.current;
              if (lastCancelled) {
                const prevBuoy = buoysRef.current.find((b) => b.id === lastCancelled);
                if (!prevBuoy || Math.hypot(bState.x - prevBuoy.x, bState.z - prevBuoy.z) > 2.2) {
                  lastCancelledBuoyRef.current = null;
                }
              }
              const nearSpot = buoysRef.current.find(
                (b) =>
                  b.id !== lastCancelledBuoyRef.current && Math.hypot(bState.x - b.x, bState.z - b.z) <= 1.45,
              );
              if (nearSpot) {
                scene.setAutoTarget(null);
                startCatchRingFor(nearSpot);
              }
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
            if (pendingBld) {
              const bldTown = TOWN_BUILDINGS.find((b) => b.id === pendingBld)?.town;
              if (nextTown === bldTown) {
                pendingBuildingRef.current = null;
                scene.setAutoTarget(null);
                setActiveBuilding(pendingBld);
              }
            }
          },
          onLost: () => {
            if (gone) return;
            lostDuringBoot = !live;
            lastHudRef.current = null;
            recoverHomeRef.current = recoveringHome && !live;
            returnRef.current = false;
            setReturning(false);
            pendingDestination.current = null;
            pendingCastRef.current = null;
            pendingBottleRef.current = null;
            pendingBuildingRef.current = null;
            setShown('fallback');
            setBackend('none');
            setBooting(false);
            for (const button of Object.values(dockBtnRefs.current)) {
              if (!button) continue;
              if (document.activeElement === button)
                document.querySelector<HTMLButtonElement>('.wl .h-menu')?.focus({ preventScroll: true });
              button.hidden = true;
            }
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
        if (gone || lostDuringBoot) {
          scene.dispose();
          return;
        }
        if (dockModeRef.current && !scene.dockAvailable) {
          scene.dispose();
          setBooting(false);
          return;
        }
        live = scene;
        sceneRef.current = scene;
        // Starting takes seconds, and the effects above had no scene to tell while it ran. Hand it
        // whatever arrived meanwhile; jobs usually do, and without them there is nothing to fish.
        const cur = initRef.current;
        if (cur.lamp !== snap.lamp) scene.setLamp(cur.lamp);
        // A look-dev preset owns its sky, so live data must not replace it.
        if (
          !lookdev &&
          (cur.dayMix !== snap.dayMix || cur.swell !== snap.swell || cur.starry !== snap.starry)
        ) {
          scene.setSolar(cur.dayMix, cur.swell, cur.starry);
        }
        if (cur.tuning !== snap.tuning) scene.setTuning(cur.tuning);
        if (
          cur.hold !== snap.hold ||
          cur.sentCount !== snap.sentCount ||
          cur.repliedCount !== snap.repliedCount
        ) {
          scene.setMilestones(cur.hold, cur.sentCount, cur.repliedCount);
        }
        if (cur.harbourLit !== snap.harbourLit) scene.setHarbourState(cur.harbourLit);
        if (cur.buoys !== snap.buoys) scene.setBuoys(cur.buoys);
        if (cur.bottles !== snap.bottles) scene.setBottles(cur.bottles);
        scene.setDockCounts(cur.dockCounts);
        if (recoveringHome) {
          // A reappearing model restores the saved sea pose, not a new moored boat.
          recoverHomeRef.current = false;
          dockModeRef.current = false;
          setDockMode(false);
          const url = new URL(window.location.href);
          url.searchParams.set('wheelhouse', 'sea');
          window.history.replaceState(null, '', url.toString());
          returnRef.current = true;
          setReturning(true);
          if (!scene.returnHome()) {
            returnRef.current = false;
            setReturning(false);
          }
          recoveryInstalled = true;
          markLive();
        }
        if (pendingDestination.current) {
          const destination = pendingDestination.current;
          pendingDestination.current = null;
          scene.setAutoTarget(destination);
        }
        setBackend(scene.backend);
        unwatch?.();
        unwatch = watchSize(el, () => live?.resize(el.clientWidth, el.clientHeight));
      } catch (e) {
        if (gone) return;
        setBooting(false);
        setBackend('none');
        setShown('fallback');
        console.warn('The Boat stays a still picture:', e);
      }
    };
    begin();
    return () => {
      gone = true;
      bootAbort.abort();
      unwatch?.();
      sceneRef.current = null;
      live?.dispose();
    };
  }, [forceWebGL, still, lookdev, testSail, sceneGeneration, startCatchRingFor, stats, completeDock]);

  // Sync dock lean-in camera target, live data counts & keyboard navigation in ?wheelhouse=dock mode.
  useEffect(() => {
    if (!dockMode) return;
    sceneRef.current?.setDockLean(dockLean);
  }, [dockMode, dockLean]);
  useEffect(() => {
    sceneRef.current?.setDockCounts({
      fish: heldCount,
      kept: hold,
      open: all.length,
    });
  }, [heldCount, hold, all.length]);
  useEffect(() => {
    if (!dockMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'ArrowLeft') sceneRef.current?.setDockPan(-0.14);
      else if (e.key === 'ArrowRight') sceneRef.current?.setDockPan(0.14);
      else if (e.key === 'Escape') setDockLean(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dockMode]);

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
          ringRef.current = null;
          setRing(null);
          setCaughtOccurrence(undefined);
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
      if (ringRef.current || caughtRef.current) return;
      sceneRef.current?.setAutoTarget(null);
      pendingCastRef.current = null;
      pendingBuildingRef.current = null;
      pendingBottleRef.current = null;
      if (still) {
        // Reduce Motion / assistive quick path: skip timed sweep and open WetNote directly.
        setFates((f) => ({ ...f, [b.id]: 'deck' }));
        setCaughtOccurrence(undefined);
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
      sceneRef.current?.setAutoTarget(null);
      pendingBottleRef.current = null;
      pendingBuildingRef.current = null;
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
      lastCancelledBuoyRef.current = cur.job.id;
      setFates((f) => {
        const { [cur.job.id]: _gone, ...rest } = f;
        return rest;
      });
    }
    sceneRef.current?.setCastLine(null);
    ringRef.current = null;
    setRing(null);
    requestAnimationFrame(() => {
      if (!document.querySelector('dialog[open]'))
        document.querySelector<HTMLButtonElement>('.wl .h-menu')?.focus({ preventScroll: true });
    });
  }, []);

  const cancelHomeRecovery = () => {
    if (!recoverHomeRef.current) return;
    recoverHomeRef.current = false;
    skipWharfRef.current = true;
    setSceneGeneration((n) => n + 1);
  };
  function openJobs() {
    cancelHomeRecovery();
    pendingCastRef.current = null;
    pendingBottleRef.current = null;
    pendingBuildingRef.current = null;
    sceneRef.current?.setAutoTarget(null);
    if (ringRef.current) cancelRing();
    setLogbook({ open: true, at: null, jobs: true });
  }

  const releaseCatch = useCallback(() => {
    if (caught) {
      const id = caught.id;
      lastCancelledBuoyRef.current = id;
      setFates((f) => {
        if (f[id] !== 'deck') return f;
        const { [id]: _gone, ...rest } = f;
        return rest;
      });
    }
    sceneRef.current?.setCastLine(null);
    setCaught(null);
    setCaughtOccurrence(undefined);
  }, [caught]);

  const onDecided = useCallback((job: Job, fate: 'hold' | 'back') => {
    setFates((f) => ({ ...f, [job.id]: fate }));
    sceneRef.current?.setCastLine(null);
    setCaught(null);
    setCaughtOccurrence(undefined);
  }, []);

  // Wheel & trackpad pinch zoom (non-passive listener so preventDefault blocks page zoom/scroll).
  useEffect(() => {
    const el = touchRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unitScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 320 : 1;
      const deltaY = e.deltaY * unitScale * (e.ctrlKey ? 2.2 : 1);
      sceneRef.current?.zoomByWheel(deltaY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Split-screen touch surface: bottom 1/3 floating joystick, upper 2/3 orbit, 2-finger pinch zoom.
  const onTouchDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const yRel = e.clientY - rect.top;
    const pointers = pointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic or already-released pointers (e.g. rapid multi-touch on WebKit).
    }
    if (dockMode) {
      gestureRef.current = { kind: 'orbit', id: e.pointerId, lx: e.clientX, ly: e.clientY };
      return;
    }
    if (pointers.size >= 2) {
      if (gestureRef.current?.kind === 'joy') {
        sceneRef.current?.setJoystick({ active: false, dx: 0, dy: 0 });
        setJoyVisual(null);
      }
      const [p1, p2] = Array.from(pointers.values());
      gestureRef.current = {
        kind: 'pinch',
        dist: Math.max(12, Math.hypot(p1.x - p2.x, p1.y - p2.y)),
        midX: (p1.x + p2.x) * 0.5,
        midY: (p1.y + p2.y) * 0.5,
      };
      return;
    }
    if (yRel >= rect.height * 0.66) {
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      pendingBuildingRef.current = null;
      sceneRef.current?.setAutoTarget(null);
      gestureRef.current = { kind: 'joy', id: e.pointerId, ox: e.clientX, oy: e.clientY };
      setJoyVisual({ x: e.clientX - rect.left, y: yRel, dx: 0, dy: 0 });
    } else {
      gestureRef.current = { kind: 'orbit', id: e.pointerId, lx: e.clientX, ly: e.clientY };
    }
  };

  const onTouchMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const g = gestureRef.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (pointers.size < 2) return;
      const [p1, p2] = Array.from(pointers.values());
      const nextDist = Math.max(12, Math.hypot(p1.x - p2.x, p1.y - p2.y));
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;
      sceneRef.current?.zoomBy(g.dist / nextDist);
      const midDx = midX - g.midX;
      const midDy = midY - g.midY;
      if (midDx !== 0 || midDy !== 0) {
        sceneRef.current?.setOrbit(-midDx * 0.0055, midDy * 0.0045);
      }
      g.dist = nextDist;
      g.midX = midX;
      g.midY = midY;
      return;
    }
    if (g.id !== e.pointerId) return;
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
      if (dockMode) {
        if (dockLean) setDockLean(null);
        sceneRef.current?.setDockPan(-dx * 0.0042);
      } else {
        sceneRef.current?.setOrbit(-dx * 0.0055, dy * 0.0045);
      }
    }
  };

  const onTouchEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    pointers.delete(e.pointerId);
    const g = gestureRef.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (pointers.size === 1) {
        const entry = pointers.entries().next().value;
        if (entry) {
          gestureRef.current = { kind: 'orbit', id: entry[0], lx: entry[1].x, ly: entry[1].y };
          return;
        }
      }
      gestureRef.current = null;
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.kind === 'joy') {
      sceneRef.current?.setJoystick({ active: false, dx: 0, dy: 0 });
      setJoyVisual(null);
    }
    gestureRef.current = null;
  };

  const enterSea = useCallback(() => {
    recoverHomeRef.current = false;
    setDockLean(null);
    dockModeRef.current = false;
    setDockMode(false);
    if (sceneRef.current?.dockAvailable) sceneRef.current.castOff();
    else {
      skipWharfRef.current = true;
      setShown('fallback');
      setBackend('none');
      setSceneGeneration((n) => n + 1);
    }
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('wheelhouse', 'sea');
    window.history.replaceState(null, '', nextUrl.toString());
    requestAnimationFrame(() =>
      document.querySelector<HTMLButtonElement>('.wl .h-menu')?.focus({ preventScroll: true }),
    );
  }, []);
  const enterDock = useCallback(() => {
    setChart(false);
    setActiveBuilding(null);
    pendingCastRef.current = null;
    pendingBottleRef.current = null;
    pendingBuildingRef.current = null;
    pendingDestination.current = null;
    const scene = sceneRef.current;
    if (returnRef.current) {
      scene?.setAutoTarget(null);
      returnRef.current = false;
      setReturning(false);
      return;
    }
    if (scene?.dockAvailable) {
      returnRef.current = true;
      setReturning(true);
      if (!scene.returnHome()) {
        returnRef.current = false;
        setReturning(false);
      }
      return;
    }
    // Nonspatial home access while requesting a fresh validated wharf. The actual
    // boat pose remains at sea; a successful retry resumes the return from there.
    setShown('fallback');
    setBackend('none');
    skipWharfRef.current = false;
    recoverHomeRef.current = true;
    dockModeRef.current = true;
    setDockMode(true);
    setDockLean(null);
    setTownZone(null);
    setOpenWater(false);
    setSceneGeneration((n) => n + 1);
  }, []);
  const goTown = useCallback(
    (town: 'settings' | 'content') => {
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      pendingBuildingRef.current = null;
      const anchor = town === 'settings' ? SETTINGS_ANCHOR : CONTENT_ANCHOR;
      if (!sceneRef.current)
        xfade(() => {
          setOpenWater(false);
          setTownZone(town);
        });
      if (dockMode) {
        enterSea();
        if (sceneRef.current?.dockAvailable) sceneRef.current.setAutoTarget(anchor);
        else pendingDestination.current = anchor;
      } else if (sceneRef.current) {
        sceneRef.current.faceDirection(false);
        sceneRef.current.setAutoTarget({ x: anchor.x, z: anchor.z });
        sceneRef.current.triggerPulse(true);
      } else {
        pendingDestination.current = anchor;
      }
    },
    [xfade, dockMode, enterSea],
  );

  const goOpenWater = useCallback(() => {
    pendingCastRef.current = null;
    pendingBottleRef.current = null;
    pendingBuildingRef.current = null;
    if (!sceneRef.current)
      xfade(() => {
        setTownZone(null);
        setOpenWater(true);
      });
    if (dockMode) {
      enterSea();
      if (sceneRef.current?.dockAvailable) sceneRef.current.setAutoTarget(OPEN_WATER_ANCHOR);
      else pendingDestination.current = OPEN_WATER_ANCHOR;
    } else if (sceneRef.current) {
      sceneRef.current.setAutoTarget({ x: OPEN_WATER_ANCHOR.x, z: OPEN_WATER_ANCHOR.z });
      sceneRef.current.triggerPulse(true);
    } else {
      pendingDestination.current = OPEN_WATER_ANCHOR;
    }
  }, [xfade, dockMode, enterSea]);

  const goSurfaceSpot = useCallback(
    (target: { x: number; z: number }, seaZone: boolean) => {
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      pendingBuildingRef.current = null;
      if (!sceneRef.current)
        xfade(() => {
          setTownZone(null);
          setOpenWater(seaZone);
        });
      if (dockMode) {
        enterSea();
        if (sceneRef.current?.dockAvailable) {
          if (target === DOCK_APPROACH) sceneRef.current.faceDirection(false);
          sceneRef.current.setAutoTarget(target);
        } else pendingDestination.current = target;
      } else if (sceneRef.current) {
        if (target === DOCK_APPROACH) sceneRef.current.faceDirection(false);
        sceneRef.current.setAutoTarget(target);
      } else {
        pendingDestination.current = target;
      }
    },
    [xfade, dockMode, enterSea],
  );

  const onBuildingClick = useCallback(
    (id: TownBuildingId) => {
      sceneRef.current?.setAutoTarget(null);
      pendingBuildingRef.current = null;
      pendingCastRef.current = null;
      pendingBottleRef.current = null;
      const bldTown = TOWN_BUILDINGS.find((b) => b.id === id)?.town ?? 'settings';
      const anchor = bldTown === 'settings' ? SETTINGS_ANCHOR : CONTENT_ANCHOR;
      const dockedHere =
        bldTown === 'settings'
          ? isInSettingsTown(boatPosRef.current.x, boatPosRef.current.z)
          : isInContentTown(boatPosRef.current.x, boatPosRef.current.z);
      if (still || dockedHere || !sceneRef.current) {
        sceneRef.current?.setAutoTarget({ x: anchor.x, z: anchor.z });
        setTownZone(bldTown);
        setActiveBuilding(id);
      } else {
        pendingBuildingRef.current = id;
        sceneRef.current.setAutoTarget({ x: anchor.x, z: anchor.z });
        sceneRef.current.triggerPulse(true);
      }
    },
    [still],
  );

  const onDockStationClick = useCallback(
    (id: DockStationId, viaMenu = false) => {
      if (id === 'boat') {
        enterSea();
        return;
      }
      if (id === 'haul') {
        if (!haulReady || !firstHeld || !firstOccurrence) {
          setCatchNotice('Could not load the haul. Try again.');
          void catchBox.refetch();
          if (firstHeldId && !fromList) void heldDetail.refetch();
          return;
        }
        setCatchNotice(null);
        dockReturnFocus.current = viaMenu ? null : (dockBtnRefs.current.haul ?? null);
        setDockLean(id);
        setCaughtOccurrence(firstOccurrence.occurrence);
        setCaught(firstHeld);
        return;
      }
      dockReturnFocus.current = dockBtnRefs.current[id] ?? null;
      setDockLean(id);
      if (id === 'desk') {
        setLogbook({ open: true, at: null });
      } else if (id === 'board') {
        setLogbook({ open: true, at: null, board: true });
      }
    },
    [enterSea, haulReady, firstHeld, firstOccurrence, catchBox, firstHeldId, fromList, heldDetail],
  );

  const restoreDockFocus = () => {
    const origin = dockReturnFocus.current;
    dockReturnFocus.current = null;
    requestAnimationFrame(() => {
      if (document.querySelector('dialog[open]')) return;
      if (origin?.isConnected && !origin.hidden) origin.focus({ preventScroll: true });
      else document.querySelector<HTMLButtonElement>('.wl .h-menu')?.focus({ preventScroll: true });
    });
  };

  const uptime = useUptime(stats);
  const seaCueNote = waiting.sea ?? waiting.horizon ?? null;
  const buildingSub: Record<TownBuildingId, string> = {
    lighthouse: litBuildings.lighthouse ?? 'Boards & AI',
    signal: 'Lamp & solar light',
    boathouse: litBuildings.boathouse ?? 'Facts & templates',
    office: litBuildings.office ?? 'Replies & stakes',
  };

  // Sync light.ts palette tokens directly on main.wl for guaranteed contrast across every solar hour.
  const mainStyle = {
    ...worldTokens,
    '--w-lamp': lamp.lamp,
  } as CSSProperties;

  return (
    <main
      className="wl"
      data-shown={shown}
      data-loading={booting ? 'true' : undefined}
      data-backend={backend}
      data-motion={still ? 'still' : 'moving'}
      data-xfade={xfadePhase}
      data-time={activeTime}
      data-weather={weather.kind}
      data-sea={openWater ? 'true' : 'false'}
      data-harbour={!dockMode && townZone !== null ? 'true' : 'false'}
      data-town={dockMode ? undefined : (townZone ?? undefined)}
      data-lamp={shell.accent}
      data-lookdev={lookdev ? lookdev.preset.id : undefined}
      data-lookdev-clean={lookdev?.hideHud ? 'true' : undefined}
      data-testsail={testSail ? 'true' : undefined}
      data-dock={dockMode ? 'true' : undefined}
      style={mainStyle}
    >
      {/* Hidden place list for keyboard and VoiceOver: first on screen. */}
      <nav aria-label="Places" className="vh">
        <ul>
          {dockMode && (
            <li>
              <span aria-current="location">Wheelhouse</span>
            </li>
          )}
          <li>
            <button
              type="button"
              aria-current={!dockMode && townZone === 'settings' ? 'location' : undefined}
              onClick={() => goTown('settings')}
            >
              Bellwatch{!dockMode && townZone === 'settings' ? ', you are here' : ''}
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={!dockMode && townZone === 'content' ? 'location' : undefined}
              onClick={() => goTown('content')}
            >
              Millhaven{!dockMode && townZone === 'content' ? ', you are here' : ''}
              {waiting.shore ? `, ${waiting.shore}` : ''}
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={!dockMode && townZone === null && !openWater ? 'location' : undefined}
              onClick={() => goSurfaceSpot(DOCK_APPROACH, false)}
            >
              Boat{!dockMode && townZone === null && !openWater ? ', you are here' : ''}
              {waiting.surface ? `, ${waiting.surface}` : ''}
            </button>
          </li>
          <li>
            <button
              type="button"
              aria-current={!dockMode && townZone === null && openWater ? 'location' : undefined}
              onClick={goOpenWater}
            >
              Open water{!dockMode && townZone === null && openWater ? ', you are here' : ''}
              {seaCueNote ? `, ${seaCueNote}` : ''}
            </button>
          </li>
        </ul>
      </nav>

      <div className="wl-xfade">
        <div className="wl-stage" ref={stageRef} aria-hidden="true" />

        {/* Full-screen split touch controller (bottom 1/3 floating joystick, upper 2/3 camera orbit, 2-finger pinch zoom). */}
        <div
          ref={touchRef}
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

        <div className="wl-hud" data-bearings={showBearings}>
          <header className="vh" aria-live="polite">
            <p className="w-place">
              {dockMode
                ? 'Wheelhouse'
                : townZone === 'settings'
                  ? 'Bellwatch'
                  : townZone === 'content'
                    ? 'Millhaven'
                    : openWater
                      ? 'Open water'
                      : 'Boat'}
            </p>
            <h1 className="w-title">{head.title}</h1>
            <p className="w-sub">{head.sub}</p>
          </header>

          {dockMode && (
            <>
              {DOCK_STATIONS.filter((st) => st.id !== 'haul' || haulReady).map((st) => {
                const count =
                  st.id === 'desk' ? hold : st.id === 'board' ? all.length : st.id === 'haul' ? heldCount : 0;
                const aria =
                  st.id === 'desk'
                    ? count > 0
                      ? `Logbook, ${count} kept`
                      : 'Logbook'
                    : st.id === 'board'
                      ? count > 0
                        ? `Board, ${count} postings`
                        : 'Board'
                      : st.id === 'haul'
                        ? `Haul, ${heldCount} ${heldCount === 1 ? 'catch' : 'catches'}`
                        : 'Cast off';
                return (
                  <button
                    key={st.id}
                    ref={
                      st.id === 'haul'
                        ? haulBtnRef
                        : (el) => {
                            dockBtnRefs.current[st.id] = el;
                          }
                    }
                    type="button"
                    className="wl-dock-hit"
                    hidden
                    data-station={st.id}
                    data-active={dockLean === st.id ? 'true' : undefined}
                    aria-label={aria}
                    onPointerEnter={() => sceneRef.current?.setDockHover(st.id)}
                    onPointerLeave={() => sceneRef.current?.setDockHover(null)}
                    onFocus={() => sceneRef.current?.setDockHover(st.id)}
                    onBlur={() => sceneRef.current?.setDockHover(null)}
                    onClick={() => {
                      sceneRef.current?.setDockHover(st.id);
                      onDockStationClick(st.id);
                    }}
                  />
                );
              })}
            </>
          )}

          {/* Projected diegetic Cove Town landmarks (shown outside towns to sail dockside). */}
          {!dockMode && townZone === null && (
            <>
              <button
                ref={settingsBtnRef}
                type="button"
                className="wl-harbour-tag"
                hidden={shown === 'live' || !fallbackSpots.settingsTown.visible}
                style={{
                  transform: `translate3d(${fallbackSpots.settingsTown.x.toFixed(1)}px, ${fallbackSpots.settingsTown.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                }}
                onClick={() => goTown('settings')}
              >
                <span>Bellwatch</span>
              </button>
              <button
                ref={contentBtnRef}
                type="button"
                className="wl-harbour-tag"
                hidden={shown === 'live' || !fallbackSpots.contentTown.visible}
                style={{
                  transform: `translate3d(${fallbackSpots.contentTown.x.toFixed(1)}px, ${fallbackSpots.contentTown.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                }}
                onClick={() => goTown('content')}
              >
                <span>Millhaven</span>
              </button>
            </>
          )}

          {!dockMode && townZone && (
            <nav className="wl-landing" aria-label={townZone === 'settings' ? 'Bellwatch' : 'Millhaven'}>
              {TOWN_BUILDINGS.filter((bld) => bld.town === townZone).map((bld) => (
                <button
                  type="button"
                  key={bld.id}
                  className="wl-bld-tag"
                  data-building={bld.id}
                  data-lit={bld.id !== 'signal' && litBuildings[bld.id] !== null ? 'true' : undefined}
                  onClick={() => onBuildingClick(bld.id)}
                >
                  <span className="wl-bottle-dot" aria-hidden="true" />
                  {bld.name}
                  <span className="vh"> {buildingSub[bld.id]}</span>
                </button>
              ))}
            </nav>
          )}

          {/* Projected diegetic Boat Cabin target -> Logbook */}
          {!dockMode && (
            <button
              ref={cabinBtnRef}
              type="button"
              className="wl-cabin"
              hidden={shown === 'live' || !fallbackSpots.cabin.visible}
              style={{
                transform: `translate3d(${fallbackSpots.cabin.x.toFixed(1)}px, ${fallbackSpots.cabin.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
              }}
              aria-label={hold > 0 ? `Open your logbook, ${hold} kept` : 'Open your logbook'}
              onClick={() => setLogbook({ open: true, at: null })}
            >
              {hold > 0 && <span className="wl-cabin-warm" aria-hidden="true" />}
            </button>
          )}

          {/* Card-free tactile 3D fishing spots on the water (zero job cards at rest, ADR-050 #538). */}
          {!dockMode &&
            buoys.map((b, index) => {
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
                  className="wl-fish-spot"
                  data-slot={b.slotIndex}
                  data-hot={b.highFit ? 'true' : undefined}
                  aria-label={b.highFit ? 'Cast at ripples with fish' : 'Cast at fishing float'}
                  hidden={!fb.visible}
                  style={{
                    animationDelay: `${-index * 1.7}s`,
                    transform: `translate3d(${fb.x.toFixed(1)}px, ${fb.y.toFixed(1)}px, 0) translate(-50%, -50%)`,
                  }}
                  onClick={() => onBuoyClick(b)}
                >
                  <span className="wl-spot-cue" aria-hidden="true" />
                </button>
              );
            })}

          {/* Projected diegetic 3D drifting bottle tags in Open water (visual urgency without numbers) */}
          {!dockMode &&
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

          {!ring && (
            <div className="wl-helm">
              <SeaMenu
                kept={hold}
                onLogbook={() => {
                  cancelHomeRecovery();
                  sceneRef.current?.setAutoTarget(null);
                  dockReturnFocus.current = null;
                  setLogbook({ open: true, at: null });
                }}
                onChart={() => setChart(true)}
                onInventory={openJobs}
                onHaul={
                  dockMode && heldCount > 0 && !catchBox.isError
                    ? () => onDockStationClick('haul', true)
                    : undefined
                }
                onRetryHaul={
                  dockMode && catchEnabled && catchBox.isError
                    ? () => {
                        void catchBox.refetch();
                      }
                    : undefined
                }
                onWheelhouse={dockMode ? undefined : enterDock}
                returning={returning}
                onCastOff={dockMode ? enterSea : undefined}
                onBoard={
                  dockMode
                    ? () => {
                        cancelHomeRecovery();
                        dockReturnFocus.current = null;
                        setLogbook({ open: true, at: null, board: true });
                      }
                    : undefined
                }
              />
              {!dockMode && beside && (
                <button
                  type="button"
                  className="iron h-cast"
                  aria-label="Cast here"
                  onClick={() => onBuoyClick(beside)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M14 3.5a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zM14 7.1V15a4.6 4.6 0 0 1-9.2 0v-2.4l3 2.6" />
                  </svg>
                  Cast
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Non-punishing ~1.5s Dredge catch timing ring */}
      {ring && (
        <dialog
          ref={ringDialogRef}
          className="wl-ring-veil"
          aria-label="Fishing line"
          onCancel={(e) => {
            e.preventDefault();
            cancelRing();
          }}
        >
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
            <button type="button" className="wl-ring-cancel" onClick={openJobs}>
              Inventory
            </button>
            <button type="button" className="wl-ring-cancel" onClick={cancelRing}>
              Hang back
            </button>
          </div>
        </dialog>
      )}

      {stats && (
        <p className="wl-stats" aria-live="off">
          {backend === 'none' ? 'still picture' : backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} · {fps} fps ·{' '}
          {uptime} · DPR {telemetry.dpr.toFixed(2)}
          {losses > 0 ? ` · GPU lost ${losses}×` : ''}
        </p>
      )}

      {measure && (
        <Suspense fallback={null}>
          <MeasurePanel
            getScene={() => sceneRef.current}
            live={shown === 'live'}
            still={still}
            rendererLosses={losses}
          />
        </Suspense>
      )}

      {testSail && (
        <Suspense fallback={null}>
          <TestSailPanel
            getScene={() => sceneRef.current}
            live={shown === 'live'}
            width={size.w}
            height={size.h}
            controllerRef={testSailCtrlRef}
          />
        </Suspense>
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
            onApplyPreset={
              dockMode ? undefined : (presetId) => sceneRef.current?.applyLookdevPreset(presetId)
            }
            onPulse={() => sceneRef.current?.triggerPulse(false)}
          />
        </Suspense>
      )}

      <Chart
        open={chart}
        bearings={showBearings}
        sightings={sightings}
        onPulse={() => {
          setChart(false);
          setShowBearings((shown) => !shown);
          sceneRef.current?.triggerPulse(true);
        }}
        onExplore={(destination) => {
          setChart(false);
          const target = { shoal: SHOAL, trench: TRENCH, passage: PASSAGE }[destination];
          sceneRef.current?.faceDirection(destination !== 'shoal');
          goSurfaceSpot(target, false);
        }}
        autoCast={autoCast}
        onAutoCast={still ? undefined : setAutoCast}
        onClose={() => {
          setChart(false);
          if (dockMode) restoreDockFocus();
        }}
        here={dockMode ? 'wheelhouse' : herePlace}
        accent={shell.accent}
        onAccent={shell.setAccent}
        light={lightChoice}
        onLight={(next) => {
          saveLight(next);
          setLightChoice(next);
        }}
        onGo={(to) => {
          setChart(false);
          if (to === 'port') {
            goTown('settings');
          } else if (to === 'shore') {
            goTown('content');
          } else if (to === 'sea' || to === 'horizon') {
            goOpenWater();
          } else {
            goSurfaceSpot(DOCK_APPROACH, false);
          }
        }}
        onWheelhouse={dockMode ? undefined : enterDock}
        returning={returning}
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
        onOpenLogbook={() => {
          setActiveBuilding(null);
          setLogbook({ open: true, at: null });
        }}
        accent={shell.accent}
        onAccent={shell.setAccent}
        light={lightChoice}
        onLight={(next) => {
          saveLight(next);
          setLightChoice(next);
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

      {catchNotice && (
        <p className="wl-stats" role="status">
          {catchNotice}
        </p>
      )}
      <WetNote
        job={caught}
        canStow={catchEnabled && !dockMode && !caughtOccurrence}
        catchOccurrence={caughtOccurrence}
        onCatchConflict={() => setCatchNotice('Haul changed. Check it again.')}
        onDecided={(j, fate) => {
          onDecided(j, fate);
          if (caughtOccurrence) {
            setDockLean(null);
            restoreDockFocus();
          }
        }}
        onClose={() => {
          releaseCatch();
          if (caughtOccurrence) {
            setDockLean(null);
            restoreDockFocus();
          }
        }}
        onRead={(j) => {
          const occurrence = caughtOccurrence;
          releaseCatch();
          setLogbook({
            open: true,
            at: j.id,
            catchOccurrence: occurrence,
            catchJob: occurrence ? j : undefined,
          });
        }}
      />

      <Logbook
        open={logbook.open}
        at={logbook.at}
        catchOccurrence={logbook.catchOccurrence}
        onCatchConflict={() => setCatchNotice('Haul changed. Check it again.')}
        openings={logbook.jobs ? line.eligible : undefined}
        boardJobs={logbook.board ? all : undefined}
        emptyMessage={
          jobs.isPending ? 'Loading jobs…' : jobs.isError ? 'Could not load jobs.' : 'No openings right now.'
        }
        entries={entries}
        jobs={
          logbook.catchJob && !all.some((j) => j.id === logbook.catchJob?.id)
            ? [...all, logbook.catchJob]
            : all
        }
        onClose={() => {
          setLogbook({ open: false, at: null });
          setDockLean(null);
          if (dockMode) restoreDockFocus();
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
