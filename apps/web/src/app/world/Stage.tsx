import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AddJobSheet } from '../AddJob';
import posterUrl from './art/boat-night-poster.webp';
import { useShared } from './shared';
import type { Backend, BoatScene } from './stage/boatScene';
import { posterBox } from './stage/frame';
import './stage/stage.css';

/** The browser chrome takes the night sky's colour at the frame's top edge. */
const THEME = '#253851';

type Shown = 'poster' | 'live';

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
 * The Boat (W2): the first place of the new world, drawn live with three.js. The approved night
 * frame shows as a poster at once, lined up with the scene's crop, and stays if the scene cannot
 * start or the GPU drops it. Two switches in the address are for the on-phone test:
 * `?renderer=webgl` skips WebGPU for the WebGL 2 fallback, and `?stats` shows the renderer, the
 * frame rate and how long the page has run (a reload starts that clock again).
 */
export default function Stage() {
  const host = useRef<HTMLDivElement>(null);
  const poster = useRef<HTMLImageElement>(null);
  const [shown, setShown] = useState<Shown>('poster');
  const [backend, setBackend] = useState<Backend | 'none'>('none');
  const [fps, setFps] = useState(0);
  const [losses, setLosses] = useState(0);
  const params = new URLSearchParams(window.location.search);
  const forceWebGL = params.get('renderer') === 'webgl';
  const stats = params.has('stats');
  const [still] = useState(reduceMotion);
  // A job shared to the app (share sheet or iPhone Shortcut, docs/runbooks/add-a-job.md) still opens
  // the add sheet over the Boat until the catch brings your own finds in with the gull.
  const shared = useShared();
  const [adding, setAdding] = useState(shared !== null);

  // The poster covers the screen with the same part of the frame the scene shows.
  useLayoutEffect(() => {
    const el = host.current;
    const img = poster.current;
    if (!el || !img) return;
    const place = () => {
      const b = posterBox(el.clientWidth, el.clientHeight);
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
          onShown: () => setShown('live'),
          onFps: setFps,
          onLost: () => {
            setShown('poster');
            setLosses((n) => n + 1);
            live?.dispose();
            live = null;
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
      live?.dispose();
    };
  }, [forceWebGL, still]);

  const uptime = useUptime(stats);

  return (
    <main className="wl" data-shown={shown} data-backend={backend} data-motion={still ? 'still' : 'moving'}>
      <nav aria-label="Places" className="vh">
        <button type="button" aria-current="location">
          The Boat, you are here
        </button>
      </nav>
      <h1 className="vh">The Boat</h1>
      <p className="vh">
        Night at sea. Your boat rocks on calm water, its lantern lit and a line in the water.
      </p>
      <div className="wl-stage" ref={host} aria-hidden="true">
        <img className="wl-poster" ref={poster} src={posterUrl} alt="" decoding="async" />
      </div>
      {stats && (
        <p className="wl-stats" aria-live="off">
          {backend === 'none' ? 'still picture' : backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'} · {fps} fps ·{' '}
          {uptime}
          {losses > 0 ? ` · GPU lost ${losses}×` : ''}
        </p>
      )}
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
