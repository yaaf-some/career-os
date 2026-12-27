import { useEffect, useRef, useState } from 'react';
import {
  formatMeasureFailure,
  formatMeasureReport,
  MEASURE_STEPS,
  type MeasureFailure,
  type MeasureProgress,
  type MeasureRow,
  QUICK_TIMING,
  runMeasure,
} from './measure';
import type { BoatScene } from './stage/boatScene';

type Props = {
  getScene: () => BoatScene | null;
  /** The 3D scene is drawing. */
  live: boolean;
  /** Reduce Motion holds one frame, so there is nothing to time. */
  still: boolean;
  rendererLosses?: number;
};

/** The `?measure` speed test: one tap runs every switch in turn, then offers the numbers to copy. */
export default function MeasurePanel({ getScene, live, still, rendererLosses = 0 }: Props) {
  const [open, setOpen] = useState(true);
  const [fullScale, setFullScale] = useState(false);
  const [progress, setProgress] = useState<MeasureProgress | null>(null);
  const [report, setReport] = useState('');
  const [message, setMessage] = useState('');
  type ActiveRun = {
    scene: BoatScene;
    context: string;
    quick: boolean;
    losses: number;
    control: ReturnType<typeof runMeasure> | null;
  };
  const runRef = useRef<ActiveRun | null>(null);
  const getSceneRef = useRef(getScene);
  getSceneRef.current = getScene;

  const finish = useRef((run: ActiveRun, rows: MeasureRow[], failure?: MeasureFailure) => {
    if (runRef.current !== run) return;
    runRef.current = null;
    run.control?.cancel();
    try {
      // A replacement scene must never inherit the previous run's switches.
      if (getSceneRef.current() === run.scene && !failure?.reason.includes('GPU device/context lost'))
        run.scene.setMeasure(null);
    } catch (error) {
      const reason = `Could not restore scene: ${error instanceof Error ? error.message : String(error)}`;
      failure = failure
        ? { ...failure, reason: `${failure.reason}; ${reason}` }
        : { step: MEASURE_STEPS.length - 1, phase: 'applying', reason, rows, renderReturns: 0 };
    }
    setProgress(null);
    const context =
      (run.context || 'Renderer context unavailable') + (run.quick ? ' · QUICK test, not a benchmark' : '');
    setReport(failure ? formatMeasureFailure(failure, context) : formatMeasureReport(rows, context));
    setMessage(
      failure ? `Stopped: ${failure.reason}. Incomplete run.` : 'Done. Not a presentation benchmark.',
    );
  }).current;

  useEffect(() => {
    const run = runRef.current;
    if (!run) return;
    if (rendererLosses > run.losses) run.control?.abort('GPU device/context lost');
    else if (!live) run.control?.abort('The 3D scene stopped');
  }, [live, rendererLosses]);
  useEffect(
    () => () => {
      const run = runRef.current;
      runRef.current = null;
      if (!run) return;
      run.control?.cancel();
      try {
        if (getSceneRef.current() === run.scene) run.scene.setMeasure(null);
      } catch {
        // The component is gone; never restore another scene's switches.
      }
    },
    [],
  );

  const start = () => {
    const scene = getScene();
    if (!scene || runRef.current) return;
    setReport('');
    setMessage('');
    const quick = new URLSearchParams(window.location.search).get('measure') === 'quick';
    const run: ActiveRun = { scene, context: '', quick, losses: rendererLosses, control: null };
    runRef.current = run;
    run.control = runMeasure({
      timing: quick ? QUICK_TIMING : undefined,
      apply: (off) => {
        if (!run.context) scene.setAutoTarget(null);
        scene.setMeasure({ off, fullScale });
        run.context ||= scene.measureContext();
      },
      supports: (off) => scene.measureSupports(off),
      readFrame: () => {
        const count = scene.measureFrameCount();
        if (getSceneRef.current() !== scene) throw new Error('Renderer replaced');
        if (run.context && scene.measureContext() !== run.context)
          throw new Error('Renderer configuration changed (pipeline, scale or viewport)');
        return count;
      },
      readCanvas: () => ({
        requested: scene.measureRequestedCanvas(),
        applied: scene.measureAppliedCanvas(),
      }),
      onProgress: setProgress,
      onDone: (rows) => finish(run, rows),
      onFailure: (failure) => finish(run, failure.rows, failure),
    });
  };

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(report);
      setMessage('Copied.');
    } catch {
      setMessage('Could not copy. Select the text above instead.');
    }
  };

  if (progress) {
    return (
      <div className="wl-measure-block">
        <section className="wl-tech wl-measure" aria-label="Speed test running">
          <p className="wl-tech-title" role="status">
            Step {progress.step + 1} of {MEASURE_STEPS.length}: {MEASURE_STEPS[progress.step]?.label}
          </p>
          <p>
            {progress.settling ? 'Settling' : `Timing, ${progress.secondsLeft} s left`}. Leave the screen
            alone.
          </p>
          <button
            type="button"
            className="wl-tech-btn"
            onClick={() => runRef.current?.control?.abort('Stopped by player')}
          >
            Stop
          </button>
        </section>
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" className="wl-tech-pill" onClick={() => setOpen(true)}>
        Speed test
      </button>
    );
  }

  const blocked = still
    ? 'Turn off Reduce Motion, then reload: a still picture cannot be timed.'
    : live
      ? ''
      : 'Waiting for the 3D scene.';

  return (
    <section className="wl-tech wl-measure" aria-label="Speed test">
      <div className="wl-tech-head">
        <h2 className="wl-tech-title">Speed test</h2>
        <button type="button" className="wl-tech-close" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <p>
        {MEASURE_STEPS.length} steps, about 3½ minutes. Each turns one part of the scene off and times 20
        seconds of renderer returns, not displayed GPU frames.
      </p>
      <label className="wl-measure-check">
        <input type="checkbox" checked={fullScale} onChange={(e) => setFullScale(e.target.checked)} />
        Draw at full screen resolution. Try this if every row reads the same.
      </label>
      <button type="button" className="wl-tech-btn" disabled={blocked !== ''} onClick={start}>
        {report ? 'Run again' : 'Start'}
      </button>
      {message || blocked ? <p role="status">{message || blocked}</p> : null}
      {report ? (
        <>
          <pre className="wl-measure-report">{report}</pre>
          <button type="button" className="wl-tech-btn" onClick={() => void copy()}>
            Copy
          </button>
        </>
      ) : null}
    </section>
  );
}
