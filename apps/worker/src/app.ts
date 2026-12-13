import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { ACCESS_JWT_HEADER, roleAllows, verifyAccess } from './access';
import { requireClientHeader } from './csrf';
import type { AppBindings } from './env';
import { HttpError } from './lib/http';
import { cv } from './routes/cv';
import { extract } from './routes/extract';
import { facts } from './routes/facts';
import { fit } from './routes/fit';
import { intake } from './routes/intake';
import { jobs } from './routes/jobs';
import { operator } from './routes/operator';
import { place } from './routes/place';
import { runs } from './routes/runs';
import { settings } from './routes/settings';
import { sources } from './routes/sources';
import { tailor } from './routes/tailor';
import { today } from './routes/today';
import { tracker } from './routes/tracker';
import { usage } from './routes/usage';
import { week } from './routes/week';
import { securityHeaders } from './security';

/**
 * Everything under `/api`, built as one chain so its types accumulate. The web app imports
 * `AppType` (as a type, from the declarations `pnpm --filter @career-os/worker types` emits)
 * and reads each route's input and response from it with `hc<AppType>` (ADR-039).
 */
const apiRoutes = new Hono<AppBindings>()
  .use('*', requireClientHeader)
  .get('/me', (c) => c.json({ user: c.get('user') }))
  .get('/version', (c) => c.json({ commit: c.env.GIT_SHA || 'unknown', environment: c.env.ENVIRONMENT }))
  .route('/', jobs)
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
  .route('/', tailor)
  .route('/', cv)
  .route('/', operator)
  .all('*', (c) => c.json({ error: 'not found', code: 'NOT_FOUND' }, 404));

export type AppType = typeof apiRoutes;

export interface AppOptions {
  /** Test seam: replaces the remote Access JWKS. */
  getKey?: JWTVerifyGetKey;
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono<AppBindings>();

  app.use('*', securityHeaders);

  // Every request, assets included, must carry a valid Access assertion for the owner.
  app.use('*', async (c, next) => {
    const result = await verifyAccess(
      c.req.header(ACCESS_JWT_HEADER),
      {
        teamDomain: c.env.ACCESS_TEAM_DOMAIN,
        audience: c.env.ACCESS_AUD,
        releaseAudience: c.env.ACCESS_AUD_RELEASE,
        allowedEmail: c.env.ALLOWED_EMAIL,
        serviceClients: c.env.SERVICE_CLIENTS,
      },
      options.getKey,
    );
    if (!result.ok) {
      console.warn(JSON.stringify({ event: 'access_denied', status: result.status, reason: result.reason }));
      return c.json({ error: result.reason }, result.status);
    }
    if (!roleAllows(result.role, c.req.method, c.req.path)) {
      console.warn(
        JSON.stringify({
          event: 'access_denied',
          status: 403,
          reason: 'outside token scope',
          role: result.role,
        }),
      );
      return c.json({ error: 'not allowed for this token', code: 'FORBIDDEN' }, 403);
    }
    c.set('user', result.user);
    await next();
  });

  app.get('/healthz', (c) =>
    c.json({
      status: 'ok',
      service: 'career-os',
      version: 'workers',
      environment: c.env.ENVIRONMENT,
      commit: c.env.GIT_SHA || 'unknown',
    }),
  );

  app.get('/readyz', async (c) => {
    try {
      await c.env.DB.prepare('SELECT 1').first();
      return c.json({ status: 'ready' });
    } catch (err) {
      console.error(JSON.stringify({ event: 'readyz_failed', message: String(err) }));
      return c.json({ status: 'unavailable' }, 503);
    }
  });

  app.route('/api', apiRoutes);

  // Anything else is the SPA / static assets.
  app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ ...err.detail, error: err.message, code: err.code }, err.status);
    }
    console.error(JSON.stringify({ event: 'unhandled', message: String(err) }));
    return c.json({ error: 'internal error', code: 'INTERNAL' }, 500);
  });

  return app;
}
