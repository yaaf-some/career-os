import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { ACCESS_JWT_HEADER, roleAllows, verifyAccess } from './access';
import type { AppBindings } from './env';
import { HttpError } from './lib/http';
import { apiRoutes } from './routes';
import { securityHeaders } from './security';

/**
 * This file is the Worker's trust boundary and is owner-reviewed (CODEOWNERS, ADR-041): the order
 * of the middleware below decides who gets in. The routes themselves live in `routes/index.ts`,
 * which anyone may change, because everything mounted here sits behind the Access check.
 */
export type { AppType } from './routes';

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
        stepUpAudience: c.env.ACCESS_AUD_STEPUP,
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
    c.set('stepUp', result.stepUp === true);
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
