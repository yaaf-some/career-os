import { useEffect, useRef, useState } from 'react';
import { fishingEventTime } from './stage/engine/fishingClock';
import { type LineFeel, type LineOwner, LineTending } from './stage/engine/lineTending';
import './lineTendingPilot.css';

type Props = {
  onFeel: (feel: LineFeel | null) => void;
  onLanded: () => void;
  onUntimed: (e: { timeStamp: number }) => void;
  onCancel: () => void;
  onJobs: () => void;
  reel?: {
    hit: (x: number, y: number) => boolean;
    spot: () => { x: number; y: number; visible: boolean } | null;
    ready: () => boolean;
    status: () => 'loading' | 'ready' | 'unavailable';
  };
};
export default function LineTendingPilot({ onFeel, onLanded, onUntimed, onCancel, onJobs, reel }: Props) {
  const clock = useRef(new LineTending(performance.now()));
  const readyStarted = useRef(!reel);
  const gripRef = useRef<HTMLButtonElement>(null);
  const resumeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [feel, setFeel] = useState(() => clock.current.read(performance.now()));
  const [assetStatus, setAssetStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [gripSpot, setGripSpot] = useState<{ x: number; y: number; visible: boolean } | null>(null);
  const [paused, setPaused] = useState(false),
    [draw, setDraw] = useState(0);
  const hold = useRef<{ owner: LineOwner; pointerId?: number; y?: number; key?: string } | null>(null),
    landed = useRef(false);
  const api = useRef({ onFeel, onLanded, reel });
  api.current = { onFeel, onLanded, reel };
  const paint = (next: LineFeel) => {
    setFeel(next);
    setDraw(next.effort);
    setPaused(clock.current.paused);
    api.current.onFeel(next);
    if (clock.current.paused) hold.current = null;
  };
  const begin = (owner: LineOwner, effort: number, event: { timeStamp: number }) => {
    const now = performance.now(),
      at = fishingEventTime(event.timeStamp, now);
    if (!readyStarted.current) return false;
    const accepted = clock.current.begin(owner, effort, at, now);
    paint(clock.current.read(now));
    return accepted;
  };
  const update = (owner: LineOwner, effort: number, event: { timeStamp: number }) => {
    const now = performance.now(),
      at = fishingEventTime(event.timeStamp, now);
    paint(clock.current.update(owner, effort, at, now));
  };
  const release = (owner: LineOwner, event: { timeStamp: number }) => {
    if (hold.current?.owner !== owner) return;
    hold.current = null;
    const now = performance.now(),
      at = fishingEventTime(event.timeStamp, now);
    paint(clock.current.release(owner, at, now));
  };
  useEffect(() => {
    let raf = 0,
      lastPaint = 0;
    const tick = (now: number) => {
      if (!readyStarted.current && api.current.reel) {
        if (api.current.reel.ready()) {
          const wasPaused = clock.current.paused;
          clock.current = new LineTending(now);
          if (wasPaused) clock.current.pause(now);
          readyStarted.current = true;
        } else {
          // Approach does not consume the first teaching/calm interval.
          if (now - lastPaint >= 28) {
            lastPaint = now;
            setGripSpot(api.current.reel.spot());
            setAssetStatus(api.current.reel.status());
          }
          raf = requestAnimationFrame(tick);
          return;
        }
      }
      const snap = clock.current.read(now);
      api.current.onFeel(snap);
      if (now - lastPaint >= 28) {
        lastPaint = now;
        setFeel(snap);
        setPaused(clock.current.paused);
        if (api.current.reel) {
          setGripSpot(api.current.reel.spot());
          setAssetStatus(api.current.reel.status());
        }
        if (clock.current.paused) {
          hold.current = null;
          setDraw(0);
        }
      }
      if (clock.current.canCommit(now) && !landed.current) {
        landed.current = true;
        api.current.onLanded();
      }
      raf = requestAnimationFrame(tick);
    };
    const freeze = () => {
      const now = performance.now();
      clock.current.pause(now);
      hold.current = null;
      setDraw(0);
      setPaused(true);
      setFeel(clock.current.read(now));
    };
    const visibility = () => {
      if (document.hidden) freeze();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', freeze);
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    gripRef.current?.focus({ preventScroll: true });
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', freeze);
      if (dialog?.open) dialog.close?.();
      api.current.onFeel(null);
    };
  }, []);
  useEffect(() => {
    if (!dialogRef.current?.open) return;
    (paused ? resumeRef.current : gripRef.current)?.focus({ preventScroll: true });
  }, [paused]);
  const resume = (e: { timeStamp: number }) => {
    const now = performance.now();
    if (clock.current.resume(fishingEventTime(e.timeStamp, now), now)) {
      setPaused(false);
      setDraw(0);
    }
  };
  const assist = (e: { timeStamp: number }) => {
    const now = performance.now();
    const at = fishingEventTime(e.timeStamp, now);
    // Before the physical approach is ready there is no live effort to
    // integrate. A direct accessible catch must never wait for the model.
    if (!readyStarted.current) {
      if (clock.current.accepts(at, now)) onUntimed(e);
      return;
    }
    clock.current.read(now);
    if (!clock.current.accepts(at, now)) return;
    if (clock.current.paused && !clock.current.resume(at, now)) return;
    onUntimed(e);
  };
  if (reel)
    return (
      <dialog
        ref={dialogRef}
        className="wl-reel-veil"
        aria-modal="true"
        aria-label="Tend the fishing line"
        data-phase={feel.phase}
        data-progress={feel.progress.toFixed(3)}
        data-pull={feel.pull.toFixed(3)}
        data-tension={feel.tension.toFixed(3)}
        data-effort={feel.effort.toFixed(3)}
        data-reel-ready={reel.ready()}
        data-reel-status={assetStatus}
        onCancel={(e) => {
          e.preventDefault();
          onCancel();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const buttons = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'),
          ).filter((b) => getComputedStyle(b).visibility !== 'hidden');
          e.preventDefault();
          if (!buttons.length) return;
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          buttons[
            index < 0
              ? e.shiftKey
                ? buttons.length - 1
                : 0
              : (index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length
          ]?.focus({ preventScroll: true });
        }}
        onPointerDown={(e) => {
          if (
            paused ||
            landed.current ||
            hold.current ||
            (e.target instanceof HTMLElement && e.target.closest('button')) ||
            !reel.hit(e.clientX, e.clientY)
          )
            return;
          const owner: LineOwner = `pointer:${e.pointerId}`;
          if (!begin(owner, 0.15, e)) return;
          hold.current = { owner, pointerId: e.pointerId, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const active = hold.current;
          if (active?.pointerId === e.pointerId && active.y !== undefined)
            update(active.owner, Math.max(0, Math.min(1, (e.clientY - active.y) / 64)), e);
        }}
        onPointerUp={(e) => release(`pointer:${e.pointerId}`, e)}
        onPointerCancel={(e) => release(`pointer:${e.pointerId}`, e)}
        onLostPointerCapture={(e) => release(`pointer:${e.pointerId}`, e)}
      >
        <button type="button" className="wl-reel-jobs" onClick={onJobs}>
          Jobs
        </button>
        <button type="button" className="wl-reel-back" onClick={onCancel} aria-label="Hang back">
          ←
        </button>
        {assetStatus === 'unavailable' && (
          <span className="wl-reel-fallback" role="status">
            Reel unavailable. Use Reel in.
          </span>
        )}
        <button type="button" className="wl-reel-assist" onClick={assist} aria-label="Reel in without timing">
          Reel in
        </button>
        {paused ? (
          <button key="resume" ref={resumeRef} type="button" className="wl-reel-resume" onClick={resume}>
            Resume
          </button>
        ) : (
          <button
            key="draw"
            ref={gripRef}
            className="wl-reel-grip"
            type="button"
            aria-label="Draw the line down and release"
            data-grip-visible={gripSpot?.visible ?? false}
            style={{
              left: gripSpot?.x ?? 0,
              top: gripSpot?.y ?? 0,
              visibility: gripSpot?.visible && readyStarted.current ? 'visible' : 'hidden',
            }}
            onBlur={(e) => {
              const active = hold.current;
              if (active?.key !== undefined) release(active.owner, e);
            }}
            onKeyDown={(e) => {
              if (e.key !== ' ' && e.key !== 'Enter') return;
              e.preventDefault();
              if (e.repeat || hold.current) return;
              const owner: LineOwner = `key:${e.key}`;
              if (begin(owner, 0.68, e)) hold.current = { owner, key: e.key };
            }}
            onKeyUp={(e) => {
              if (e.key !== ' ' && e.key !== 'Enter') return;
              e.preventDefault();
              release(`key:${e.key}`, e);
            }}
          >
            <span className="vh">Reel crank</span>
          </button>
        )}
        <span className="vh" role="status">
          {paused
            ? 'Line at rest'
            : feel.phase === 'slipped'
              ? 'Give line'
              : feel.phase === 'landed'
                ? 'Landed'
                : feel.tension > 0.79
                  ? 'Ease the line'
                  : 'Tend the line'}
        </span>
      </dialog>
    );
  return (
    <dialog
      ref={dialogRef}
      className="wl-tending-veil"
      aria-modal="true"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const buttons = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'),
        );
        e.preventDefault();
        if (!buttons.length) return;
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          index < 0
            ? e.shiftKey
              ? buttons.length - 1
              : 0
            : (index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next]?.focus({ preventScroll: true });
      }}
      aria-label="Tend the fishing line"
      data-phase={feel.phase}
      data-progress={feel.progress.toFixed(3)}
      data-pull={feel.pull.toFixed(3)}
      data-tension={feel.tension.toFixed(3)}
      data-effort={feel.effort.toFixed(3)}
    >
      <div className="wl-tending-board">
        <div className="wl-tending-head">
          <span>
            {paused
              ? 'Line at rest'
              : feel.phase === 'slipped'
                ? 'Give line'
                : feel.phase === 'landed'
                  ? 'Landed'
                  : feel.tension > 0.79
                    ? 'Ease the line'
                    : 'Tend the line'}
          </span>
          <button type="button" onClick={onJobs}>
            Jobs
          </button>
        </div>
        <svg className="wl-tending-spool" viewBox="0 0 260 90" aria-hidden="true">
          <defs>
            <linearGradient id="wlSpoolBrass" x1="0" x2="1">
              <stop stopColor="#705031" />
              <stop offset=".48" stopColor="#c6a66d" />
              <stop offset="1" stopColor="#765837" />
            </linearGradient>
          </defs>
          <path d="M22 45H238" stroke="#2f2923" strokeWidth="17" strokeLinecap="round" />
          <rect x="83" y="22" width="94" height="46" rx="4" fill="#947449" stroke="#3d352a" strokeWidth="2" />
          {Array.from({ length: 16 }, (_, i) => (
            <path
              key={i}
              d={`M${86 + i * 5.6} 24v42`}
              stroke={i / 16 < feel.progress ? '#efe0b5' : '#584a36'}
              strokeWidth={i / 16 < feel.progress ? 3 : 1}
              opacity={i / 16 < feel.progress ? 1 : 0.55}
            />
          ))}
          <ellipse
            cx="83"
            cy="45"
            rx="11"
            ry="30"
            fill="url(#wlSpoolBrass)"
            stroke="#45372b"
            strokeWidth="2"
          />
          <ellipse
            cx="177"
            cy="45"
            rx="11"
            ry="30"
            fill="url(#wlSpoolBrass)"
            stroke="#45372b"
            strokeWidth="2"
          />
          <path
            d={`M130 20 Q${130 + 15 * feel.pull} ${8 + 21 * (1 - feel.tension)} 214 6`}
            fill="none"
            stroke={feel.tension > 0.84 ? '#dc9066' : '#ebd6a2'}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
        {paused ? (
          <button key="resume" ref={resumeRef} type="button" className="wl-tending-draw" onClick={resume}>
            Resume
          </button>
        ) : (
          <button
            type="button"
            className="wl-tending-draw"
            key="draw"
            ref={gripRef}
            aria-label="Draw the line down and release"
            style={{ transform: `translateY(${draw * 32}px)` }}
            onPointerDown={(e) => {
              if (landed.current || hold.current) return;
              const owner: LineOwner = `pointer:${e.pointerId}`;
              if (!begin(owner, 0.15, e)) return;
              hold.current = { owner, pointerId: e.pointerId, y: e.clientY };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const active = hold.current;
              if (active?.pointerId === e.pointerId && active.y !== undefined)
                update(active.owner, Math.min(1, Math.max(0, (e.clientY - active.y) / 90)), e);
            }}
            onPointerUp={(e) => release(`pointer:${e.pointerId}`, e)}
            onPointerCancel={(e) => release(`pointer:${e.pointerId}`, e)}
            onLostPointerCapture={(e) => release(`pointer:${e.pointerId}`, e)}
            onBlur={(e) => {
              const active = hold.current;
              // Pointer capture owns the drag even if Safari moves focus;
              // keyboard ownership must end when the grip loses focus.
              if (active?.key !== undefined) release(active.owner, e);
            }}
            onKeyDown={(e) => {
              if (e.key !== ' ' && e.key !== 'Enter') return;
              e.preventDefault();
              if (e.repeat || hold.current) return;
              const owner: LineOwner = `key:${e.key}`;
              if (begin(owner, 0.68, e)) hold.current = { owner, key: e.key };
            }}
            onKeyUp={(e) => {
              if (e.key !== ' ' && e.key !== 'Enter') return;
              e.preventDefault();
              release(`key:${e.key}`, e);
            }}
          >
            <span aria-hidden="true">⌄</span> Draw · release
          </button>
        )}
        <div className="wl-tending-actions">
          <button type="button" onClick={assist}>
            Reel in without timing
          </button>
          <button type="button" onClick={onCancel}>
            Hang back
          </button>
        </div>
      </div>
    </dialog>
  );
}
