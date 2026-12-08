import type { MiddlewareHandler } from 'hono';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Defense in depth against cross-site writes. A cross-site form or `<img>` cannot
 * add a custom header, and a cross-origin `fetch` that does is subject to CORS
 * (which this API never enables). The web client sends this header on every call.
 */
export const requireClientHeader: MiddlewareHandler = async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method) && c.req.header('x-careeros-client') !== 'web') {
    return c.json({ error: 'missing client header', code: 'CSRF_REJECTED' }, 403);
  }
  await next();
};
