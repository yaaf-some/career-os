import { Link } from '@tanstack/react-router';
import type { CSSProperties } from 'react';
import { Sheet } from '../Sheet';
import type { Light, Place } from './world';

/** The nine places, on a cross: the row you sail along, and the column you dive down. */
const CELLS: { name: string; col: number; row: number; place?: Place }[] = [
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
  light: Light;
  onLight: (l: Light) => void;
  onAdd: () => void;
  onYou: () => void;
}

/** Your chart: every place on one map, the light, and the plain screens for when you want a list. */
export function Chart({ open, onClose, here, onGo, light, onLight, onAdd, onYou }: ChartProps) {
  return (
    <Sheet open={open} onClose={onClose} title="Your chart" variant="logbook">
      <div className="w-map" role="group" aria-label="Places">
        {CELLS.map((c) => (
          <button
            key={c.name}
            type="button"
            className="w-map-place"
            style={{ '--col': c.col + 1, '--row': c.row + 1 } as CSSProperties}
            disabled={!c.place}
            aria-current={c.place === here ? 'location' : undefined}
            onClick={() => c.place && onGo(c.place)}
          >
            {c.name}
            {!c.place && <span className="w-map-fog">still in the fog</span>}
          </button>
        ))}
      </div>

      <h3 className="w-log-h">Light</h3>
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

      <h3 className="w-log-h">As a list</h3>
      <div className="w-log-links">
        <Link to="/today" className="btn wide">
          Today's list
        </Link>
        <Link to="/search" className="btn wide">
          Every job
        </Link>
        <Link to="/session" className="btn wide">
          Work through today
        </Link>
        <button type="button" className="btn wide" onClick={onAdd}>
          Add a job you found
        </button>
        <button type="button" className="btn wide" onClick={onYou}>
          You
        </button>
      </div>
    </Sheet>
  );
}
