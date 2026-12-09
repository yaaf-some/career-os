import { ACCENTS } from './accents';
import { useShell } from './context';
import { Sheet } from './Sheet';

/** Settings for the owner. Today it holds the accent; facts and sources arrive with their screens. */
export function YouSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { accent, setAccent } = useShell();
  return (
    <Sheet open={open} onClose={onClose} title="You">
      <div className="sec">
        <h3>Accent</h3>
        <div className="swatches" role="group" aria-label="Accent colour">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              className="swatch"
              aria-pressed={a.id === accent}
              style={{ background: `var(--c-${a.id})`, color: `var(--c-${a.id}-on)` }}
              onClick={() => setAccent(a.id)}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
