import { type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** `logbook`: the world's leather-and-paper look (styled in world.css). */
  variant?: 'logbook';
  /** A short line over the title, such as where the thing was found. */
  kicker?: string;
}

/** Past this many pixels of downward drag on the grabber, or a brisk flick downward, the sheet closes. */
const DISMISS_DRAG = 90;
const DISMISS_VEL = 480;

/** How long the closing slide runs (the CSS `--sheet-time`); the content stays until it ends. */
const CLOSE_MS = 380;

/**
 * A bottom sheet on the native `<dialog>`: focus is trapped and Escape closes it for
 * free, and the page behind cannot scroll. Closes on Close, Escape, a tap outside
 * (`closedby="any"` has not shipped in Safari, so the click is handled here) and a
 * downward drag on the grabber. Focus lands on the title when it opens.
 */
export function Sheet({ open, onClose, title, children, variant, kicker }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const drag = useRef<{ y0: number; lastY: number; lastT: number; vy: number } | null>(null);
  const titleId = useId();
  // On close the dialog slides away: keep the last content in it until the slide ends,
  // or the body would vanish first and the sheet would collapse instead of sliding.
  const last = useRef({ title, children, kicker });
  if (open) last.current = { title, children, kicker };
  const [closing, setClosing] = useState(false);
  const wasOpen = useRef(false);
  useEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = open;
    if (open) {
      setClosing(false);
      return;
    }
    if (!was) return;
    setClosing(true);
    const reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The dialog stays open (and in the top layer) while it slides away, so the slide does not
    // depend on discrete-property transitions, which Safari does not run for `display`/`overlay`.
    // It is closed for real once the slide ends.
    const t = setTimeout(
      () => {
        const el = dialog.current;
        if (el?.open) {
          if (typeof el.close === 'function') el.close();
          else el.removeAttribute('open');
        }
        setClosing(false);
      },
      reduced ? 0 : CLOSE_MS,
    );
    return () => clearTimeout(t);
  }, [open]);
  const shown = open ? { title, children, kicker } : last.current;

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      // jsdom, and anything without the dialog methods, falls back to the attribute.
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
      heading.current?.focus({ preventScroll: true });
    }
  }, [open]);

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button') || !dialog.current) return;
    drag.current = { y0: e.clientY, lastY: e.clientY, lastT: e.timeStamp, vy: 0 };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not map to an active pointer.
    }
    dialog.current.style.transition = 'none';
  };
  const moveDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !dialog.current) return;
    const dt = Math.max(1, e.timeStamp - d.lastT);
    const instantV = ((e.clientY - d.lastY) / dt) * 1000;
    d.vy = 0.7 * instantV + 0.3 * d.vy;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    dialog.current.style.transform = `translateY(${Math.max(0, e.clientY - d.y0)}px)`;
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !dialog.current) return;
    const distance = e.clientY - d.y0;
    const velocity = d.vy;
    drag.current = null;
    dialog.current.style.transition = '';
    dialog.current.style.transform = '';
    if (distance > DISMISS_DRAG || (distance > 32 && velocity > DISMISS_VEL)) onClose();
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native dialog backdrop tap; Escape handled by onCancel
    <dialog
      ref={dialog}
      className={variant ? `sheet ${variant}` : 'sheet'}
      data-closing={!open && closing ? '' : undefined}
      // Escape asks the owner of the state to close, so the slide runs; the dialog is closed after it.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby={titleId}
      onClick={(e) => {
        // A tap on the backdrop lands on the dialog itself, outside its box.
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientY < box.top || e.clientY > box.bottom || e.clientX < box.left || e.clientX > box.right)
          onClose();
      }}
    >
      {(open || closing) && (
        <>
          <div
            className="grab"
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <button type="button" className="btn sm" onClick={onClose}>
              Close
            </button>
          </div>
          <div className="sheet-body">
            {shown.kicker && <p className="sheet-kicker">{shown.kicker}</p>}
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {shown.title}
            </h2>
            {shown.children}
          </div>
        </>
      )}
    </dialog>
  );
}
