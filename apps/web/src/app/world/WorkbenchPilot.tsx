import { useCallback, useEffect, useRef, useState } from 'react';
import { type Job, useFit } from '@/api/api';

import { type BenchScene, startWorkbenchScene } from './stage/workbenchScene';
import { SLOTS, type SlotId, type WorkbenchState } from './workbenchState';
import './workbenchPilot.css';

type Props = {
  state: WorkbenchState;
  onMove: (id: string, slot: SlotId) => boolean;
  onUndo: () => boolean;
  onClose: () => void;
  onJobs: () => void;
  onReport: (job: Job) => void;
  forceWebGL: boolean;
  still: boolean;
  stub: boolean;
};
const destination = (slot: SlotId) =>
  slot.includes('review') ? 'Review tray' : slot.includes('later') ? 'Later crate' : 'Receiving deck';
function Finding({ job, onReport }: { job: Job; onReport: () => void }) {
  const fit = useFit(job.id);
  const brief = fit.data?.brief;
  const point = brief?.point;
  const gap = brief?.gap;
  return (
    <article className="wb-ticket" aria-label="Catch details">
      <div className="wb-ticket-head">
        <span>{job.company}</span>
        <strong>{job.matchScore ?? '—'}</strong>
      </div>
      <h2>{job.title}</h2>
      {fit.isPending && <p>Reading the report…</p>}
      {fit.isError && <p>Report unavailable.</p>}
      {point && (
        <p className="wb-ink-good">
          <b>{point.skill}:</b> {point.fact}
        </p>
      )}
      {gap && (
        <p className="wb-ink-gap">
          <b>
            {gap.reason === 'stretch' ? 'Lab only' : gap.reason === 'close' ? 'Related experience' : 'Gap'} ·{' '}
            {gap.skill}:
          </b>{' '}
          {gap.fact ?? 'No supporting fact recorded.'}
        </p>
      )}
      {!fit.isPending && !fit.isError && !point && !gap && <p>Evidence not yet recorded.</p>}
      <button type="button" className="wb-open-report" onClick={onReport}>
        Open report ↗
      </button>
    </article>
  );
}
export default function WorkbenchPilot(props: Props) {
  const { state, forceWebGL, still, stub, onClose, onJobs } = props;
  const [selected, setSelected] = useState<string | null>(null),
    [status, setStatus] = useState(''),
    [failure, setFailure] = useState(''),
    [ready, setReady] = useState(false),
    [grabbed, setGrabbed] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    scene = useRef<BenchScene | null>(null),
    drag = useRef<{
      id: string;
      pointer: number;
      x: number;
      y: number;
      slot: SlotId | null;
      moved: boolean;
    } | null>(null);
  const frame = useRef<HTMLDivElement>(null),
    latest = useRef(props);
  latest.current = props;
  const [keyboardZone, setKeyboardZone] = useState<'in' | 'review' | 'later'>('review');
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    let disposed = false;
    const controller = new AbortController();
    if (host.current)
      void startWorkbenchScene({
        host: host.current,
        signal: controller.signal,
        items: latest.current.state.items,
        still,
        forceWebGL,
        stub,
        onFailure: setFailure,
        onFrame: (data) => {
          if (!frame.current) return;
          frame.current.dataset.frame = JSON.stringify({
            backend: data.backend,
            p95: data.p95,
            draws: data.draws,
            triangles: data.triangles,
            frames: data.frames,
          });
          frame.current.dataset.positions = JSON.stringify(data.project);
        },
      })
        .then((s) => {
          if (disposed) {
            s.dispose();
            return;
          }
          scene.current = s;
          s.setItems(latest.current.state.items);
          setReady(true);
        })
        .catch((e) => {
          if (!disposed) setFailure(String(e));
        });
    return () => {
      disposed = true;
      controller.abort();
      scene.current?.dispose();
      scene.current = null;
      if (d?.open) d.close?.();
    };
  }, [forceWebGL, still, stub]);
  useEffect(() => {
    scene.current?.setItems(state.items);
  }, [state.items]);
  const pick = useCallback((id: string | null) => {
    setSelected(id);
    scene.current?.setSelected(id);
  }, []);
  const finish = useCallback(
    (cancel: boolean) => {
      const held = drag.current;
      if (!held) return;
      drag.current = null;
      setGrabbed(null);
      scene.current?.end();
      if (cancel) {
        setStatus('Catch returned to its place');
        return;
      }
      if (!held.moved) {
        pick(held.id);
        return;
      }
      if (held.slot && latest.current.onMove(held.id, held.slot)) {
        setStatus(destination(held.slot));
        pick(held.id);
      } else setStatus('Catch returned to its place');
    },
    [pick],
  );
  useEffect(() => {
    const cancel = () => finish(true);
    const hidden = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [finish]);
  const active = state.items.find((i) => i.job.id === selected);
  return (
    <dialog
      ref={dialog}
      className="wb-pilot"
      aria-modal="true"
      aria-label="Catch workbench"
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const focusable = [
          ...e.currentTarget.querySelectorAll<HTMLElement>(
            'button:not([disabled]):not([hidden]),select:not([disabled]),[tabindex="0"]',
          ),
        ].filter((n) => !n.closest('[hidden]'));
        if (!focusable.length) return;
        const current = focusable.indexOf(document.activeElement as HTMLElement);
        const next = (current + (e.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
        e.preventDefault();
        focusable[next]?.focus();
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (drag.current) finish(true);
        else onClose();
      }}
    >
      <header className="wb-header">
        <button type="button" onClick={onClose}>
          ← Sea
        </button>
        <button type="button" onClick={onJobs}>
          Jobs
        </button>
      </header>
      <div
        className="wb-world"
        ref={host}
        role="group"
        aria-label="3D sorting work surface"
        onPointerDown={(e) => {
          if (drag.current || !ready) return;
          const id = scene.current?.pick(e.clientX, e.clientY);
          if (!id) return;
          if (!scene.current?.begin(id, e.clientX, e.clientY)) return;
          drag.current = { id, pointer: e.pointerId, x: e.clientX, y: e.clientY, slot: null, moved: false };
          setGrabbed(id);
          pick(id);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const h = drag.current;
          if (!h || h.pointer !== e.pointerId) return;
          h.moved ||= Math.hypot(e.clientX - h.x, e.clientY - h.y) > 6;
          h.slot = scene.current?.move(e.clientX, e.clientY) ?? null;
        }}
        onPointerUp={(e) => {
          const h = drag.current;
          if (h?.pointer !== e.pointerId) return;
          h.moved ||= Math.hypot(e.clientX - h.x, e.clientY - h.y) > 6;
          h.slot = scene.current?.move(e.clientX, e.clientY) ?? null;
          finish(false);
        }}
        onPointerCancel={(e) => {
          if (drag.current?.pointer === e.pointerId) finish(true);
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.pointer === e.pointerId) finish(true);
        }}
      >
        {!ready && !failure && <p className="wb-loading">Lighting the workbench…</p>}
        {failure && (
          <p className="wb-loading" role="alert">
            The workbench is unavailable. Jobs are still within reach.
          </p>
        )}
      </div>
      <div
        className="wb-note-row"
        data-selected={Boolean(active) && !grabbed}
        ref={frame}
        data-testid="workbench-state"
        data-items={JSON.stringify(state.items.map((i) => ({ id: i.job.id, slot: i.slot })))}
        data-grabbed={grabbed ?? ''}
      >
        {active && !grabbed ? <Finding job={active.job} onReport={() => props.onReport(active.job)} /> : null}
        <div className="wb-tools">
          <button
            type="button"
            onClick={() => {
              finish(true);
              setStatus(props.onUndo() ? 'Last move undone' : 'No free berth');
            }}
            hidden={!state.undo.length}
          >
            ↶ Undo
          </button>
          <span role="status">{status}</span>
        </div>
        <div className="wb-a11y" role="group" aria-label="Keyboard sorting">
          {state.items.map((i) => (
            <button type="button" key={i.job.id} onClick={() => pick(i.job.id)}>
              {i.job.title} · {i.job.company} · {destination(i.slot)}
            </button>
          ))}
          {active && (
            <>
              <select
                aria-label="Destination"
                value={keyboardZone}
                onChange={(e) => setKeyboardZone(e.target.value as typeof keyboardZone)}
              >
                <option value="in">Receiving deck</option>
                <option value="review">Review tray</option>
                <option value="later">Later crate</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const slot = SLOTS.find(
                    (s) =>
                      s.startsWith('slot_' + keyboardZone + '_') && !state.items.some((i) => i.slot === s),
                  );
                  if (slot && props.onMove(active.job.id, slot)) setStatus(destination(slot));
                  else setStatus('No free berth');
                }}
              >
                Place catch
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
