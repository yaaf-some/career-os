import { useEffect, useId, useRef, type PointerEvent, type ReactNode } from 'react';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

/** Past this many pixels of downward drag on the grabber, the sheet closes. */
const DISMISS_DRAG = 90;

/**
 * A bottom sheet on the native `<dialog>`: focus is trapped and Escape closes it for
 * free, and the page behind cannot scroll. Closes on Close, Escape, a tap outside
 * (`closedby="any"` has not shipped in Safari, so the click is handled here) and a
 * downward drag on the grabber. Focus lands on the title when it opens.
 */
export function Sheet({ open, onClose, title, children }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const drag = useRef<number | null>(null);
  const titleId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      // jsdom, and anything without the dialog methods, falls back to the attribute.
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
      heading.current?.focus({ preventScroll: true });
    } else if (!open && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [open]);

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button') || !dialog.current) return;
    drag.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
    dialog.current.style.transition = 'none';
  };
  const moveDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current === null || !dialog.current) return;
    dialog.current.style.transform = `translateY(${Math.max(0, e.clientY - drag.current)}px)`;
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current === null || !dialog.current) return;
    const distance = e.clientY - drag.current;
    drag.current = null;
    dialog.current.style.transition = '';
    dialog.current.style.transform = '';
    if (distance > DISMISS_DRAG) onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="sheet"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        // A tap on the backdrop lands on the dialog itself, outside its box.
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientY < box.top || e.clientY > box.bottom || e.clientX < box.left || e.clientX > box.right) onClose();
      }}
    >
      {open && (
        <>
          <div className="grab" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
            <button type="button" className="btn sm" onClick={onClose}>
              Close
            </button>
          </div>
          <div className="sheet-body">
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {title}
            </h2>
            {children}
          </div>
        </>
      )}
    </dialog>
  );
}
