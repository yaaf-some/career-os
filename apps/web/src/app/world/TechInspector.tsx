import { useEffect, useId, useRef, useState } from 'react';
import { captureFrameIntervals, type FrameCaptureReport } from './frameCapture';
import {
  DEFAULT_WORLD_TUNING,
  LOOKDEV_PRESETS,
  type LookdevPresetId,
  mergeWorldTuning,
  type WorldTuning,
} from './stage/bay';
import type { SceneTelemetry } from './stage/engine/bridge';

/**
 * CSP-safe lazy developer inspector (`?debug`), replacing `tweakpane` (`style-src 'self'`).
 * Pure React + CSS with >= 44x44 controls, live feel/ocean tuning, camera presets, and
 * one-tap JSON export for committing tuned values to `worldConfig.ts`.
 */

export type TechInspectorProps = {
  telemetry: SceneTelemetry;
  dayOverride: number | null;
  swellOverride: number | null;
  tuning: WorldTuning;
  forceWebGL: boolean;
  onDayOverride: (dayMix: number | null) => void;
  onSwellOverride: (swell: number | null) => void;
  onTuningChange: (next: WorldTuning) => void;
  onApplyPreset?: (presetId: LookdevPresetId) => void;
  onPulse?: () => void;
};

/** Maps hour `[0..24]` to a smooth `dayMix` `[0..1]`. */
function hourToDayMix(hour: number): number {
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
  tuning,
  forceWebGL,
  onDayOverride,
  onSwellOverride,
  onTuningChange,
  onApplyPreset,
  onPulse,
}: TechInspectorProps) {
  const [open, setOpen] = useState(true);
  const [showTuning, setShowTuning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [hour, setHour] = useState(22);
  const [swellPct, setSwellPct] = useState(25);
  const [capturingFrames, setCapturingFrames] = useState(false);
  const [frameReport, setFrameReport] = useState<FrameCaptureReport | null>(null);
  const cancelFrameCapture = useRef<(() => void) | null>(null);
  const hourId = useId();
  const swellId = useId();
  const speedId = useId();
  const accelId = useId();
  const dragId = useId();
  const turnId = useId();
  const fogId = useId();

  useEffect(() => () => cancelFrameCapture.current?.(), []);

  const toggleRenderer = () => {
    const url = new URL(window.location.href);
    if (forceWebGL) {
      url.searchParams.delete('renderer');
    } else {
      url.searchParams.set('renderer', 'webgl');
    }
    window.location.assign(url.toString());
  };

  const copyPresetJson = async () => {
    const payload = JSON.stringify(tuning, null, 2);
    try {
      await navigator.clipboard?.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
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

      <button
        type="button"
        className="wl-tech-switch"
        disabled={!capturingFrames && telemetry.backend === 'none'}
        onClick={(event) => {
          if (cancelFrameCapture.current) {
            cancelFrameCapture.current();
            cancelFrameCapture.current = null;
            setCapturingFrames(false);
            return;
          }

          const stage = event.currentTarget.closest('main.wl');
          setFrameReport(null);
          setCapturingFrames(true);
          cancelFrameCapture.current = captureFrameIntervals(
            () => stage?.getAttribute('data-backend') ?? 'unknown',
            (report) => {
              cancelFrameCapture.current = null;
              setFrameReport(report);
              setCapturingFrames(false);
            },
          );
        }}
      >
        {capturingFrames ? 'Cancel 10-minute frame capture' : 'Start 10-minute frame capture'}
      </button>
      {frameReport && (
        <div className="wl-tech-row">
          <strong>Animation frame intervals · {frameReport.backends.join(' → ')}</strong>
          {(['first', 'last'] as const).map((period) => {
            const stats = frameReport[period];
            return (
              <span key={period}>
                {period === 'first' ? 'First minute' : 'Last minute'}{' '}
                {stats.p50 === null || stats.p95 === null
                  ? '· No intervals'
                  : `· p50 ${stats.p50.toFixed(1)} ms · p95 ${stats.p95.toFixed(1)} ms · ${stats.missed} estimated misses at 30 fps (${stats.samples} samples)`}
              </span>
            );
          })}
          <span>
            Visibility resumes · {frameReport.resumes}
            {frameReport.slowestResumeMs === null
              ? ''
              : ` · ${frameReport.slowestResumeMs.toFixed(1)} ms longest to first callback`}
          </span>
        </div>
      )}

      {onApplyPreset && (
        <div className="wl-tech-presets" role="group" aria-label="Look-dev camera presets">
          {LOOKDEV_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="wl-tech-chip"
              onClick={() => {
                onDayOverride(preset.dayMix);
                onSwellOverride(preset.swell);
                onApplyPreset(preset.id);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}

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

      <button
        type="button"
        className="wl-tech-switch"
        aria-expanded={showTuning}
        onClick={() => setShowTuning((v) => !v)}
      >
        {showTuning ? 'Hide Feel & Ocean Tuning' : 'Feel & Ocean Tuning'}
      </button>

      {showTuning && (
        <div className="wl-tech-tuning">
          <div className="wl-tech-row">
            <div className="wl-tech-label-row">
              <label htmlFor={speedId}>Top speed</label>
              <span>{tuning.boat.topSpeed.toFixed(2)}</span>
            </div>
            <input
              id={speedId}
              type="range"
              min={1.2}
              max={6.5}
              step={0.15}
              value={tuning.boat.topSpeed}
              onChange={(e) =>
                onTuningChange(mergeWorldTuning(tuning, { boat: { topSpeed: Number(e.target.value) } }))
              }
            />
          </div>

          <div className="wl-tech-row">
            <div className="wl-tech-label-row">
              <label htmlFor={accelId}>Accel (heft)</label>
              <span>{tuning.boat.accel.toFixed(1)}</span>
            </div>
            <input
              id={accelId}
              type="range"
              min={0.8}
              max={8.0}
              step={0.2}
              value={tuning.boat.accel}
              onChange={(e) =>
                onTuningChange(mergeWorldTuning(tuning, { boat: { accel: Number(e.target.value) } }))
              }
            />
          </div>

          <div className="wl-tech-row">
            <div className="wl-tech-label-row">
              <label htmlFor={dragId}>Water drag (glide)</label>
              <span>{tuning.boat.drag.toFixed(1)}</span>
            </div>
            <input
              id={dragId}
              type="range"
              min={0.6}
              max={6.0}
              step={0.2}
              value={tuning.boat.drag}
              onChange={(e) =>
                onTuningChange(mergeWorldTuning(tuning, { boat: { drag: Number(e.target.value) } }))
              }
            />
          </div>

          <div className="wl-tech-row">
            <div className="wl-tech-label-row">
              <label htmlFor={turnId}>Turn rate</label>
              <span>{tuning.boat.turnRate.toFixed(1)}</span>
            </div>
            <input
              id={turnId}
              type="range"
              min={1.0}
              max={8.0}
              step={0.2}
              value={tuning.boat.turnRate}
              onChange={(e) =>
                onTuningChange(mergeWorldTuning(tuning, { boat: { turnRate: Number(e.target.value) } }))
              }
            />
          </div>

          <div className="wl-tech-row">
            <div className="wl-tech-label-row">
              <label htmlFor={fogId}>Fog scale</label>
              <span>{tuning.ocean.fogScale.toFixed(2)}×</span>
            </div>
            <input
              id={fogId}
              type="range"
              min={0.3}
              max={2.0}
              step={0.05}
              value={tuning.ocean.fogScale}
              onChange={(e) =>
                onTuningChange(mergeWorldTuning(tuning, { ocean: { fogScale: Number(e.target.value) } }))
              }
            />
          </div>

          <div className="wl-tech-actions">
            <button type="button" className="wl-tech-btn" onClick={() => void copyPresetJson()}>
              {copied ? 'Copied JSON' : 'Copy Preset JSON'}
            </button>
            <button
              type="button"
              className="wl-tech-btn"
              onClick={() => onTuningChange(DEFAULT_WORLD_TUNING)}
            >
              Reset
            </button>
          </div>
        </div>
      )}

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
