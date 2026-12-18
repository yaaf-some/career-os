import { type CSSProperties, useEffect, useId, useRef } from 'react';
import { ACCENTS, type AccentId } from '../accents';
import { useShell } from '../context';
import type { Light, Place } from './scene';

import { SIGHTINGS, type Sighting } from './stage/bay';

type Cell = { name: string; col: number; row: number; place?: Place };

/** The surface places in the WaterLine v2 enclosed cove (`#537`). */
const SURFACE_CELLS: Cell[] = [
  { name: 'Bellwatch', col: 1, row: 1, place: 'port' },
  { name: 'Millhaven', col: 2, row: 1, place: 'shore' },
  { name: 'Boat', col: 1, row: 2, place: 'surface' },
  { name: 'Open water', col: 2, row: 2, place: 'sea' },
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
  bearings: boolean;
  sightings: Sighting[];
  onPulse: () => void;
  onExplore: (destination: 'shoal' | 'trench' | 'passage' | 'pool' | 'drift') => void;
  demo?: boolean;
  sound?: boolean;
  onSound?: () => void;
  soundError?: boolean;
  here: Place;
  onGo: (p: Place) => void;
  accent?: AccentId;
  onAccent?: (id: AccentId) => void;
  light?: Light;
  onLight?: (l: Light) => void;
  autoCast?: boolean;
  onAutoCast?: (enabled: boolean) => void;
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
  bearings,
  sightings,
  onPulse,
  onExplore,
  demo,
  sound,
  onSound,
  soundError,
  here,
  onGo,
  accent,
  onAccent,
  light,
  onLight,
  autoCast,
  onAutoCast,
  onAdd,
}: ChartProps) {
  const shell = useShell();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const activeAccent = accent ?? shell.accent;
  const pickAccent = onAccent ?? shell.setAccent;
  const cells = SURFACE_CELLS;
  const entries = (Object.keys(SIGHTINGS) as Sighting[]).filter(
    (id) => demo || (id !== 'pool' && id !== 'rain' && id !== 'eye' && id !== 'jellies'),
  );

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

        <div className="w-map four" role="group" aria-label="Places">
          {cells.map((c) => (
            <button
              key={c.name}
              type="button"
              className="w-map-place"
              style={{ '--col': c.col, '--row': c.row } as CSSProperties}
              disabled={!c.place}
              aria-current={c.place === here ? 'location' : undefined}
              onClick={() => c.place && onGo(c.place)}
            >
              {c.name}
              {!c.place && <span className="w-map-fog">still in the fog</span>}
            </button>
          ))}
        </div>

        <p className="wl-guide">
          Bellwatch · signals and settings
          <br />
          Millhaven · documents and replies
        </p>
        <div className="w-chips">
          <button type="button" className="w-chip" aria-pressed={bearings} onClick={onPulse}>
            Pulse the bay
          </button>
          {onSound && (
            <button type="button" className="w-chip" onClick={onSound} aria-pressed={sound}>
              Harbour sound
            </button>
          )}
          {soundError && <p role="status">Sound unavailable. Tap again to retry.</p>}
        </div>
        <h3 className="w-page-h">
          Sightings this voyage · {sightings.length}/{entries.length}
        </h3>
        <p className="wl-guide">
          A gilded fish joins the shoal at twilight. Watch the deep trench for the leviathan.
          {demo && ' In Showcase, sail through a shower or stir the lantern pool after dark.'}
        </p>
        <ul className="wl-sightings">
          {entries.map((id) => (
            <li key={id}>
              {sightings.includes(id) ? '✓ Seen' : '○ Unseen'} · {SIGHTINGS[id]}
              {id === 'jellies' && (
                <p className="wl-guide">
                  {sightings.includes(id)
                    ? 'Violet bells brighten beside the hull. Four pale petals float inside each one.'
                    : 'At night in Showcase, follow the western drift south of the lantern pool.'}
                </p>
              )}
              {id === 'eye' && (
                <p className="wl-guide">
                  {sightings.includes(id)
                    ? 'The foam turns in two silver arms. The water at the centre stays dark.'
                    : 'At dawn or dusk, sail south in Showcase. Look for turning foam before the breakers.'}
                </p>
              )}
            </li>
          ))}
        </ul>
        <div className="w-chips">
          <button type="button" className="w-chip" onClick={() => onExplore('shoal')}>
            Sail to the shoal
          </button>
          <button type="button" className="w-chip" onClick={() => onExplore('trench')}>
            Watch the trench
          </button>
          <button type="button" className="w-chip" onClick={() => onExplore('passage')}>
            Sail south
          </button>
          {demo && (
            <>
              <button type="button" className="w-chip" onClick={() => onExplore('pool')}>
                Visit lantern pool
              </button>
              <button type="button" className="w-chip" onClick={() => onExplore('drift')}>
                Follow the western drift
              </button>
            </>
          )}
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

        {onAutoCast && (
          <button
            type="button"
            className="w-page-act"
            aria-pressed={autoCast}
            onClick={() => onAutoCast(!autoCast)}
          >
            Auto-cast near fishing spots · {autoCast ? 'On' : 'Off'}
          </button>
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
