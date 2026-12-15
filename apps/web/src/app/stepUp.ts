/**
 * The passkey re-check (ADR-029 part 2, #459). The check is a top-level navigation to
 * `/api/step-up/check`, because Access answers a lapsed session with its own sign-in page, which a
 * `fetch` cannot show. The Worker sends the app back to `/?step-up=passed` or `/?step-up=not-asked`.
 */
export const STEP_UP_CHECK_PATH = '/api/step-up/check';
export const STEP_UP_PARAM = 'step-up';

export type StepUpResult = 'passed' | 'not-asked';

/** The result the Worker sent the app back with, if any. Pure, so a discarded render loses nothing. */
export function stepUpLanded(): StepUpResult | null {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get(STEP_UP_PARAM);
  return v === 'passed' || v === 'not-asked' ? v : null;
}

/** Takes the result off the address, so a reload does not show it again. */
export function clearStepUp(): void {
  const q = new URLSearchParams(window.location.search);
  if (!q.has(STEP_UP_PARAM)) return;
  q.delete(STEP_UP_PARAM);
  const rest = q.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${rest ? `?${rest}` : ''}`,
  );
}

/** Leaves the app for the check. Its own function, so tests can watch it. */
export function startStepUpCheck(): void {
  window.location.assign(STEP_UP_CHECK_PATH);
}
