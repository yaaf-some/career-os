import { type CSSProperties, useEffect, useId, useRef } from 'react';
import { ACCENTS, type AccentId } from '../accents';
import { useShell } from '../context';
import coast from './art/broken-coast.webp';
import type { Light, Place } from './scene';
import { SIGHTINGS, type Sighting } from './stage/bay';
import './scraps.css';
import './logbook.css';
import './chart.css';

// Percentages on broken-coast.webp, placed directly beside each drawn landmark.
const PINS: { name: string; x: number; y: number; place: Place }[] = [
  { name: 'Bellwatch', x: 32, y: 26.5, place: 'port' },
  { name: 'Millhaven', x: 28, y: 58.5, place: 'shore' },
  { name: 'Boat', x: 55, y: 67.5, place: 'surface' },
  { name: 'Open water', x: 54, y: 92.5, place: 'sea' },
];

const LANDMARKS = [
  { name: 'Last Watch', x: 62, y: 7, note: 'Look for the light high above the eastern cliffs.' },
  { name: 'Wheelhouse', x: 51, y: 42.5, note: 'Home wharf.' },
  { name: 'Sunken Sun', x: 74, y: 57, note: 'Stone arches mark the old quay. Mind the reefs.' },
  { name: 'Bell Marsh', x: 29, y: 86.5, note: 'In fog, listen for the bell beyond the reeds.' },
];

function position({ x, y }: { x: number; y: number }): CSSProperties {
  return { left: `${x}%`, top: `${y}%` };
}

const LIGHTS: { id: Light; label: string }[] = [
  { id: 'auto', label: 'Your clock' },
  { id: 'dawn', label: 'Dawn' },
  { id: 'day', label: 'Day' },
  { id: 'dusk', label: 'Dusk' },
  { id: 'night', label: 'Night' },
];

const SIGHTING_IDS = Object.keys(SIGHTINGS) as Sighting[];

const COURSES: { id: 'shoal' | 'trench' | 'passage'; label: string }[] = [
  { id: 'shoal', label: 'Sail to the shoal' },
  { id: 'trench', label: 'Watch the trench' },
  { id: 'passage', label: 'Sail south' },
];

interface ChartProps {
  open: boolean;
  onClose: () => void;
  bearings: boolean;
  sightings: Sighting[];
  onPulse: () => void;
  onExplore: (destination: 'shoal' | 'trench' | 'passage') => void;
  here: Place | 'wheelhouse';
  onGo: (p: Place) => void;
  onWheelhouse?: () => void;
  returning?: boolean;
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
  onWheelhouse,
  returning,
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
            {(onWheelhouse || here === 'wheelhouse') && (
              <button
                type="button"
                className="w-pin"
                data-place="wheelhouse"
                style={{ left: '51%', top: '42.5%' }}
                aria-current={here === 'wheelhouse' ? 'location' : undefined}
                onClick={() => {
                  dialog.current?.close?.();
                  (onWheelhouse ?? onClose)();
                }}
              >
                <span>{returning ? 'Cancel return' : 'Wheelhouse'}</span>
              </button>
            )}
          </div>
          <div role="group" aria-label="Landmark notes">
            {LANDMARKS.filter(
              (mark) => mark.name !== 'Wheelhouse' || (!onWheelhouse && here !== 'wheelhouse'),
            ).map((mark) => (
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
          <div className="w-chart-margin">
            <button type="button" aria-pressed={bearings} onClick={onPulse}>
              <svg viewBox="0 0 40 28" aria-hidden="true">
                <path d="M3 19q5 3 10-1 6 4 12-1 7 4 12 0M8 24q4 2 8-1 6 3 12-1M15 14q5-9 10-1M10 12q8-16 20-1M6 9q11-17 28-1" />
              </svg>
              Pulse the bay
            </button>
          </div>
          <section className="w-chart-studies">
            <h3>Lamp colour</h3>
            <div className="w-chips" role="group" aria-label="Lamp colour">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={activeAccent === a.id}
                  onClick={() => pickAccent(a.id)}
                >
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
                      {l.id === 'auto' ? 'Clock' : l.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="w-chart-sightings" aria-labelledby={`${titleId}-sightings`}>
            <h3 id={`${titleId}-sightings`}>
              Sightings this voyage · {sightings.length}/{SIGHTING_IDS.length}
            </h3>
            <ul className="wl-sightings">
              {SIGHTING_IDS.map((id) => {
                const seen = sightings.includes(id);
                return (
                  <li key={id} className="w-sighting" data-sighting={id} data-seen={seen}>
                    <span className="w-sighting-frame" aria-hidden="true">
                      <span className="w-sighting-art" />
                      {seen && (
                        <svg
                          className="w-sighting-circle"
                          viewBox="0 0 160 120"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <path d="M22 22 C44 6, 118 4, 140 24 C156 42, 154 88, 132 104 C108 117, 46 116, 20 98 C5 84, 4 38, 28 17 C50 2, 114 9, 137 26" />
                        </svg>
                      )}
                    </span>
                    <span className="w-sighting-label">
                      <span className="w-sr-only">{seen ? '✓ Seen · ' : '○ Unseen · '}</span>
                      {SIGHTINGS[id]}
                    </span>
                  </li>
                );
              })}
            </ul>
            <svg
              className="w-sightings-rule"
              viewBox="0 0 360 12"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path d="M6 7 Q62 3, 122 6 T248 5 T354 7" />
            </svg>
            <div className="w-chart-courses" role="group" aria-label="Courses">
              {COURSES.map((course) => (
                <button
                  key={course.id}
                  type="button"
                  className="w-course"
                  data-course={course.id}
                  onClick={() => onExplore(course.id)}
                >
                  <span className="w-course-art" aria-hidden="true" />
                  <span className="w-course-label">{course.label}</span>
                </button>
              ))}
            </div>
          </section>
          {onAutoCast && (
            <button
              type="button"
              className="w-chart-action"
              aria-pressed={autoCast}
              onClick={() => onAutoCast(!autoCast)}
            >
              Auto-cast near fishing spots · {autoCast ? 'On' : 'Off'}
            </button>
          )}
          <div className="w-log-links">
            <button type="button" className="w-chart-action" onClick={onAdd}>
              Add a job you found
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
