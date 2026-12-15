import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type Job, useJobs, useTracker } from '@/api/api';
import { AddJobSheet } from '../AddJob';
import { lampOf } from '../accents';
import { useShell } from '../context';
import posterUrl from './art/boat-night-poster.webp';
import { Chart } from './Chart';
import { Cues } from './Cues';
import { usePlaceCrossfade } from './crossfade';
import { Logbook } from './Logbook';
import { WetNote } from './Note';
import {
  bottleOf,
  computeViewport,
  cuesFrom,
  HIGH_FIT,
  headFor,
  holdCount,
  horizonOf,
  lineJobs,
  PLACE_NAMES,
  type Place,
  seaBottles,
  shallowJobs,
  waitingPlaces,
} from './scene';
import { useShared } from './shared';
import type { Backend, BoatScene } from './stage/boatScene';
import { frameToScreen, posterBox, SPOTS } from './stage/frame';
import { TagText } from './TagText';
import './stage/stage.css';

/** The browser chrome takes the night sky's colour at the frame's top edge. */
const THEME = '#253851';

const CAST_MS = 480;

const FISH = 'M0 0 C8 -7 26 -7 34 0 C26 7 8 7 0 0 Z M33 0 L44 -7 L41 0 L44 7 Z';

/** Place names in the new WaterLine world, paired with Cues' directions for assistive tech. */
const W3_PLACE_NAMES: Partial<Record<Place, string>> = {
  shore: 'Harbour',
  surface: 'Boat',
  sea: 'Open water',
  horizon: 'Open water',
  shallows: 'Below',
  deep: 'Below',
  seabed: 'Seabed',
};

type Shown = 'poster' | 'live';
type Fate = 'deck' | 'hold' | 'back';

/** True when the browser offers WebGPU or WebGL 2; without either the poster is the scene. */
function canDraw(): boolean {
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) return true;
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * The Boat (W2/W3): the home place, drawn live with three.js behind a poster, with fishing floats,
 * the wet note catch, the logbook (one job page for posting, stage, CV, letter, prep, and remove),
 * the chart with four warm lamp colours, living cues, and a pure-opacity Reduce Motion crossfade.
 */
