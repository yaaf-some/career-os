import { Hono } from 'hono';
import { requireClientHeader } from '../csrf';
import type { AppBindings } from '../env';
import { catchBox } from './catchBox';
import { cv } from './cv';
import { extract } from './extract';
import { facts } from './facts';
import { fit } from './fit';
import { golden } from './golden';
import { intake } from './intake';
import { jobs } from './jobs';
import { operator } from './operator';
import { place } from './place';
import { runs } from './runs';
import { settings } from './settings';
import { sources } from './sources';
import { stepUp } from './stepUp';
import { tailor } from './tailor';
import { today } from './today';
import { tracker } from './tracker';
import { usage } from './usage';
import { week } from './week';

/**
 * Everything under `/api`, built as one chain so its types accumulate. The web app imports
 * `AppType` (as a type, via `app.ts`, from the declarations `pnpm --filter @career-os/worker types`
 * emits) and reads each route's input and response from it with `hc<AppType>` (ADR-039).
 *
 * A new route group is one `.route('/', x)` line here. It needs no owner review: `app.ts` mounts
 * this whole chain behind the Access check, so a route added here cannot be reached without it
 * (`test/route-guard.test.ts` walks every registered route to prove it).
 */
export const apiRoutes = new Hono<AppBindings>()
  .use('*', requireClientHeader)
  .get('/me', (c) => c.json({ user: c.get('user') }))
  .get('/version', (c) => c.json({ commit: c.env.GIT_SHA || 'unknown', environment: c.env.ENVIRONMENT }))
  .route('/', jobs)
  .route('/', catchBox)
  .route('/', intake)
  .route('/', tracker)
  .route('/', sources)
  .route('/', settings)
  .route('/', today)
  .route('/', runs)
  .route('/', extract)
  .route('/', usage)
  .route('/', week)
  .route('/', place)
  .route('/', fit)
  .route('/', facts)
  .route('/', golden)
  .route('/', tailor)
  .route('/', cv)
  .route('/', operator)
  .route('/', stepUp)
  .all('*', (c) => c.json({ error: 'not found', code: 'NOT_FOUND' }, 404));

export type AppType = typeof apiRoutes;
