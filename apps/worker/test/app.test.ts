import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import type { Env } from '../src/env';
import { AUD, EMAIL, makeIssuer, TEAM } from './helpers';

function env(overrides: Partial<Env> = {}): Env {
  return {
    ENVIRONMENT: 'test',
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ALLOWED_EMAIL: EMAIL,
    DB: { prepare: () => ({ first: async () => ({ 1: 1 }) }) } as unknown as D1Database,
    ASSETS: {
      fetch: async () => new Response('<html>spa</html>', { headers: { 'content-type': 'text/html' } }),
    } as unknown as Fetcher,
    ...overrides,
  };
}

async function setup() {
  const { getKey, sign } = await makeIssuer();
  const app = createApp({ getKey });
  const authed = async (path: string, e: Env = env()) =>
    app.request(path, { headers: { 'cf-access-jwt-assertion': await sign() } }, e);
  return { app, authed, sign };
}

describe('worker app', () => {
  it('lets the browser keep hashed files, never the HTML fallback or unhashed ones', async () => {
    const { authed } = await setup();
    const serving = (type: string) =>
      env({
        ASSETS: {
          fetch: async () =>
            new Response('x', {
              headers: { 'content-type': type, 'cache-control': 'public, max-age=0, must-revalidate' },
            }),
        } as unknown as Fetcher,
      });
    const cache = async (path: string, type: string) =>
      (await authed(path, serving(type))).headers.get('cache-control');
    const kept = 'private, max-age=31536000, immutable';
    expect(await cache('/assets/index-CJa5hvgh.js', 'text/javascript')).toBe(kept);
    expect(await cache('/models/trawler.a6241a624324.glb', 'model/gltf-binary')).toBe(kept);
    for (const [path, type] of [
      ['/assets/gone-AAAAAAAA.js', 'text/html'],
      ['/textures/wear.png', 'image/png'],
      ['/', 'text/html'],
    ] as const)
      expect(await cache(path, type)).toBe('public, max-age=0, must-revalidate');
  });

  it('rejects every route without an assertion, assets included', async () => {
    const { app } = await setup();
    for (const path of ['/', '/healthz', '/api/me', '/assets/app.js']) {
      expect((await app.request(path, {}, env())).status).toBe(401);
    }
  });

  it('keeps a service token inside its scope', async () => {
    const { app, sign } = await setup();
    const e = env({ SERVICE_CLIENTS: JSON.stringify({ 'w.access': 'widget', 'o.access': 'operator' }) });
    const as = async (cn: string, path: string, method = 'GET') =>
      (
        await app.request(
          path,
          {
            method,
            headers: {
              'cf-access-jwt-assertion': await sign({ email: undefined, common_name: cn }),
              'x-careeros-client': 'web',
            },
          },
          e,
        )
      ).status;
    expect(await as('w.access', '/healthz')).toBe(200);
    expect(await as('w.access', '/')).toBe(403);
    expect(await as('w.access', '/api/me')).toBe(403);
    expect(await as('o.access', '/api/me')).toBe(200);
    expect(await as('o.access', '/api/sources/scan', 'POST')).toBe(403);
    expect(await as('o.access', '/assets/app.js')).toBe(403);
    expect(await as('stranger.access', '/healthz')).toBe(403);
  });

  it("lets Deploy's health token read /healthz and nothing else", async () => {
    const { app, sign } = await setup();
    const e = env({ SERVICE_CLIENTS: JSON.stringify({ 'h.access': 'health' }), GIT_SHA: 'abc123def456' });
    const as = async (path: string, method = 'GET') =>
      app.request(
        path,
        {
          method,
          headers: {
            'cf-access-jwt-assertion': await sign({ email: undefined, common_name: 'h.access' }),
            'x-careeros-client': 'web',
          },
        },
        e,
      );
    const health = await as('/healthz');
    expect(health.status).toBe(200);
    expect(((await health.json()) as { commit: string }).commit).toBe('abc123def456');
    for (const path of ['/', '/api/me', '/api/today', '/api/version', '/assets/app.js'])
      expect((await as(path)).status).toBe(403);
    expect((await as('/api/operator/jobs', 'POST')).status).toBe(403);
  });

  it('fails closed (503) when Access config is missing', async () => {
    const { app, sign } = await setup();
    const res = await app.request(
      '/healthz',
      { headers: { 'cf-access-jwt-assertion': await sign() } },
      env({ ACCESS_AUD: '' }),
    );
    expect(res.status).toBe(503);
  });

  it('serves health, identity and the SPA to the owner', async () => {
    const { authed } = await setup();
    expect(await (await authed('/healthz')).json()).toEqual({
      status: 'ok',
      service: 'career-os',
      version: 'workers',
      environment: 'test',
      commit: 'unknown',
    });
    expect(await (await authed('/api/me')).json()).toEqual({ user: EMAIL });
    expect(await (await authed('/api/version')).json()).toEqual({ commit: 'unknown', environment: 'test' });
    expect(await (await authed('/api/version', env({ GIT_SHA: 'abc123def456' }))).json()).toEqual({
      commit: 'abc123def456',
      environment: 'test',
    });
    expect(await (await authed('/jobs/123')).text()).toContain('spa');
  });

  it('adds security headers even when the assets binding returns locked (immutable) headers', async () => {
    // Real ASSETS responses have immutable headers; Response.redirect() does too.
    const locked = {
      fetch: async () => Response.redirect('https://example.com/elsewhere', 302),
    } as unknown as Fetcher;
    const { authed } = await setup();
    const res = await authed('/', env({ ASSETS: locked }));
    expect(res.status).toBe(302);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('unknown /api routes are JSON 404s, never the SPA', async () => {
    const { authed } = await setup();
    const res = await authed('/api/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('readyz reports 503 when D1 is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { authed } = await setup();
    const db = {
      prepare: () => ({
        first: async () => {
          throw new Error('boom');
        },
      }),
    } as unknown as D1Database;
    expect((await authed('/readyz', env({ DB: db }))).status).toBe(503);
  });

  it('sets security headers, and no-store on the API', async () => {
    const { authed } = await setup();
    const res = await authed('/api/me');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('allows no inline script or style and no eval', async () => {
    const { authed } = await setup();
    const csp = (await authed('/')).headers.get('content-security-policy') ?? '';
    expect(csp).not.toContain('unsafe-inline');
    // `'wasm-unsafe-eval'` (Wasm compilation only, ADR-051) is allowed; `'unsafe-eval'` never.
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'none'");
  });
});
