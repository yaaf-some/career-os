import { useEffect, useRef, useState } from 'react';
import './scraps.css';
import './seamenu.css';

const ITEMS = [
  { key: 'logbook', label: 'Logbook' },
  { key: 'chart', label: 'Chart' },
  { key: 'inventory', label: 'Inventory' },
] as const;

/**
 * The one Menu button on the sea. It opens an aged watercolour notebook page holding the logbook,
 * the chart and the inventory. The menu closes before the chosen page opens, so focus comes back
 * to Menu after it.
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
    // Focus the menu itself, so no item looks already chosen; Tab goes to Logbook.
    el.focus();
  }, [open]);

  const shut = () => {
    dialog.current?.close?.();
    setOpen(false);
  };
  const pick = (go: () => void) => () => {
    shut();
    go();
  };

  const rows = [
    {
      ...ITEMS[0],
      sub: kept > 0 ? `${kept} kept` : 'what you kept',
      go: onLogbook,
    },
    {
      ...ITEMS[1],
      sub: 'where to steer',
      go: onChart,
    },
    {
      ...ITEMS[2],
      sub: 'what’s aboard',
      go: onInventory,
    },
  ];

  return (
    <>
      <button type="button" className="iron h-menu" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Menu
      </button>
      {open && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel); this click only catches a tap on the water around the page.
        <dialog
          ref={dialog}
          className="w-seamenu"
          aria-label="Menu"
          tabIndex={-1}
          onCancel={(e) => {
            e.preventDefault();
            shut();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) shut();
          }}
        >
          <div className="w-seamenu-tags">
            <span className="w-seamenu-pin" aria-hidden="true" />
            {rows.map((row, idx) => (
              <div key={row.key} className="w-seamenu-row">
                {idx > 0 && (
                  <svg
                    className="w-seamenu-rule"
                    viewBox="0 0 280 10"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path d="M6 5 Q72 2, 140 5 T274 6" />
                  </svg>
                )}
                <button type="button" className="w-seatag" data-entry={row.key} onClick={pick(row.go)}>
                  <span className="w-seatag-art" aria-hidden="true" />
                  <span className="w-seatag-text">
                    <b>{row.label}</b>
                    <small>{row.sub}</small>
                  </span>
                </button>
              </div>
            ))}
          </div>
          <button type="button" className="iron w-seamenu-close" onClick={shut}>
            Close
          </button>
        </dialog>
      )}
    </>
  );
}
