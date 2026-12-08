import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { ACCESS_JWT_HEADER, verifyAccess } from './access';
import type { AppBindings } from './env';
import { securityHeaders } from './security';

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
        allowedEmail: c.env.ALLOWED_EMAIL,
      },
      options.getKey,
    );
    if (!result.ok) {
      console.warn(JSON.stringify({ event: 'access_denied', status: result.status, reason: result.reason }));
      return c.json({ error: result.reason }, result.status);
    }
    c.set('user', result.email);
    await next();
  });

  app.get('/healthz', (c) => c.json({ status: 'ok', environment: c.env.ENVIRONMENT }));

  app.get('/readyz', async (c) => {
    try {
      await c.env.DB.prepare('SELECT 1').first();
      return c.json({ status: 'ready' });
    } catch (err) {
      console.error(JSON.stringify({ event: 'readyz_failed', message: String(err) }));
      return c.json({ status: 'unavailable' }, 503);
    }
  });

  app.get('/api/me', (c) => c.json({ user: c.get('user') }));

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

  // Anything else is the SPA / static assets.
  app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

  app.onError((err, c) => {
    console.error(JSON.stringify({ event: 'unhandled', message: String(err) }));
    return c.json({ error: 'internal error' }, 500);
  });

  return app;
}
