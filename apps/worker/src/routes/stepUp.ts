/**
 * The passkey step-up test path (ADR-029 part 2, issue #459). Before any owner change asks for a
 * fresh passkey, one harmless path proves the design on the real site: Access puts its step-up app
 * (`career-os-step-up`, `infra/step_up.tf`) in front of `/api/step-up`, asks for the passkey when
 * its 5-minute session has lapsed, and the Worker sees the step-up app's assertion (`stepUp`).
 *
 * The app opens it as a top-level navigation, so it answers with a redirect back to the app, which
 * shows the result: `passed` when the request came through the step-up app, `not-asked` when it did
 * not (the path-scoped app did not match, or the Worker has no step-up audience yet). Owner only
 * (`access.ts`). It changes nothing.
 */
import { Hono } from 'hono';
import type { AppBindings } from '../env';

export const STEP_UP_RESULT_PARAM = 'step-up';

export const stepUp = new Hono<AppBindings>().get('/step-up/check', (c) => {
  const result = c.get('stepUp') ? 'passed' : 'not-asked';
  console.log(JSON.stringify({ event: 'step_up_check', result }));
  return c.redirect(`/?${STEP_UP_RESULT_PARAM}=${result}`, 302);
});
