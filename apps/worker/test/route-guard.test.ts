import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Env } from '../src/env';
import { AUD, EMAIL, makeIssuer, TEAM } from './helpers';

/**
 * Walks every route the app registers, so a route added anywhere (usually `routes/index.ts`, which
 * needs no owner review) is held to the two rules that matter without anyone reading the diff:
 * nothing answers without the Access assertion, and no `/api` write answers without the client header.
 */
const env: Env = {
  ENVIRONMENT: 'test',
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUD,
  ALLOWED_EMAIL: EMAIL,
  DB: {} as unknown as D1Database,
  ASSETS: { fetch: async () => new Response('spa') } as unknown as Fetcher,
};

/** `/api/jobs/:id/fit` and `/x/:id{[a-z]+}` become real paths; middleware (`*`) is not a route. */
function concrete(path: string): string | null {
  if (path.includes('*')) return null;
  return path.replace(/:[A-Za-z0-9_]+(\{[^}]*\})?\??/g, 'x');
}

function registered(app: ReturnType<typeof createApp>) {
  const seen = new Map<string, { method: string; path: string }>();
  for (const r of app.routes) {
    const path = concrete(r.path);
    if (!path) continue;
    const method = r.method === 'ALL' ? 'GET' : r.method;
    seen.set(`${method} ${path}`, { method, path });
  }
  return [...seen.values()];
}

describe('every registered route', () => {
  it('is found by the walk (so the guards below are not vacuous)', async () => {
    const { getKey } = await makeIssuer();
    const routes = registered(createApp({ getKey })).map((r) => `${r.method} ${r.path}`);
    expect(routes.length).toBeGreaterThan(30);
    expect(routes).toContain('GET /api/place');
    expect(routes).toContain('GET /api/jobs');
    expect(routes).toContain('POST /api/jobs');
    expect(routes).toContain('GET /healthz');
  });

  it('answers 401 without the Access assertion', async () => {
    const { getKey } = await makeIssuer();
    const app = createApp({ getKey });
    const open: string[] = [];
    for (const { method, path } of registered(app)) {
      const res = await app.request(path, { method }, env);
      if (res.status !== 401) open.push(`${method} ${path} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  });

  it('answers 403 to an /api write without the client header, even for the owner', async () => {
    const { getKey, sign } = await makeIssuer();
    const app = createApp({ getKey });
    const assertion = await sign();
    const loose: string[] = [];
    for (const { method, path } of registered(app)) {
      if (!path.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(method)) continue;
      const res = await app.request(path, { method, headers: { 'cf-access-jwt-assertion': assertion } }, env);
      if (res.status !== 403) loose.push(`${method} ${path} -> ${res.status}`);
    }
    expect(loose).toEqual([]);
  });
});
