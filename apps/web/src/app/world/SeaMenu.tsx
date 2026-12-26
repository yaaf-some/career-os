import { useEffect, useRef, useState } from 'react';
import './scraps.css';
import './seamenu.css';

const ITEMS = [
  { key: 'logbook', label: 'Logbook' },
  { key: 'chart', label: 'Chart' },
  { key: 'inventory', label: 'Inventory' },
] as const;

/**
 * The one Menu button on the sea. It fans out three separate small worn tabs (Logbook, Chart,
 * Inventory) directly above Close so the sea stays clear. The menu closes before the chosen page
 * opens, so focus comes back to Menu after it.
 */
export function SeaMenu({
  onLogbook,
  onChart,
  onInventory,
  onWheelhouse,
  returning,
  onCastOff,
  onBoard,
  onHaul,
  onRetryHaul,
}: {
  kept?: number;
  onLogbook: () => void;
  onChart: () => void;
  onInventory: () => void;
  onWheelhouse?: () => void;
  returning?: boolean;
  onCastOff?: () => void;
  onBoard?: () => void;
  onHaul?: () => void;
  onRetryHaul?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLButtonElement>(null);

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
    menu.current?.focus({ preventScroll: true });
  };
  const pick = (go: () => void) => () => {
    shut();
    go();
  };

  const rows: { key: string; label: string; go: () => void }[] = [
    ...(onCastOff ? [{ key: 'castoff', label: 'Cast off', go: onCastOff }] : []),
    ...(onBoard ? [{ key: 'board', label: 'Board', go: onBoard }] : []),
    ...(onHaul ? [{ key: 'haul', label: 'Haul', go: onHaul }] : []),
    ...(onRetryHaul ? [{ key: 'retryhaul', label: 'Retry haul', go: onRetryHaul }] : []),
    ...(onWheelhouse
      ? [{ key: 'wheelhouse', label: returning ? 'Cancel return' : 'Wheelhouse', go: onWheelhouse }]
      : []),
    { ...ITEMS[0], go: onLogbook },
    { ...ITEMS[1], go: onChart },
    { ...ITEMS[2], go: onInventory },
  ];

  return (
    <>
      <button
        type="button"
        ref={menu}
        className="iron h-menu"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Menu
      </button>
      {open && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel); this click only catches a tap on the water around the tabs.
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
            {rows.map((row) => (
              <button
                key={row.key}
                type="button"
                className="w-seatag"
                data-entry={row.key}
                onClick={pick(row.go)}
              >
                {row.key !== 'castoff' &&
                  row.key !== 'board' &&
                  row.key !== 'haul' &&
                  row.key !== 'retryhaul' && <span className="w-seatag-art" aria-hidden="true" />}
                <b>{row.label}</b>
              </button>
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
