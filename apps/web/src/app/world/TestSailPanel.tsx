import { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeCameraPose,
  DEFAULT_ORBIT,
  DEFAULT_WORLD_TUNING,
  deconflictPills,
  projectWorldPoint,
  type ScreenPill,
} from './stage/bay';
import type { BoatScene, TestSailScreenSpot } from './stage/boatScene';
import {
  compassArrow,
  compassBearing,
  createTestSailState,
  formatSailDuration,
  formatTestSailReport,
  getTestSailMarker,
  stepTestSail,
  TEST_SAIL_ARRIVAL_RADIUS,
  TEST_SAIL_BERTH_OFFSET,
  TEST_SAIL_MARKERS,
  TEST_SAIL_START,
  type TestSailMarker,
  type TestSailMarkerId,
  type TestSailState,
  testSailDistance,
  testSailPlannedSeconds,
} from './testSail';

export type TestSailController = {
  onBoat: (x: number, z: number) => void;
  onSpots: (spots: Record<string, TestSailScreenSpot>) => void;
};

type Props = {
  getScene: () => BoatScene | null;
  live: boolean;
  width: number;
  height: number;
  controllerRef: React.MutableRefObject<TestSailController | null>;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * The `?testsail` overlay (S9-03): labels all six Broken Coast marker buoys in empty water,
 * shows planned crossing times and a live stopwatch, and lets the skipper sail manually with the
 * joystick or tap any marker to auto-sail straight to it.
 */
export default function TestSailPanel({ getScene, live, width, height, controllerRef }: Props) {
  const [open, setOpen] = useState(false);
  const [sail, setSail] = useState<TestSailState>(createTestSailState);
  const [liveSec, setLiveSec] = useState(0);
  const [boatPos, setBoatPos] = useState<{ x: number; z: number }>({
    x: TEST_SAIL_START.x,
    z: TEST_SAIL_START.z,
  });
  const [copyMsg, setCopyMsg] = useState('');

  const sailRef = useRef(sail);
  sailRef.current = sail;
  const boatPosRef = useRef(boatPos);
  const startClockRef = useRef<number>(performance.now());
  const tagRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const sizeRef = useRef({ w: width, h: height });
  sizeRef.current = { w: width, h: height };
  const lastUiSyncRef = useRef(0);

  const nowSec = useCallback(() => (performance.now() - startClockRef.current) / 1000, []);

  const updateLabels = useCallback((spots: Record<string, TestSailScreenSpot>) => {
    const { w, h } = sizeRef.current;
    const minX = 68;
    const maxX = Math.max(minX, w - 68);
    const minY = 92;
    const maxY = Math.max(minY, h - 78);
    const cx = w * 0.5;
    const cy = h * 0.5;

    const raw: Array<ScreenPill & { id: TestSailMarkerId; arrow: string; onScreen: boolean }> = [];
    for (const m of TEST_SAIL_MARKERS) {
      const sp = spots[m.id];
      if (!sp) continue;
      if (sp.onScreen) {
        raw.push({
          id: m.id,
          x: clamp(sp.x, minX, maxX),
          y: clamp(sp.y, minY, maxY),
          arrow: '',
          onScreen: true,
        });
      } else {
        // Clamp off-screen/behind-camera buoys cleanly to the viewport rim with a direction arrow.
        const dx = sp.x - cx;
        const dy = sp.y - cy;
        const rx = dx !== 0 ? ((dx > 0 ? maxX : minX) - cx) / dx : Number.POSITIVE_INFINITY;
        const ry = dy !== 0 ? ((dy > 0 ? maxY : minY) - cy) / dy : Number.POSITIVE_INFINITY;
        const t = Math.max(0, Math.min(rx, ry));
        const ex = clamp(cx + dx * t, minX, maxX);
        const ey = clamp(cy + dy * t, minY, maxY);
        raw.push({
          id: m.id,
          x: ex,
          y: ey,
          arrow: compassArrow(dx, dy),
          onScreen: false,
        });
      }
    }

    const placed = deconflictPills(raw, w, h, 118, 46, []);
    for (const item of placed) {
      const el = tagRefs.current[item.id];
      if (!el) continue;
      el.hidden = false;
      el.style.transform = `translate3d(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      el.dataset.offscreen = item.onScreen ? 'false' : 'true';
      const arrowEl = el.querySelector<HTMLElement>('.wl-testsail-arrow');
      if (arrowEl) {
        arrowEl.textContent = item.arrow;
        arrowEl.hidden = item.onScreen;
      }
    }
  }, []);

  useEffect(() => {
    const cam = computeCameraPose(
      boatPosRef.current.x,
      boatPosRef.current.z,
      DEFAULT_ORBIT.yaw,
      DEFAULT_ORBIT.pitch,
      width / Math.max(1, height),
      1,
      true,
    );
    const initial: Record<string, TestSailScreenSpot> = {};
    for (const m of TEST_SAIL_MARKERS) {
      const p = projectWorldPoint(m.x, 3.65, m.z, cam, width, height);
      const ndcX = (p.x / Math.max(1, width)) * 2 - 1;
      const ndcY = 1 - (p.y / Math.max(1, height)) * 2;
      initial[m.id] = {
        x: p.x,
        y: p.y,
        inFront: p.depth > 0.25,
        onScreen: p.depth > 0.25 && Math.abs(ndcX) <= 0.96 && Math.abs(ndcY) <= 0.96,
        ndcX,
        ndcY,
      };
    }
    updateLabels(initial);
  }, [width, height, updateLabels]);

  useEffect(() => {
    controllerRef.current = {
      onBoat(x, z) {
        boatPosRef.current = { x, z };
        const t = nowSec();
        const stepped = stepTestSail(sailRef.current, x, z, t);
        if (stepped.changed) {
          sailRef.current = stepped.state;
          setSail(stepped.state);
          getScene()?.setTestSailTarget(stepped.state.targetId);
          setLiveSec(stepped.state.activeLeg ? Math.max(0, t - stepped.state.activeLeg.startedAt) : 0);
          setBoatPos({ x, z });
          lastUiSyncRef.current = t;
        } else if (t - lastUiSyncRef.current >= 0.15) {
          lastUiSyncRef.current = t;
          setBoatPos({ x, z });
          if (sailRef.current.activeLeg) {
            setLiveSec(Math.max(0, t - sailRef.current.activeLeg.startedAt));
          }
        }
      },
      onSpots: updateLabels,
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, getScene, updateLabels, nowSec]);

  const sailTo = (id: TestSailMarkerId) => {
    const marker = getTestSailMarker(id);
    const next: TestSailState = { ...sailRef.current, targetId: id };
    sailRef.current = next;
    setSail(next);
    const scene = getScene();
    scene?.setTestSailTarget(id);
    scene?.setAutoTarget({ x: marker.x, z: marker.z });
    setOpen(false);
  };

  const stopAuto = () => {
    const next: TestSailState = { ...sailRef.current, targetId: null };
    sailRef.current = next;
    setSail(next);
    const scene = getScene();
    scene?.setTestSailTarget(null);
    scene?.setAutoTarget(null);
  };

  const jumpTo = (id: TestSailMarkerId) => {
    const marker = getTestSailMarker(id);
    const nextX = marker.x + TEST_SAIL_BERTH_OFFSET.x;
    const nextZ = marker.z + TEST_SAIL_BERTH_OFFSET.z;
    const next: TestSailState = {
      ...sailRef.current,
      lastMarkerId: id,
      targetId: null,
      activeLeg: null,
    };
    sailRef.current = next;
    setSail(next);
    setLiveSec(0);
    setBoatPos({ x: nextX, z: nextZ });
    const scene = getScene();
    scene?.setTestSailTarget(null);
    scene?.setBoatPosition(nextX, nextZ, Math.PI / 2);
  };

  const copyReport = async () => {
    const text = formatTestSailReport(sailRef.current.completed, DEFAULT_WORLD_TUNING.boat.topSpeed);
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      setCopyMsg('Copied.');
    } catch {
      setCopyMsg('Could not copy. Read the times below instead.');
    }
  };

  const originMarker = getTestSailMarker(sail.lastMarkerId);
  const targetMarker = sail.targetId ? getTestSailMarker(sail.targetId) : null;
  const atOrigin =
    Math.hypot(boatPos.x - originMarker.x, boatPos.z - originMarker.z) <= TEST_SAIL_ARRIVAL_RADIUS;

  const topSpeed = DEFAULT_WORLD_TUNING.boat.topSpeed;
  const barSummary = sail.activeLeg
    ? targetMarker
      ? `${targetMarker.name} · ${formatSailDuration(liveSec, true)} / ${formatSailDuration(testSailPlannedSeconds(getTestSailMarker(sail.activeLeg.fromId), targetMarker, topSpeed))}`
      : `${getTestSailMarker(sail.activeLeg.fromId).name} · ${formatSailDuration(liveSec, true)}`
    : targetMarker
      ? `${targetMarker.name} · ${formatSailDuration(testSailPlannedSeconds(originMarker, targetMarker, topSpeed))}`
      : `At ${originMarker.name}`;

  const renderMarkerLabelMeta = (m: TestSailMarker) => {
    const dist = Math.hypot(m.x - boatPos.x, m.z - boatPos.z);
    if (dist <= TEST_SAIL_ARRIVAL_RADIUS) return 'Here';
    return formatSailDuration(dist / topSpeed);
  };

  return (
    <div
      className="wl-testsail-layer"
      data-live={live ? 'true' : 'false'}
      data-open={open ? 'true' : 'false'}
    >
      {/* Projected marker buoy labels in world space (edge-clamped with bearing arrow when off-screen). */}
      {TEST_SAIL_MARKERS.map((m) => {
        const isTarget = sail.targetId === m.id;
        const isHere = Math.hypot(m.x - boatPos.x, m.z - boatPos.z) <= TEST_SAIL_ARRIVAL_RADIUS;
        return (
          <button
            key={m.id}
            ref={(el) => {
              tagRefs.current[m.id] = el;
            }}
            type="button"
            className="wl-testsail-tag"
            data-target={isTarget ? 'true' : undefined}
            data-home={m.home ? 'true' : undefined}
            data-here={isHere ? 'true' : undefined}
            onClick={() => sailTo(m.id)}
          >
            <span className="wl-testsail-arrow" aria-hidden="true" hidden />
            <span
              className="wl-testsail-dot"
              style={{ background: `#${m.color.toString(16).padStart(6, '0')}` }}
              aria-hidden="true"
            />
            <span className="wl-testsail-text">
              <span className="wl-testsail-name">{m.name}</span>{' '}
              <span className="wl-testsail-eta">{renderMarkerLabelMeta(m)}</span>
            </span>
          </button>
        );
      })}

      {/* Compact top-left status & panel toggle so the boat, horizon and bottom joystick stay clear. */}
      <div className="wl-testsail-bar">
        <button
          type="button"
          className="wl-testsail-pill"
          aria-expanded={open}
          onClick={() => setOpen((cur) => !cur)}
        >
          <span className="wl-testsail-pill-title">{targetMarker ? '→' : 'Test sail'}</span>
          <span className="wl-testsail-pill-meta" role="status">
            {barSummary}
          </span>
        </button>
        {targetMarker ? (
          <button type="button" className="wl-testsail-stop" onClick={stopAuto}>
            Stop
          </button>
        ) : null}
      </div>

      {open ? (
        <section className="wl-tech wl-testsail-panel" aria-label="Broken Coast test sail">
          <div className="wl-tech-head">
            <h2 className="wl-tech-title">Broken Coast test sail</h2>
            <button type="button" className="wl-tech-close" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <p>
            Empty water at the planned Broken Coast distances at today&apos;s speed ({topSpeed.toFixed(1)}{' '}
            u/s). Tap a marker to auto-sail, or steer with the joystick on the lower third.
          </p>
          <p className="wl-testsail-status" role="status">
            {atOrigin && !sail.activeLeg
              ? `At ${originMarker.name}.`
              : sail.activeLeg
                ? `Sailing from ${getTestSailMarker(sail.activeLeg.fromId).name}: ${formatSailDuration(liveSec, true)}`
                : `Near ${originMarker.name}.`}
          </p>

          <h3 className="wl-testsail-subhead">Crossings from {originMarker.name}</h3>
          <ul className="wl-testsail-list">
            {TEST_SAIL_MARKERS.filter((m) => m.id !== originMarker.id).map((m) => {
              const dist = testSailDistance(originMarker, m);
              const planned = testSailPlannedSeconds(originMarker, m, topSpeed);
              const dir = compassBearing(originMarker.x, originMarker.z, m.x, m.z);
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    className="wl-testsail-row"
                    data-target={sail.targetId === m.id ? 'true' : undefined}
                    onClick={() => sailTo(m.id)}
                  >
                    <span className="wl-testsail-row-name">{m.name}</span>
                    <span className="wl-testsail-row-meta">
                      {dir} · {Math.round(dist)} u · {formatSailDuration(planned)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <h3 className="wl-testsail-subhead">Move boat to</h3>
          <div className="wl-tech-presets">
            {TEST_SAIL_MARKERS.map((m) => (
              <button key={m.id} type="button" className="wl-tech-chip" onClick={() => jumpTo(m.id)}>
                {m.name}
              </button>
            ))}
          </div>

          <h3 className="wl-testsail-subhead">Recorded crossings ({sail.completed.length})</h3>
          {sail.completed.length === 0 ? (
            <p className="wl-testsail-empty">Leave a marker to start the clock.</p>
          ) : (
            <>
              <pre className="wl-measure-report">{formatTestSailReport(sail.completed, topSpeed)}</pre>
              <button type="button" className="wl-tech-btn" onClick={() => void copyReport()}>
                Copy
              </button>
              {copyMsg ? <p role="status">{copyMsg}</p> : null}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