export default function Stage() {
  const host = useRef<HTMLDivElement>(null);
  const poster = useRef<HTMLImageElement>(null);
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
  const [still] = useState(reduceMotion);
  const { phase: xfadePhase, transition: xfade } = usePlaceCrossfade(still);
  const shell = useShell();
  const lamp = lampOf(shell.accent);

  const jobs = useJobs();
  const tracker = useTracker();
  const all = jobs.data?.jobs ?? [];
  const entries = tracker.data?.entries ?? [];
  const line = useMemo(() => lineJobs(all), [all]);
  const shallow = useMemo(() => shallowJobs(all), [all]);
  const hold = useMemo(() => holdCount(entries), [entries]);
  const bottle = useMemo(() => bottleOf(entries), [entries]);
  const [now] = useState(() => new Date());
  const sea = useMemo(() => seaBottles(entries, now), [entries, now]);
  const edge = useMemo(() => horizonOf(entries, now), [entries, now]);

  const waiting = useMemo(
    () =>
      waitingPlaces({
        reply: bottle !== null,
        due: sea.due,
        fresh: line.floats.length,
        edge: edge.total,
        under: shallow.total,
      }),
    [bottle, sea.due, line.floats.length, edge.total, shallow.total],
  );
  const cues = useMemo(() => cuesFrom('surface', waiting), [waiting]);
  const head = headFor('surface', {
    lineTotal: line.total,
    hold,
    nearTotal: shallow.total,
    sent: 0,
    replied: 0,
    bottle: null,
    bottleRead: false,
    drifting: sea.total,
    nudges: sea.due,
    edge: edge.total,
    edgeDays: edge.edge?.days ?? 0,
    tideWeek: 0,
    tideUsual: 0,
    deepTotal: 0,
    deepReading: false,
    passed: 0,
    closed: 0,
    loading: jobs.isPending || tracker.isPending,
  });

  const [fates, setFates] = useState<Record<string, Fate>>({});
  const [caught, setCaught] = useState<Job | null>(null);
  const [castTarget, setCastTarget] = useState<{ x: number; y: number } | null>(null);
  const castTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const floatButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  useEffect(() => () => clearTimeout(castTimer.current), []);

  const [logbook, setLogbook] = useState<{ open: boolean; at: string | null }>({ open: false, at: null });
  const sealedRef = useRef(false);
  const [chart, setChart] = useState(false);

  // A job shared to the app (share sheet or iPhone Shortcut, docs/runbooks/add-a-job.md) opens AddJobSheet.
  const shared = useShared();
  const [adding, setAdding] = useState(shared !== null);

  // Sync the painted frame's poster crop and overlay anchor coordinates with viewport size.
  useLayoutEffect(() => {
    const el = host.current;
    const img = poster.current;
    if (!el || !img) return;
    const place = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setSize((cur) => (cur.w === w && cur.h === h ? cur : { w, h }));
      const b = posterBox(w, h);
      img.style.setProperty('left', `${b.x}px`);
      img.style.setProperty('top', `${b.y}px`);
      img.style.setProperty('width', `${b.w}px`);
      img.style.setProperty('height', `${b.h}px`);
    };
    place();
    return watchSize(el, place);
  }, []);

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    meta?.setAttribute('content', THEME);
    return () => meta?.setAttribute('content', '#ffffff');
  }, []);

  useEffect(() => {
    sceneRef.current?.setLamp(lamp.glow);
  }, [lamp]);

  const initialLampRef = useRef(lamp.glow);
  initialLampRef.current = lamp.glow;

  useEffect(() => {
    const el = host.current;
    if (!el || !canDraw()) return;
    let live: BoatScene | null = null;
    let unwatch: (() => void) | null = null;
    let gone = false;
    let retried = false;

    const begin = async () => {
      try {
        const { startBoatScene } = await import('./stage/boatScene');
        if (gone) return;
        const scene = await startBoatScene(el, {
          still,
          forceWebGL,
          lamp: initialLampRef.current,
          onShown: () => setShown('live'),
          onFps: setFps,
          onLost: () => {
            setShown('poster');
            setLosses((n) => n + 1);
            live?.dispose();
            live = null;
            sceneRef.current = null;
            // One fresh start after a lost GPU; a second loss leaves the poster.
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
        scene.setLamp(initialLampRef.current);
        setBackend(scene.backend);
        unwatch?.();
        unwatch = watchSize(el, () => live?.resize(el.clientWidth, el.clientHeight));
      } catch (e) {
        // Neither WebGPU nor WebGL 2 would start: the poster is the scene.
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
  }, [forceWebGL, still]);

  const onFloat = useCallback(
    (job: Job) => {
      setFates((f) => ({ ...f, [job.id]: 'deck' }));
      const btn = floatButtons.current[job.id];
      const stageEl = host.current;
      if (btn && stageEl) {
        const br = btn.getBoundingClientRect();
        const sr = stageEl.getBoundingClientRect();
        setCastTarget({ x: br.left - sr.left + br.width / 2, y: br.top - sr.top + 10 });
      }
      clearTimeout(castTimer.current);
      castTimer.current = setTimeout(
        () => {
          setCastTarget(null);
          setCaught(job);
        },
        still ? 0 : CAST_MS,
      );
    },
    [still],
  );

  const releaseCatch = useCallback(() => {
    if (caught) {
      const id = caught.id;
      setFates((f) => {
        if (f[id] !== 'deck') return f;
        const { [id]: _gone, ...rest } = f;
        return rest;
      });
    }
    setCaught(null);
  }, [caught]);

  const onDecided = useCallback((job: Job, fate: 'hold' | 'back') => {
    setFates((f) => ({ ...f, [job.id]: fate }));
    setCaught(null);
  }, []);

  const fit = useMemo(() => computeViewport(size.w, size.h), [size]);
  const cabinPos = useMemo(() => frameToScreen(SPOTS.cabin.x, SPOTS.cabin.y, size.w, size.h), [size]);
  const rodPos = useMemo(() => frameToScreen(SPOTS.rodTip.x, SPOTS.rodTip.y, size.w, size.h), [size]);
  const uptime = useUptime(stats);

  return (
    <main
      className="wl"
      data-shown={shown}
      data-backend={backend}
      data-motion={still ? 'still' : 'moving'}
      data-xfade={xfadePhase}
      data-lamp={shell.accent}
      style={{ '--w-lamp': lamp.lamp } as CSSProperties}
    >
      {/* Hidden place list for keyboard and VoiceOver: first on screen, synced with living cues. */}
      <nav aria-label="Places" className="vh">
        <ul>
          <li>
            <button type="button" aria-current="location" onClick={() => xfade(() => {})}>
              Boat, you are here{waiting.surface ? `, ${waiting.surface}` : ''}
            </button>
          </li>
          {cues.map((c) => (
            <li key={c.to}>
              <button type="button" disabled>
                {W3_PLACE_NAMES[c.to] ?? PLACE_NAMES[c.to]}
                {waiting[c.to] ? `, ${waiting[c.to]}` : ''}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="wl-xfade">
        <div className="wl-stage" ref={host} aria-hidden="true">
          <img className="wl-poster" ref={poster} src={posterUrl} alt="" decoding="async" />
        </div>

        {castTarget && (
          <svg className="wl-cast-svg" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
            <path
              d={`M${rodPos.x} ${rodPos.y} Q${(rodPos.x + castTarget.x) / 2} ${Math.min(rodPos.y, castTarget.y) - 64} ${castTarget.x} ${castTarget.y}`}
              className="s-ink w-cast"
              strokeWidth={1.4}
              fill="none"
              pathLength={1}
            />
            <circle cx={castTarget.x} cy={castTarget.y} r={3.5} className="f-accent w-lure" />
          </svg>
        )}

        <button
          type="button"
          className="wl-cabin"
          style={{ left: `${cabinPos.x}px`, top: `${cabinPos.y}px` }}
          aria-label={hold > 0 ? `Open your logbook, ${hold} kept` : 'Open your logbook'}
          onClick={() => setLogbook({ open: true, at: null })}
        >
          {hold > 0 && <span className="wl-cabin-warm" aria-hidden="true" />}
        </button>

        <div className="wl-hud" style={{ left: fit.colOx, width: fit.colW }}>
          <header className="w-head" aria-live="polite">
            <p className="w-place">Boat</p>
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

          <Cues cues={cues} />

          {line.floats.length > 0 && (
            <div className="wl-water">
              <div className="wl-floats">
                {line.floats.map((j, i) => {
                  const side = i % 2 === 0 ? 'L' : 'R';
                  const fate = fates[j.id];
                  return (
                    <div
                      key={j.id}
                      className="w-float"
                      data-side={side}
                      data-fate={fate}
                      style={{ '--order': i } as CSSProperties}
                    >
                      <button
                        ref={(el) => {
                          floatButtons.current[j.id] = el;
                        }}
                        type="button"
                        className="w-float-card"
                        disabled={fate !== undefined}
                        onClick={() => onFloat(j)}
                      >
                        <span className="w-eye" aria-hidden="true" />
                        <TagText job={j} />
                      </button>
                      {(j.matchScore ?? 0) >= HIGH_FIT && (
                        <span className="w-fish" aria-hidden="true">
                          <svg viewBox="-2 -9 48 18" width="22" height="9" aria-hidden="true">
                            <path d={FISH} />
                          </svg>
                          <svg viewBox="-2 -9 48 18" width="16" height="7" aria-hidden="true">
                            <path d={FISH} />
                          </svg>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {line.below > 0 && <p className="w-below">{line.below} more drifting below your line</p>}
            </div>
          )}
        </div>
      </div>

      {stats && (
        <p className="wl-stats" aria-live="off">
          {backend === 'none' ? 'still picture' : backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} · {fps} fps ·{' '}
          {uptime}
          {losses > 0 ? ` · GPU lost ${losses}×` : ''}
        </p>
      )}

      <Chart
        open={chart}
        onClose={() => setChart(false)}
        here="surface"
        places="four"
        accent={shell.accent}
        onAccent={shell.setAccent}
        onGo={() => setChart(false)}
        onAdd={() => {
          setChart(false);
          setAdding(true);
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

/** Calls `on` whenever `el` changes size; falls back to window resizes where ResizeObserver is missing. */
function watchSize(el: HTMLElement, on: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') {
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }
  const ro = new ResizeObserver(on);
  ro.observe(el);
  return () => ro.disconnect();
}

/** How long this page has run, as m:ss, ticking once a second while `on`. */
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
