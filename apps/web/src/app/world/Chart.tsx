import { type CSSProperties, useEffect, useId, useRef } from 'react';
import { ACCENTS, type AccentId } from '../accents';
import { useShell } from '../context';
import type { Light, Place } from './scene';

import { SIGHTINGS, type Sighting } from './stage/bay';
import './scraps.css';
import './logbook.css';
import './chart.css';

/** A place on the chart and where its pin stands, in the drawing's own units (100 x 130). */
type Pin = { name: string; x: number; y: number; place: Place };

/** The places in the WaterLine v2 enclosed cove (`#537`): the towns north, the mouth south. */
const PINS: Pin[] = [
  { name: 'Bellwatch', x: 27, y: 25, place: 'port' },
  { name: 'Millhaven', x: 73, y: 25, place: 'shore' },
  { name: 'Boat', x: 48, y: 62, place: 'surface' },
  { name: 'Open water', x: 55, y: 106, place: 'sea' },
];

/** The cove as the skipper drew it: the two headlands, the four sea stacks and the cliffs at the mouth. */
function Coast() {
  return (
    <svg viewBox="0 0 100 130" aria-hidden="true">
      <path
        className="w-land"
        d="M5 6C16 2 30 4 39 9C45 13 43 19 35 18C29 17 27 14 21 17C15 20 17 27 11 29C4 31 2 24 3 17C3 12 3 8 5 6Z"
      />
      <path
        className="w-land"
        d="M62 9C72 3 87 3 95 8C99 14 98 25 92 29C86 33 85 24 81 19C76 13 68 18 62 16C57 14 58 11 62 9Z"
      />
      <path
        className="w-land"
        d="M3 44C10 40 15 48 13 58C11 68 17 74 13 84C10 94 22 98 29 106C33 112 27 117 18 114C7 111 3 103 4 92C5 78 2 70 3 60C4 54 1 47 3 44Z"
      />
      <path
        className="w-land"
        d="M97 46C92 42 85 50 87 60C89 70 83 78 87 88C90 96 80 100 73 108C70 113 76 118 84 115C94 111 97 102 96 90C95 78 98 68 97 58C97 53 99 49 97 46Z"
      />
      <circle className="w-land" cx="22" cy="55" r="5" />
      <circle className="w-land" cx="29" cy="86" r="4.6" />
      <circle className="w-land" cx="77" cy="58" r="5" />
      <circle className="w-land" cx="69" cy="83" r="4.4" />
      <path className="w-route" d="M48 62L27 25M48 62L73 25M48 62L55 106" />
      <path className="w-mouth" d="M34 118h6M47 120h6M60 118h6" />
    </svg>
  );
}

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
        <h2 id={titleId} className="w-page-title" tabIndex={-1}>
          Your chart
        </h2>

        <div className="w-coast" role="group" aria-label="Places">
          <Coast />
          {PINS.map((pin) => (
            <button
              key={pin.name}
              type="button"
              className="w-pin"
              style={{ '--x': `${pin.x}%`, '--y': `${(pin.y / 130) * 100}%` } as CSSProperties}
              aria-current={pin.place === here ? 'location' : undefined}
              onClick={() => onGo(pin.place)}
            >
              <span>{pin.name}</span>
            </button>
          ))}
        </div>

        <p className="wl-guide">
          The red pin is where you are. Press a place to steer for it.
          <br />
          Bellwatch · signals and settings
          <br />
          Millhaven · documents and replies
        </p>
        <div className="w-chips">
          <button type="button" className="w-chip" aria-pressed={bearings} onClick={onPulse}>
            Pulse the bay
          </button>
        </div>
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
        <section className="w-scrap pin">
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
                <span
                  className="w-lamp-dot"
                  style={{ '--dot': a.lamp } as CSSProperties}
                  aria-hidden="true"
                />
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
    </dialog>
  );
}
