/**
 * Dragging a card to another stage with pointer events (HTML drag-and-drop does
 * not work with touch on iOS Safari). A drag starts only on a card's handle,
 * which turns off touch scrolling for itself; everywhere else the page and the
 * board scroll as usual. Drop targets are marked with `data-drop-stage`.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { PipelineStage, TrackerEntry } from '@/api/types';

/** Movement under this is a tap, not a drag. */
const SLOP = 6;
const EDGE = 56;
const STEP = 12;

export interface DragState {
  entry: TrackerEntry;
  x: number;
  y: number;
  over: PipelineStage | null;
}

function targetAt(x: number, y: number) {
  const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
  const target = hit?.closest<HTMLElement>('[data-drop-stage]');
  return {
    stage: (target?.dataset.dropStage as PipelineStage | undefined) ?? null,
    onDock: Boolean(hit?.closest('[data-drop-dock]')),
  };
}

export function useBoardDrag(
  scroller: RefObject<HTMLElement | null>,
  onDrop: (entry: TrackerEntry, stage: PipelineStage) => void,
) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;

  useEffect(() => () => cancel.current?.(), []);

  const start = useCallback(
    (entry: TrackerEntry, event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || cancel.current) return;
      event.preventDefault();
      const handle = event.currentTarget;
      const pointerId = event.pointerId;
      handle.setPointerCapture?.(pointerId);
      const origin = { x: event.clientX, y: event.clientY };
      let point = origin;
      let active = false;
      let frame = 0;

      const show = () => setDrag({ entry, ...point, over: targetAt(point.x, point.y).stage });
      // Near an edge, bring more of the board or page into reach.
      const autoScroll = () => {
        frame = requestAnimationFrame(autoScroll);
        const board = scroller.current;
        if (!board || targetAt(point.x, point.y).onDock) return;
        const rect = board.getBoundingClientRect();
        let moved = false;
        const dx = point.x < rect.left + EDGE ? -STEP : point.x > rect.right - EDGE ? STEP : 0;
        if (dx) {
          const before = board.scrollLeft;
          board.scrollLeft += dx;
          moved = board.scrollLeft !== before;
        }
        const dy = point.y < EDGE ? -STEP : point.y > window.innerHeight - EDGE ? STEP : 0;
        if (dy) {
          const before = window.scrollY;
          window.scrollBy(0, dy);
          moved = moved || window.scrollY !== before;
        }
        if (moved) show();
      };

      const onMove = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        point = { x: e.clientX, y: e.clientY };
        if (!active) {
          if (Math.hypot(point.x - origin.x, point.y - origin.y) < SLOP) return;
          active = true;
          frame = requestAnimationFrame(autoScroll);
        }
        show();
      };
      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey);
        cancelAnimationFrame(frame);
        cancel.current = null;
        setDrag(null);
      };
      const onUp = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        const over = active ? targetAt(e.clientX, e.clientY).stage : null;
        finish();
        if (over && over !== entry.stage) drop.current(entry, over);
      };
      const onCancel = (e: globalThis.PointerEvent) => {
        if (e.pointerId === pointerId) finish();
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') finish();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey);
      cancel.current = finish;
    },
    [scroller],
  );

  return { drag, start };
}
