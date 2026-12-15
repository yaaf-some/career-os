import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Duration of the slow crossfade between places when Reduce Motion is set
 * (`docs/design/waterline-grill.md` round 5): fade out, switch cleanly, fade in.
 */
export const XFADE_MS = 960;

export type CrossfadePhase = 'idle' | 'out' | 'in';

/**
 * Crossfades places under `prefers-reduced-motion: reduce`: pure opacity over ~1 s with zero
 * slide or zoom. When motion is allowed it calls `onSwitch` immediately so glides/springs run.
 */
export function usePlaceCrossfade(reduce: boolean) {
  const [phase, setPhase] = useState<CrossfadePhase>('idle');
  const timers = useRef<number[]>([]);

  const clear = useCallback(() => {
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
  }, []);

  useEffect(() => clear, [clear]);

  const transition = useCallback(
    (onSwitch: () => void) => {
      clear();
      if (!reduce) {
        onSwitch();
        setPhase('idle');
        return;
      }
      const half = Math.round(XFADE_MS / 2);
      setPhase('out');
      timers.current.push(
        window.setTimeout(() => {
          onSwitch();
          setPhase('in');
          timers.current.push(window.setTimeout(() => setPhase('idle'), half));
        }, half),
      );
    },
    [clear, reduce],
  );

  return { phase, transition };
}
