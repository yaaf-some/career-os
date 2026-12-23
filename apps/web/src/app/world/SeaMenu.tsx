import { type ReactNode, useEffect, useRef, useState } from 'react';
import './scraps.css';
import './seamenu.css';

const icon = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {path}
  </svg>
);
const BOOK = icon(<path d="M12 6c-2-2-5-2-8-1v13c3-1 6-1 8 1 2-2 5-2 8-1V5c-3-1-6-1-8 1zM12 6v13" />);
const COMPASS = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M15.5 8.5l-2 5-5 2 2-5z" />
  </>,
);
const CRATE = icon(<path d="M3 9h18v11H3zM3 9l2-5h14l2 5M9 9v4h6V9M3 15h5M16 15h5" />);

/**
 * The one Menu button on the sea. It opens three luggage tags: the logbook, the chart and the
 * inventory. The menu closes before the chosen page opens, so focus comes back to Menu after it.
 */
export function SeaMenu({
  kept,
  onLogbook,
  onChart,
  onInventory,
}: {
  kept: number;
  onLogbook: () => void;
  onChart: () => void;
  onInventory: () => void;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!open || !el || el.open) return;
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
  }, [open]);

  const shut = () => {
    dialog.current?.close?.();
    setOpen(false);
  };
  const pick = (go: () => void) => () => {
    shut();
    go();
  };

  return (
    <>
      <button type="button" className="iron h-menu" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Menu
      </button>
      {open && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel); this click only catches a tap on the water around the tags.
        <dialog
          ref={dialog}
          className="w-seamenu"
          aria-label="Menu"
          onCancel={(e) => {
            e.preventDefault();
            shut();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) shut();
          }}
        >
          <div className="w-seamenu-tags">
            <button
              type="button"
              className="w-seatag"
              aria-label={kept > 0 ? `Logbook, ${kept} kept` : 'Logbook'}
              onClick={pick(onLogbook)}
            >
              {BOOK}
              <b>Logbook</b>
              <small>{kept > 0 ? `${kept} kept` : 'what you kept'}</small>
            </button>
            <button type="button" className="w-seatag" aria-label="Open your chart" onClick={pick(onChart)}>
              {COMPASS}
              <b>Chart</b>
              <small>where to steer</small>
            </button>
            <button type="button" className="w-seatag" onClick={pick(onInventory)}>
              {CRATE}
              <b>Inventory</b>
              <small>what’s aboard</small>
            </button>
            <button type="button" className="w-seamenu-close" onClick={shut}>
              Close
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
