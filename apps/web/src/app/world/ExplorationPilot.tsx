import { useEffect, useRef, useState } from 'react';
import {
  ARRIVAL_RADIUS,
  advance,
  BOUNDS,
  canChart,
  canObserve,
  chart,
  DISCOVERY,
  FIELD_DT,
  fogAt,
  HOME,
  initialKnowledge,
  LAND,
  MARSH,
  MILL,
  makeCollision,
  near,
  observe,
  ROUTE,
  startBoat,
  toMap,
} from './explorationPhysics';
import type { JoystickInput } from './stage/engine/boatController';
import './explorationPilot.css';

type Point = { x: number; z: number };
const idle: JoystickInput = { active: false, dx: 0, dy: 0 };
const poly = (points: readonly (readonly [number, number])[]) => points.map((p) => p.join(',')).join(' ');
const places = [
  { name: 'Wheelhouse', point: HOME, i: 0 },
  { name: 'Millhaven', point: MILL, i: 1 },
  { name: 'Bell Marsh', point: MARSH, i: 4 },
];
function BoatIcon({ p, yaw }: { p: Point; yaw: number }) {
  const [x, y] = toMap(p);
  return (
    <g transform={`translate(${x} ${y}) rotate(${(-yaw * 180) / Math.PI})`}>
      <path d="M-1.3-.6 L.8-.6 1.5 0 .8.6 -1.3.6Z" fill="#9b573b" stroke="#231e20" strokeWidth=".14" />
      <rect x="-.55" y="-.42" width=".65" height=".84" rx=".08" fill="#d2bd83" />
      <path d="M-.65-.62 V.62" stroke="#273837" strokeWidth=".12" />
      <rect x=".2" y="-.27" width=".3" height=".54" fill="#ecd89c" />
    </g>
  );
}
function Harbour({ point, home = false }: { point: Point; home?: boolean }) {
  const [x, y] = toMap(point);
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M-4-3 L-1-3 -1-1.7 -4-1.7Z" fill="#7b5a45" />
      <path d="M-4-3 L-2.5-4.7 -1-3Z" fill="#532e28" />
      <path d="M-3.2-2.5h.6v.7h-.6Z" fill="#f6d88d" />
      <path d="M-4-1.6H-1L-.6-.6H-3.8Z" fill="#a4875d" />
      {!home && (
        <g transform="translate(-2 1.2)">
          <rect width="2" height="1.5" fill="#886345" />
          <path d="M-.3 0 1-1.3 2.3 0Z" fill="#59433c" />
          <rect x=".6" y=".4" width=".5" height=".55" fill="#e4ba62" />
        </g>
      )}
      <circle cx="-1" cy="-1.2" r=".6" fill="#eabd67" opacity=".18" />
    </g>
  );
}

