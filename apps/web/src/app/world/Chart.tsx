import { type CSSProperties, useEffect, useId, useRef } from 'react';
import { ACCENTS, type AccentId } from '../accents';
import { useShell } from '../context';
import type { Light, Place } from './scene';

type Cell = { name: string; col: number; row: number; place?: Place };

/** The old nine-place layout used by World.tsx. */
const NINE_CELLS: Cell[] = [
  { name: 'Sky', col: 2, row: 0, place: 'sky' },
  { name: 'Port', col: 0, row: 1, place: 'port' },
  { name: 'Shore', col: 1, row: 1, place: 'shore' },
  { name: 'Surface', col: 2, row: 1, place: 'surface' },
  { name: 'Out at sea', col: 3, row: 1, place: 'sea' },
  { name: 'Horizon', col: 4, row: 1, place: 'horizon' },
  { name: 'Shallows', col: 2, row: 2, place: 'shallows' },
  { name: 'Deep', col: 2, row: 3, place: 'deep' },
  { name: 'Seabed', col: 2, row: 4, place: 'seabed' },
];

/** The five places (including Below & Seabed under the Boat) in the WaterLine world. */
const FOUR_CELLS: Cell[] = [
  { name: 'Harbour', col: 1, row: 1, place: 'port' },
  { name: 'Boat', col: 2, row: 1, place: 'surface' },
  { name: 'Open water', col: 3, row: 1, place: 'sea' },
  { name: 'Below', col: 2, row: 2, place: 'shallows' },
  { name: 'Seabed', col: 2, row: 3, place: 'seabed' },
];

const LIGHTS: { id: Light; label: string }[] = [
  { id: 'auto', label: 'Your clock' },
  { id: 'dawn', label: 'Dawn' },
  { id: 'day', label: 'Day' },
  { id: 'dusk', label: 'Dusk' },
  { id: 'night', label: 'Night' },
];

interface ChartProps {
  open: boolean;
  onClose: () => void;
  here: Place;
  onGo: (p: Place) => void;
  accent?: AccentId;
  onAccent?: (id: AccentId) => void;
  light?: Light;
  onLight?: (l: Light) => void;
  places?: 'four' | 'nine';
  onAdd: () => void;
}

/**
 * Your chart: where you are, the boat's warm lamp colour, and a way to add a job you found
 * (`docs/glossary.md`, #448). Keeps the book serif on paper.
 */
export function Chart(props: ChartProps) {
  return props.open ? <ChartDialog {...props} /> : null;
}

function ChartDialog({
  onClose,
  here,
  onGo,
  accent,
  onAccent,
  light,
  onLight,
  places = 'nine',
  onAdd,
}: ChartProps) {
  const shell = useShell();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const activeAccent = accent ?? shell.accent;
  const pickAccent = onAccent ?? shell.setAccent;
  const cells = places === 'four' ? FOUR_CELLS : NINE_CELLS;

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, []);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel); this click only catches a tap on the water around the chart.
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
      <div className="w-page">
        <button type="button" className="w-page-back" onClick={onClose}>
          Close the chart
        </button>
        <h2 id={titleId} className="w-page-title" tabIndex={-1}>
          Your chart
        </h2>

        <div className={places === 'four' ? 'w-map four' : 'w-map'} role="group" aria-label="Places">
          {cells.map((c) => (
            <button
              key={c.name}
              type="button"
              className="w-map-place"
              style={{ '--col': c.col + 1, '--row': c.row + 1 } as CSSProperties}
              disabled={!c.place}
              aria-current={
                c.place === here || (c.place === 'shallows' && here === 'deep') ? 'location' : undefined
              }
              onClick={() => c.place && onGo(c.place)}
            >
              {c.name}
              {!c.place && <span className="w-map-fog">still in the fog</span>}
            </button>
          ))}
        </div>

        <h3 className="w-page-h">Lamp colour</h3>
        <div className="w-chips" role="group" aria-label="Lamp colour">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              className="w-chip"
              aria-pressed={activeAccent === a.id}
              onClick={() => pickAccent(a.id)}
            >
              <span className="w-lamp-dot" style={{ '--dot': a.lamp } as CSSProperties} aria-hidden="true" />
              {a.label}
            </button>
          ))}
        </div>

        {light !== undefined && onLight && (
          <>
            <h3 className="w-page-h">Light</h3>
            <div className="w-chips" role="group" aria-label="Light">
              {LIGHTS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className="w-chip"
                  aria-pressed={light === l.id}
                  onClick={() => onLight(l.id)}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="w-log-links">
          <button type="button" className="w-page-act" onClick={onAdd}>
            Add a job you found
          </button>
        </div>
      </div>
    </dialog>
  );
}
