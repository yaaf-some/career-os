import { type CSSProperties, useEffect, useId, useRef } from 'react';
import { ACCENTS, type AccentId, lampOf } from '../accents';
import { useShell } from '../context';
import coast from './art/broken-coast.webp';
import type { Light, Place } from './scene';
import { SIGHTINGS, type Sighting } from './stage/bay';
import './scraps.css';
import './logbook.css';
import './chart.css';

// Percentages on broken-coast.webp. Only the four existing courses can steer the boat.
const PINS: { name: string; x: number; y: number; place: Place }[] = [
  { name: 'Bellwatch', x: 25, y: 27, place: 'port' },
  { name: 'Millhaven', x: 25, y: 60, place: 'shore' },
  { name: 'Boat', x: 55, y: 68, place: 'surface' },
  { name: 'Open water', x: 52, y: 93, place: 'sea' },
];

const LANDMARKS = [
  { name: 'Last Watch', x: 77, y: 23, note: 'Look for the light high above the eastern cliffs.' },
  { name: 'Wheelhouse', x: 50, y: 44, note: 'Home rock. The boat shed sits just below the loft.' },
  { name: 'Sunken Sun', x: 78, y: 58, note: 'Stone arches mark the old quay. Mind the reefs.' },
  { name: 'Bell Marsh', x: 18, y: 87, note: 'In fog, listen for the bell beyond the reeds.' },
];

function position({ x, y }: { x: number; y: number }): CSSProperties {
  return { left: `${x}%`, top: `${y}%` };
}

const LIGHTS: { id: Light; label: string; drawing: string }[] = [
  { id: 'auto', label: 'Your clock', drawing: 'M12 3a9 9 0 1 0 .01 0M12 6v6l4 2' },
  {
    id: 'dawn',
    label: 'Dawn',
    drawing: 'M2 17h20M6 20h12M6 17a6 6 0 0 1 12 0M12 8V2M9 5l3-3 3 3M4 9l2 2M20 9l-2 2',
  },
  {
    id: 'day',
    label: 'Day',
    drawing:
      'M12 7a5 5 0 1 0 .01 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M19 5l-1.5 1.5M5 19l1.5-1.5M19 19l-1.5-1.5',
  },
  {
    id: 'dusk',
    label: 'Dusk',
    drawing: 'M2 17h20M6 20h12M6 17a6 6 0 0 1 12 0M12 2v6M9 5l3 3 3-3M4 9l2 2M20 9l-2 2',
  },
  { id: 'night', label: 'Night', drawing: 'M10 3A9 9 0 1 0 21 14 9 9 0 0 1 10 3ZM17 3v6M14 6h6' },
];

interface ChartProps {
  open: boolean;
  onClose: () => void;
  bearings: boolean;
  sightings: Sighting[];
  onPulse: () => void;
  onExplore: (destination: 'shoal' | 'trench' | 'passage') => void;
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
      className="w-note-veil w-chart-veil"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-page w-chartpage">
        <button type="button" className="w-page-back" onClick={onClose}>
          Close the chart
        </button>
        <h2 id={titleId} className="w-page-title" aria-label="Your chart" tabIndex={-1}>
          The Broken Coast
        </h2>

        <div className="w-coast">
          <div role="group" aria-label="Places">
            <svg viewBox="0 0 812 1218" aria-hidden="true">
              <image className="w-land" href={coast} width="812" height="1218" />
            </svg>
            {PINS.map((pin) => (
              <button
                key={pin.name}
                type="button"
                className="w-pin"
                data-place={pin.place}
                style={position(pin)}
                aria-current={pin.place === here ? 'location' : undefined}
                onClick={() => onGo(pin.place)}
              >
                <span>{pin.name}</span>
              </button>
            ))}
          </div>
          <div role="group" aria-label="Landmark notes">
            {LANDMARKS.map((mark) => (
              <div key={mark.name}>
                <button
                  type="button"
                  className="w-mark"
                  style={position(mark)}
                  popoverTarget={titleId + mark.name.replace(' ', '-')}
                >
                  {mark.name}
                </button>
                <div popover="auto" id={titleId + mark.name.replace(' ', '-')} className="w-chart-note">
                  <strong>{mark.name}</strong> · {mark.note}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="w-chart-log">
          <p className="wl-guide">Tap a name to sail or read a note.</p>
          <div className="w-chips">
            <button type="button" className="w-chip" aria-pressed={bearings} onClick={onPulse}>
              Pulse the bay
            </button>
          </div>
          <section
            className="w-chart-lantern"
            style={{ '--glass': lampOf(activeAccent).lamp } as CSSProperties}
          >
            <h3>Lamp colour</h3>
            <div className="w-chips" role="group" aria-label="Lamp colour">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={activeAccent === a.id}
                  onClick={() => pickAccent(a.id)}
                >
                  <span className="w-glass" style={{ '--dot': a.lamp } as CSSProperties} aria-hidden="true" />
                  {a.label}
                </button>
              ))}
            </div>

            {light !== undefined && onLight && (
              <>
                <h3>Time of day</h3>
                <div className="w-chips" role="group" aria-label="Light">
                  {LIGHTS.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-label={l.label}
                      aria-pressed={light === l.id}
                      onClick={() => onLight(l.id)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d={l.drawing} />
                      </svg>
                      {l.id === 'auto' ? 'Clock' : l.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="w-scrap tape">
            <h3 className="w-page-h">
              Sightings this voyage · {sightings.length}/{Object.keys(SIGHTINGS).length}
            </h3>
            <p className="wl-guide">
              A gilded fish joins the shoal at twilight. Watch the deep trench for the leviathan.
            </p>
            <ul className="wl-sightings">
              {(Object.keys(SIGHTINGS) as Sighting[]).map((id) => (
                <li key={id}>
                  {sightings.includes(id) ? '✓ Seen' : '○ Unseen'} · {SIGHTINGS[id]}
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
            </div>
          </section>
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
            <button type="button" className="w-page-act seal" onClick={onAdd}>
              Add a job you found
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
