import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { type Application, api, WRITE_KEYS } from '@/api/api';
import { Cloud, Defs, FloatingBottle, FogBand, lp, Stars, svgBox, useSvgIds } from './art';
import { type Drift, svgToPxX, type ViewportFit, W, WATER, waitUntil } from './scene';

const HZ = WATER;

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

interface HorizonProps {
  fit: ViewportFit;
  edge: Drift | null;
}

type Last = { app: Application; kind: 'wait' | 'go'; until: string };

/**
 * The question at the edge: keep waiting two more weeks (a follow-up date that sends it back
 * out to sea until then) or let it go (closed). Either one can be undone here.
 */
function EdgeCard({ fit, edge }: { fit: ViewportFit; edge: Drift | null }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<Last | null>(null);
  const refresh = () =>
    Promise.all(WRITE_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key] })));

  async function run(write: () => Promise<unknown>, next: Last | null, fail: string) {
    setBusy(true);
    setError(null);
    try {
      await write();
      setLast(next);
      await refresh();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : fail);
    } finally {
      setBusy(false);
    }
  }

  const keep = (app: Application) => {
    const until = waitUntil(new Date());
    void run(
      () => api.updateApplication({ jobId: app.jobId, nextFollowUpAt: until }),
      { app, kind: 'wait', until },
      'That did not save. Try again.',
    );
  };
  const letGo = (app: Application) =>
    void run(
      () => api.updateApplication({ jobId: app.jobId, stage: 'closed', nextFollowUpAt: null }),
      { app, kind: 'go', until: '' },
      'That did not save. Try again.',
    );
  const undo = (l: Last) =>
    void run(
      () =>
        api.updateApplication({ jobId: l.app.jobId, stage: 'applied', nextFollowUpAt: l.app.nextFollowUpAt }),
      null,
      'Could not undo.',
    );

  const app = edge?.app ?? null;
  if (!app && !last) return null;
  const until = waitUntil(new Date());
  return (
    <>
      {app && !last && (
        <p className="w-below" style={{ top: Math.round(742 * fit.sy) }}>
          Letting one go marks it closed. You can undo it here.
        </p>
      )}
      <div
        className="w-edge"
        style={{ left: fit.colOx + 16, width: fit.colW - 32, top: Math.round(528 * fit.sy) }}
      >
        {last && (
          <div className="w-edge-done">
            <p role="status">
              {last.kind === 'wait'
                ? `Waiting on ${last.app.company} until ${longDate(last.until)}.`
                : `Let go of ${last.app.company}. It is marked closed.`}
            </p>
            <button type="button" className="w-edge-btn" disabled={busy} onClick={() => undo(last)}>
              Undo
            </button>
          </div>
        )}
        {app && (
          <>
            <p className="w-edge-who">{app.company} hasn't replied.</p>
            <p className="w-edge-line">
              {app.title}, quiet since {longDate(app.lastActivityAt)}. Keep waiting two more weeks, or let it
              go?
            </p>
            <div className="w-edge-acts">
              <button type="button" className="w-edge-btn wide" disabled={busy} onClick={() => keep(app)}>
                Keep waiting until {shortDate(until)}
              </button>
              <button type="button" className="w-edge-btn" disabled={busy} onClick={() => letGo(app)}>
                Let it go
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="w-edge-err" role="alert">
            {error}
          </p>
        )}
      </div>
    </>
  );
}

/** The Horizon: where bottles quiet for four weeks end up, one question at a time. */
export function Horizon({ fit, edge }: HorizonProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const bottomY = box.y0 + box.fullH;
  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />
        <rect x={box.x0} y={box.y0} width={box.fullW} height={HZ + 2 - box.y0} fill={url('sky')} />

        <g data-par="0.45" data-px={4 * W}>
          <Stars
            pts={[
              [30, 150],
              [80, 220],
              [140, 170],
              [200, 250],
              [260, 160],
              [330, 240],
              [360, 330],
              [40, 340],
              [110, 300],
              [300, 390],
              [180, 360],
              [70, 420],
              [240, 420],
            ]}
          />
          <g className="n-only">
            <circle cx={195} cy={HZ - 24} r={90} fill={url('pale')} opacity={0.2} />
            <circle cx={195} cy={HZ - 24} r={22} className="f-moon" />
          </g>
          <g className="d-only">
            <circle
              cx={195}
              cy={HZ}
              r={150}
              fill={url('glow')}
              style={{ opacity: 'calc(var(--w-glow) + 0.14)' }}
            />
            <circle cx={195} cy={HZ} r={40} className="f-sun" opacity={0.92} />
          </g>
          <Cloud x={80} y={320} s={1} drift={18} dur={50} op={0.7} />
          <Cloud x={300} y={260} s={0.7} drift={-14} dur={44} op={0.6} />
        </g>

        <FogBand id={id} y={HZ - 8} rx={300} op={0.6} drift={22} dur={40} ry={16} />
        <FogBand id={id} y={HZ - 30} rx={260} op={0.3} drift={-18} dur={48} ry={14} />
        <rect x={box.x0} y={HZ} width={box.fullW} height={bottomY - HZ} fill={url('water')} />
        <rect x={box.x0} y={HZ - 1} width={box.fullW} height={2} className="f-skylow" opacity={0.6} />
        {/* The sun's or the moon's path on the water. */}
        {[0, 1, 2, 3, 4, 5, 6, 7].map((k) => (
          <rect
            key={k}
            x={195 - (14 + k * 7) / 2 + (k % 2 ? 6 : -6)}
            y={HZ + 8 + k * 14}
            width={14 + k * 7}
            height={1.8}
            rx={0.9}
            className="f-sun lp"
            style={lp('w-fade', 2.4 + (k % 3), { '--o0': 0.1, '--o1': 0.5 }, k * 0.3)}
          />
        ))}
        {/* A bell buoy marks the edge. */}
        <g
          className="lp"
          style={{
            ...lp('w-bob', 4.6, { '--r0': '-6deg', '--r1': '6deg', '--y1': '1.5px' }),
            transformOrigin: '306px 494px',
          }}
        >
          <path d="M296 494 L300 462 L312 462 L316 494 Z" className="s-ink" fill="none" strokeWidth={2} />
          <path d="M298 478 L314 478" className="s-ink" strokeWidth={1.6} />
          <path d="M300 488 a6 6 0 0 1 12 0 Z" className="f-ink" />
          <path d="M290 494 h32 l-4 7 h-24 z" className="f-ink" />
          <circle cx={306} cy={458} r={3} className="f-lamp" />
          <circle
            cx={306}
            cy={458}
            r={16}
            fill={url('glow')}
            className="lit-only lp"
            style={lp('w-fade', 2, { '--o0': 0, '--o1': 0.9 })}
          />
        </g>
        {edge && <FloatingBottle x={150} y={492} s={0.5} i={2} />}
      </svg>

      {edge && (
        <p
          className="w-edge-tag"
          style={{
            left: Math.max(fit.colOx + 16, Math.round(svgToPxX(fit, 56))),
            top: Math.round(496 * fit.sy),
          }}
          aria-hidden="true"
        >
          {edge.app.company}
        </p>
      )}
      <EdgeCard fit={fit} edge={edge} />
    </>
  );
}
