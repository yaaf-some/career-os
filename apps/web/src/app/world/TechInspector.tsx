import { useId, useState } from 'react';
import type { SceneTelemetry } from './stage/engine/bridge';

/**
 * CSP-safe lazy developer inspector (`?debug`), replacing `tweakpane` (`style-src 'self'`).
 * Pure React + CSS with >= 44x44 controls and WCAG AA contrast.
 */

export type TechInspectorProps = {
  telemetry: SceneTelemetry;
  dayOverride: number | null;
  swellOverride: number | null;
  forceWebGL: boolean;
  onDayOverride: (dayMix: number | null) => void;
  onSwellOverride: (swell: number | null) => void;
  onPulse?: () => void;
};

/** Maps hour `[0..24]` to a smooth `dayMix` `[0..1]`. */
function hourToDayMix(hour: number): number {
  // Dawn around 5:30 -> noon 12:30 -> dusk around 19:30
  if (hour <= 5 || hour >= 20) return 0;
  return Math.max(0, Math.min(1, Math.sin(((hour - 5) / 15) * Math.PI)));
}

function formatHour(hour: number): string {
  const h = Math.floor(hour) % 24;
  const m = Math.round((hour - Math.floor(hour)) * 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export default function TechInspector({
  telemetry,
  dayOverride,
  swellOverride,
  forceWebGL,
  onDayOverride,
  onSwellOverride,
  onPulse,
}: TechInspectorProps) {
  const [open, setOpen] = useState(true);
  const [hour, setHour] = useState(22);
  const [swellPct, setSwellPct] = useState(25);
  const hourId = useId();
  const swellId = useId();

  const toggleRenderer = () => {
    const url = new URL(window.location.href);
    if (forceWebGL) {
      url.searchParams.delete('renderer');
    } else {
      url.searchParams.set('renderer', 'webgl');
    }
    window.location.assign(url.toString());
  };

  if (!open) {
    return (
      <button type="button" className="wl-tech-pill" onClick={() => setOpen(true)}>
        Debug
      </button>
    );
  }

  return (
    <aside className="wl-tech" aria-label="Scene diagnostics">
      <div className="wl-tech-head">
        <h2 className="wl-tech-title">Bay Inspector</h2>
        <button
          type="button"
          className="wl-tech-close"
          onClick={() => setOpen(false)}
          aria-label="Hide diagnostics"
        >
          Hide
        </button>
      </div>

      <dl className="wl-tech-grid">
        <div>
          <dt>Backend</dt>
          <dd>{telemetry.backend === 'none' ? 'still' : telemetry.backend}</dd>
        </div>
        <div>
          <dt>FPS / Frame</dt>
          <dd>
            {telemetry.fps} ({telemetry.frameMs.toFixed(1)} ms)
          </dd>
        </div>
        <div>
          <dt>DRS DPR</dt>
          <dd>{telemetry.dpr.toFixed(2)}×</dd>
        </div>
        <div>
          <dt>Draws</dt>
          <dd>
            {telemetry.drawCalls}
            {telemetry.paused ? ' · paused' : ''}
          </dd>
        </div>
      </dl>

      <div className="wl-tech-row">
        <div className="wl-tech-label-row">
          <label htmlFor={hourId}>Time {dayOverride === null ? '(Auto)' : formatHour(hour)}</label>
          {dayOverride !== null && (
            <button type="button" className="wl-tech-btn" onClick={() => onDayOverride(null)}>
              Auto
            </button>
          )}
        </div>
        <input
          id={hourId}
          type="range"
          min={0}
          max={23.5}
          step={0.5}
          value={hour}
          onChange={(e) => {
            const nextH = Number(e.target.value);
            setHour(nextH);
            onDayOverride(hourToDayMix(nextH));
          }}
        />
      </div>

      <div className="wl-tech-row">
        <div className="wl-tech-label-row">
          <label htmlFor={swellId}>Swell {swellOverride === null ? '(Auto)' : `${swellPct}%`}</label>
          {swellOverride !== null && (
            <button type="button" className="wl-tech-btn" onClick={() => onSwellOverride(null)}>
              Auto
            </button>
          )}
        </div>
        <input
          id={swellId}
          type="range"
          min={0}
          max={100}
          step={5}
          value={swellPct}
          onChange={(e) => {
            const nextPct = Number(e.target.value);
            setSwellPct(nextPct);
            onSwellOverride(nextPct / 100);
          }}
        />
      </div>

      {onPulse && (
        <button type="button" className="wl-tech-switch" onClick={onPulse}>
          Pulse Bay
        </button>
      )}

      <button type="button" className="wl-tech-switch" onClick={toggleRenderer}>
        {forceWebGL ? 'Switch to WebGPU' : 'Switch to WebGL 2'}
      </button>
    </aside>
  );
}
