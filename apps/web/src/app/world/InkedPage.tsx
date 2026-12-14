import { type PointerEvent, type ReactNode, useEffect, useId, useRef } from 'react';
import { NOTE_DECIDE } from './Note';

/**
 * One inked page over the water, for a setting or a log: the logbook's paper in a native modal dialog,
 * so the world cannot move under it. It has no grab handle and no Close button; it closes with Escape,
 * a tap on the water around it, or a pull down on its top edge (the title). A hidden button closes it
 * for assistive tech. Focus lands on the title.
 */
export function InkedPage({
  title,
  kicker,
  onClose,
  children,
}: {
  title: string;
  kicker?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const grab = useRef<number | null>(null);
  const titleId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, []);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    grab.current = e.clientY;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not map to an active pointer.
    }
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (grab.current === null || !page.current) return;
    page.current.style.transform = `translate3d(0, ${Math.max(0, e.clientY - grab.current)}px, 0)`;
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    const from = grab.current;
    grab.current = null;
    if (from === null) return;
    if (e.clientY - from >= NOTE_DECIDE) onClose();
    else page.current?.style.removeProperty('transform');
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel); this click only catches a tap on the water around the page.
    <dialog
      ref={dialog}
      className="w-note-veil"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={page} className="w-page w-station">
        <div
          className="w-station-head"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        >
          {kicker && <p className="w-station-kicker">{kicker}</p>}
          <h2 id={titleId} className="w-page-title" tabIndex={-1}>
            {title}
          </h2>
        </div>
        {children}
        <button type="button" className="vh" onClick={onClose}>
          Close {title}
        </button>
      </div>
    </dialog>
  );
}