export default function ExplorationPilot({ onJobs, paused }: { onJobs: () => void; paused: boolean }) {
  const sim = useRef(startBoat()),
    input = useRef(idle),
    queue = useRef<Point[]>([]),
    simTime = useRef(0);
  const [field] = useState(makeCollision);
  const [boat, setBoat] = useState(sim.current),
    [knowledge, setKnowledge] = useState(initialKnowledge);
  const [chartOpen, setChartOpen] = useState(false),
    [destination, setDestination] = useState<string | null>(null);
  const sea = useRef<HTMLDivElement>(null),
    [aspect, setAspect] = useState(0.7);
  const track = useRef<Point[]>([HOME]),
    [inkedTrack, setInkedTrack] = useState<Point[]>([]);
  const joystick = useRef<HTMLDivElement>(null),
    controlling = useRef<number | null>(null);
  const keyRef = useRef(new Set<string>());
  const deskChart = useRef<HTMLDivElement>(null);
  const rubbingPointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const [rubbingOffset, setRubbingOffset] = useState({ x: 0, y: 0 });
  const ink = () => {
    if (!canChart(sim.current, knowledge)) return;
    setInkedTrack([...track.current, { x: sim.current.x, z: sim.current.z }]);
    setKnowledge((k) => chart(sim.current, k));
  };
  const releaseRubbing = (e: React.PointerEvent<HTMLButtonElement>) => {
    const held = rubbingPointer.current,
      paper = deskChart.current?.getBoundingClientRect();
    if (
      held?.id === e.pointerId &&
      paper &&
      Math.hypot(e.clientX - held.x, e.clientY - held.y) > 18 &&
      e.clientX >= paper.left &&
      e.clientX <= paper.right &&
      e.clientY >= paper.top &&
      e.clientY <= paper.bottom
    )
      ink();
    rubbingPointer.current = null;
    setRubbingOffset({ x: 0, y: 0 });
  };
  const stop = () => {
    queue.current = [];
    input.current = idle;
    setDestination(null);
  };
  useEffect(() => {
    const el = sea.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAspect(el.clientWidth / Math.max(1, el.clientHeight)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    let r = 0,
      last = performance.now(),
      acc = 0,
      paint = 0;
    const tick = (now: number) => {
      acc += Math.min(0.1, (now - last) / 1000);
      last = now;
      if (paused || document.hidden) {
        acc = 0;
        input.current = idle;
        keyRef.current.clear();
      }
      while (acc >= FIELD_DT) {
        const target = queue.current[0] ?? null;
        sim.current = advance(sim.current, input.current, target, simTime.current, field);
        if (!near(sim.current, track.current[track.current.length - 1], 8))
          track.current.push({ x: sim.current.x, z: sim.current.z });
        if (target && near(sim.current, target, ARRIVAL_RADIUS) && sim.current.speed < 0.3) {
          queue.current.shift();
          if (queue.current.length === 0) setDestination(null);
        }
        simTime.current += FIELD_DT;
        acc -= FIELD_DT;
      }
      if (now - paint > 30) {
        paint = now;
        setBoat(sim.current);
      }
      r = requestAnimationFrame(tick);
    };
    r = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(r);
  }, [paused, field]);
  useEffect(() => {
    const update = () => {
      const k = keyRef.current;
      const dx = Number(k.has('ArrowRight') || k.has('d')) - Number(k.has('ArrowLeft') || k.has('a'));
      const dy = Number(k.has('ArrowDown') || k.has('s')) - Number(k.has('ArrowUp') || k.has('w'));
      input.current = { active: !!(dx || dy), dx, dy };
    };
    const down = (e: KeyboardEvent) => {
      if (
        paused ||
        !['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'w', 'a', 's', 'd'].includes(e.key) ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      e.preventDefault();
      queue.current = [];
      setDestination(null);
      keyRef.current.add(e.key);
      update();
    };
    const up = (e: KeyboardEvent) => {
      keyRef.current.delete(e.key);
      update();
    };
    const blur = () => {
      keyRef.current.clear();
      input.current = idle;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [paused]);
  function helm(e: React.PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect(),
      dx = (e.clientX - box.left - box.width / 2) / (box.width / 2),
      dy = (e.clientY - box.top - box.height / 2) / (box.height / 2);
    const scale = Math.max(1, Math.hypot(dx, dy));
    input.current = { active: true, dx: dx / scale, dy: dy / scale };
    queue.current = [];
    setDestination(null);
  }
  function sail(i: number, name: string, post = false) {
    // Chart-assisted sailing follows the known water route, still simulated at
    // ordinary speed. From off-route, select nearest node then travel it;
    // collision can stop a poor approach, never fake arrival.
    const nearest = ROUTE.reduce(
      (best, p, n) =>
        Math.hypot(p.x - boat.x, p.z - boat.z) < Math.hypot(ROUTE[best].x - boat.x, ROUTE[best].z - boat.z)
          ? n
          : best,
      0,
    );
    const points = i >= nearest ? ROUTE.slice(nearest, i + 1) : ROUTE.slice(i, nearest + 1).reverse();
    queue.current = post ? [...points, DISCOVERY] : [...points];
    input.current = idle;
    setDestination(name);
    setChartOpen(false);
  }
  const [x, y] = toMap(boat),
    fog = fogAt(boat),
    atHome = near(boat, HOME) && boat.speed < 0.3;
  const viewW = Math.max(30, 34 * aspect),
    viewH = Math.max(34, 30 / aspect);
  return (
    <section
      className="xp-voyage"
      aria-label="Broken Coast exploration prototype"
      data-position-x={boat.x.toFixed(2)}
      data-position-z={boat.z.toFixed(2)}
      data-speed={boat.speed.toFixed(2)}
      data-observed={knowledge.observed}
      data-charted={knowledge.charted}
    >
      <header>
        <span>
          THE BROKEN COAST <small>· route study</small>
        </span>
        <button type="button" onClick={onJobs}>
          Jobs
        </button>
      </header>
      <div className="xp-sea" ref={sea}>
        <svg
          viewBox={`${x - viewW / 2} ${y - viewH / 2} ${viewW} ${viewH}`}
          preserveAspectRatio="xMidYMid slice"
          role="img"
          aria-label="Sailing view"
        >
          <defs>
            <pattern id="xpwater" width="4.9" height="3.6" patternUnits="userSpaceOnUse">
              <path d="M.2 1.3h1.5m1.2 1.4h1.1" stroke="#5e8887" strokeWidth=".08" opacity=".5" />
            </pattern>
            <radialGradient id="xpfog">
              <stop offset="0" stopColor="#a9b0a3" stopOpacity="0" />
              <stop offset="1" stopColor="#a9b0a3" stopOpacity="1" />
            </radialGradient>
          </defs>
          <rect x="-20" y="-20" width="140" height="170" fill="#254a52" />
          <rect x="-20" y="-20" width="140" height="170" fill="url(#xpwater)" />
          <rect x="-100" y="-20" width="100" height="170" fill="#42544b" />
          {LAND.map((p, i) => (
            <polygon key={i} points={poly(p)} fill="#42544b" stroke="#af9672" strokeWidth=".22" />
          ))}
          <Harbour point={HOME} home />
          <Harbour point={MILL} />
          <g transform={`translate(${toMap(MARSH).join(' ')})`}>
            <path d="M-2 .7h4v.2h-4Z" fill="#a17c56" />
            <path d="M-1.6 .4v-1.5m1.3 1.5v-1.5m1.3 1.5v-1.5" stroke="#716650" strokeWidth=".3" />
            <circle cx="1" cy="-.9" r=".18" fill="#d3af71" />
          </g>
          <g transform={`translate(${toMap(DISCOVERY).join(' ')})`}>
            <path d="M-.5 .5V-.4L0-.8 .5-.4V.5Z" fill="#76664b" />
            <path d="M-.3-.17H.3" stroke="#d3a65b" strokeWidth=".17" />
          </g>
          <BoatIcon p={boat} yaw={boat.yaw} />
          <rect x={x - 50} y={y - 50} width="100" height="100" fill="url(#xpfog)" opacity={fog} />
        </svg>
        <button type="button" className="xp-chart-button" onClick={() => setChartOpen((v) => !v)}>
          Chart
        </button>
        {chartOpen && (
          <aside className="xp-chart" role="dialog" aria-label="Chart">
            <div>
              <h2>Chart</h2>
              <button type="button" onClick={() => setChartOpen(false)}>
                Close
              </button>
            </div>
            <svg viewBox="0 0 100 130" role="img" aria-label="Broken Coast chart">
              <rect width="100" height="130" fill="#e5d3a6" />
              {LAND.map((p, i) => (
                <polygon key={i} points={poly(p)} fill="#8e9a79" stroke="#5c6c66" strokeWidth=".4" />
              ))}
              <polygon points={poly(BOUNDS)} fill="none" stroke="#876b48" strokeWidth=".4" />
              {knowledge.charted && (
                <polyline
                  data-learned-route
                  points={poly(inkedTrack.map(toMap))}
                  fill="none"
                  stroke="#a14d36"
                  strokeWidth=".6"
                  strokeDasharray="1.5 1"
                />
              )}
              {places.map((p) => {
                const [px, py] = toMap(p.point);
                return (
                  <g key={p.name}>
                    <circle cx={px} cy={py} r="1.5" fill="#a36c33" />
                    <text x={px + 2} y={py - 1} fontSize="3.4" fill="#263e3d">
                      {p.name}
                    </text>
                  </g>
                );
              })}
              <BoatIcon p={boat} yaw={boat.yaw} />
            </svg>
            <nav aria-label="Chart destinations">
              {places.map((p) => (
                <button type="button" key={p.name} onClick={() => sail(p.i, p.name)}>
                  {p.name}
                </button>
              ))}
              {knowledge.charted && (
                <button type="button" onClick={() => sail(4, 'Brass tide post', true)}>
                  Tide post
                </button>
              )}
            </nav>
          </aside>
        )}
        {!chartOpen && canObserve(boat, knowledge) && (
          <button
            type="button"
            className="xp-interact"
            onClick={() => setKnowledge((k) => observe(sim.current, k))}
          >
            Inspect brass tide post
          </button>
        )}
        {!chartOpen && canChart(boat, knowledge) && (
          <div className="xp-desk" role="group" aria-label="Chart desk">
            <button
              type="button"
              className="xp-rubbing"
              aria-label="Brass post rubbing"
              style={{ transform: `translate(${rubbingOffset.x}px,${rubbingOffset.y}px)` }}
              onPointerDown={(e) => {
                rubbingPointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const held = rubbingPointer.current;
                if (held?.id === e.pointerId)
                  setRubbingOffset({ x: e.clientX - held.x, y: e.clientY - held.y });
              }}
              onPointerUp={releaseRubbing}
              onPointerCancel={() => {
                rubbingPointer.current = null;
                setRubbingOffset({ x: 0, y: 0 });
              }}
              onClick={(e) => {
                if (e.detail === 0) ink();
              }}
            >
              ⌁<br />
              Rubbing
            </button>
            <div className="xp-blank-paper" ref={deskChart} role="img" aria-label="Blank chart paper">
              <svg viewBox="0 0 100 70" aria-hidden="true">
                <path d="M0 0h40l-15 20 10 15-20 10 20 25H0Z" fill="#a3a98c" />
                <path
                  d="M40 7l5 12m-10 4l8 4m-10 13l8-6"
                  stroke="#806d4e"
                  strokeDasharray="2 2"
                  fill="none"
                />
              </svg>
              <span>Chart</span>
            </div>
            <button type="button" className="xp-ink-access" onClick={ink}>
              Ink the tide passage
            </button>
          </div>
        )}
        {!chartOpen && atHome && knowledge.charted && (
          <div className="xp-keepsake">
            <span aria-hidden="true">⌁</span> Soundings · Bell Marsh
          </div>
        )}
        {!chartOpen && destination && (
          <button type="button" className="xp-stop" onClick={stop}>
            Take the helm
          </button>
        )}
      </div>
      <footer>
        <div
          ref={joystick}
          role="group"
          aria-label="Helm joystick"
          className="xp-helm"
          onPointerDown={(e) => {
            controlling.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            helm(e);
          }}
          onPointerMove={(e) => {
            if (controlling.current === e.pointerId) helm(e);
          }}
          onPointerUp={() => {
            controlling.current = null;
            input.current = idle;
          }}
          onPointerCancel={() => {
            controlling.current = null;
            input.current = idle;
          }}
        >
          <span>↑</span>
          <span>← ◇ →</span>
          <span>↓</span>
        </div>
        <div className="xp-objects">
          {knowledge.observed && !knowledge.charted ? (
            <span>Brass post rubbing</span>
          ) : knowledge.charted ? (
            <span>Chart · tide passage</span>
          ) : (
            <span>Blank chart</span>
          )}
        </div>
      </footer>
    </section>
  );
}
