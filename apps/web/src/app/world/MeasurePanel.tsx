import { useEffect, useRef, useState } from 'react';
import {
  formatMeasureReport,
  MEASURE_STEPS,
  type MeasureProgress,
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
};

/** The `?measure` speed test: one tap runs every switch in turn, then offers the numbers to copy. */
export default function MeasurePanel({ getScene, live, still }: Props) {
  const [open, setOpen] = useState(true);
  const [fullScale, setFullScale] = useState(false);
  const [progress, setProgress] = useState<MeasureProgress | null>(null);
  const [report, setReport] = useState('');
  const [message, setMessage] = useState('');
  const cancelRef = useRef<(() => void) | null>(null);
  const getSceneRef = useRef(getScene);
  getSceneRef.current = getScene;

  const finish = useRef((note: string) => {
    cancelRef.current?.();
    cancelRef.current = null;
    getSceneRef.current()?.setMeasure(null);
    setProgress(null);
    setMessage(note);
  }).current;

  useEffect(() => {
    if (!live && cancelRef.current) finish('The 3D scene stopped, so the run did too.');
  }, [live, finish]);
  useEffect(
    () => () => {
      cancelRef.current?.();
      if (cancelRef.current) getSceneRef.current()?.setMeasure(null);
    },
    [],
  );

  const start = () => {
    const scene = getScene();
    if (!scene) return;
    scene.setAutoTarget(null);
    setReport('');
    setMessage('');
    let context = '';
    const quick = new URLSearchParams(window.location.search).get('measure') === 'quick';
    cancelRef.current = runMeasure({
      timing: quick ? QUICK_TIMING : undefined,
      apply: (off) => {
        scene.setMeasure({ off, fullScale });
        context ||= scene.measureContext();
      },
      supports: (off) => scene.measureSupports(off),
      onProgress: setProgress,
      onDone: (rows) => {
        setReport(formatMeasureReport(rows, context));
        finish('Done.');
      },
      onHidden: () => finish('Stopped: the page was hidden. Keep it open until the run ends.'),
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
          <button type="button" className="wl-tech-btn" onClick={() => finish('Stopped.')}>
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
        seconds of frames.
      </p>
      <label className="wl-measure-check">
        <input type="checkbox" checked={fullScale} onChange={(e) => setFullScale(e.target.checked)} />
        Draw at full screen resolution. Try this if every row reads the same.
      </label>
      <button type="button" className="wl-tech-btn" disabled={blocked !== ''} onClick={start}>
        {report ? 'Run again' : 'Start'}
      </button>
      {blocked || message ? <p role="status">{blocked || message}</p> : null}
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
