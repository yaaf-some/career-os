import type { MiddlewareHandler } from 'hono';
import { CSP } from './csp';

/** Strict, no-inline CSP for the SPA (worker/src/csp.ts); the API only returns JSON. */
export { CSP };

/** Files whose name carries a content hash: Vite's build output and the exported models. */
const HASHED_FILE = /^\/(assets\/[^/]+-[\w-]{8}\.(js|css)|models\/[^/]+\.[0-9a-f]{12}\.glb)$/;

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  // Responses from the assets binding (and from fetch) have immutable headers, so setting one
  // would throw. Rebuild the response with the same body, status and headers so they are mutable.
  c.res = new Response(c.res.body, c.res);
  const h = c.res.headers;
  h.set('Content-Security-Policy', CSP);
  h.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (c.req.path.startsWith('/api/')) h.set('Cache-Control', 'no-store');
  // A hashed name never changes meaning, so the browser may keep it without asking again.
  // `private`: it sits behind Access. A missing file falls back to index.html with a 200
  // (single-page-application), which must never be kept, hence the content-type check.
  else if (
    c.res.status === 200 &&
    HASHED_FILE.test(c.req.path) &&
    !h.get('content-type')?.startsWith('text/html')
  )
    h.set('Cache-Control', 'private, max-age=31536000, immutable');
};
