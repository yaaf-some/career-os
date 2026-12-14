import type { AnimationEvent } from 'react';

/**
 * A faint, hand-drawn fingertip that traces a gesture once, so the gesture is shown and not explained:
 * `swipe` slides sideways across the water and then down (sail, then dive); `note` pushes up and
 * pulls down (keep, let go). It takes no touches and is hidden from assistive tech, which has plain
 * buttons for everything it teaches. `onDone` fires when the tracing ends.
 */
export function GhostFinger({ gesture, onDone }: { gesture: 'swipe' | 'note'; onDone: () => void }) {
  const end = (e: AnimationEvent<HTMLSpanElement>) => {
    if (e.currentTarget === e.target) onDone();
  };
  return (
    <span className="w-ghost" data-gesture={gesture} aria-hidden="true" onAnimationEnd={end}>
      <svg viewBox="0 0 40 52" width="40" height="52" aria-hidden="true">
        {/* A fingertip drawn in a few uneven strokes, the nail marked, and a ring where it touches. */}
        <path d="M11 47 C10 36 9.5 22 10.5 14 C11.4 6.5 17.5 4.8 21.5 7.2 C26 9.8 26.6 17 26.2 25 C26 33 26.4 40 27 47" />
        <path d="M13.4 15.5 C14.6 11.6 19.6 10.6 22.8 13.2" />
        <path d="M11.2 47 C15 48.4 22 48.6 27 47" />
        <circle cx="19" cy="9" r="7.5" className="w-ghost-ring" />
      </svg>
    </span>
  );
}
