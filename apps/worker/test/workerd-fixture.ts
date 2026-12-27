/** Optional standalone workerd acceptance Worker. Never use as a production entry point. */
import { createLocalJWKSet, type JWK } from 'jose';
import { verifyAccess } from '../src/access';
import { createApp } from '../src/app';
import type { Env } from '../src/env';
import { seedGroundedRoutes } from './grounded-fixture-core';

const authConfig = {
  teamDomain: 'example-team.cloudflareaccess.com',
  audience: 'test-aud-tag',
  allowedEmail: 'you@example.com',
};
type FixtureEnv = { DB: D1Database; LAB_PUBLIC_JWK: string; LAB_MIGRATIONS: string };
type Migration = { file: string; sha256: string; statements: string[] };
let pending: { released: boolean; reached: boolean } | null = null;
let batchChanges: number[] | null = null;
let reached = false;
let outboundAttempts = 0;
// This synthetic acceptance has no external operations. Fail closed if an app path tries one.
globalThis.fetch = async () => {
  outboundAttempts++;
  throw Error('external fetch prohibited in synthetic acceptance');
};

function guardedDb(db: D1Database) {
  const tags = new WeakMap<D1PreparedStatement, { sql: string; raw: D1PreparedStatement }>();
  function tag(sql: string, raw: D1PreparedStatement): D1PreparedStatement {
    const wrap = new Proxy(raw, {
      get(target, key) {
        if (key === 'bind') return (...values: unknown[]) => tag(sql, target.bind(...values));
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    tags.set(wrap, { sql, raw });
    return wrap;
  }
  return new Proxy(db, {
    get(target, key) {
      if (key === 'prepare') return (sql: string) => tag(sql, target.prepare(sql));
      if (key === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          const entries = statements.map((s) => {
            const entry = tags.get(s);
            if (!entry) throw Error('untagged statement');
            return entry;
          });
          const pause = pending;
          if (pause && !pause.reached && entries[0]?.sql.includes('INSERT INTO tailor_drafts')) {
            pause.reached = reached = true;
            // No Deferred Promise crosses requests/IO contexts. These timers belong to this request.
            try {
              for (let i = 0; !pause.released; i++) {
                if (i >= 3000) throw Error('fixture release watchdog');
                await new Promise<void>((resolve) => setTimeout(resolve, 5));
              }
              const result = await target.batch(entries.map((e) => e.raw));
              batchChanges = result.map((row) => row.meta.changes);
              return result;
            } finally {
              pending = null;
            }
          }
          return target.batch(entries.map((e) => e.raw));
        };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
const json = (body: unknown, status = 200) => Response.json(body, { status });
export default {
  async fetch(request: Request, env: FixtureEnv, ctx: ExecutionContext) {
    const getKey = createLocalJWKSet({ keys: [JSON.parse(env.LAB_PUBLIC_JWK) as JWK] });
    const app = createApp({ getKey });
    const db = env.DB;
    const appEnv: Env = {
      ENVIRONMENT: 'test',
      ACCESS_TEAM_DOMAIN: authConfig.teamDomain,
      ACCESS_AUD: authConfig.audience,
      ALLOWED_EMAIL: authConfig.allowedEmail,
      DB: guardedDb(db),
      ASSETS: { fetch: async () => new Response('synthetic-spa') } as unknown as Fetcher,
    };
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/_fixture/')) return app.fetch(request, appEnv, ctx);
    const token = request.headers.get('cf-access-jwt-assertion');
    const auth = await verifyAccess(token ?? undefined, authConfig, getKey);
    if (!auth.ok || request.headers.get('x-careeros-client') !== 'web')
      return json({ error: 'synthetic auth required' }, 403);
    try {
      if (path === '/_fixture/init' && request.method === 'POST') {
        const applied = [];
        for (const m of JSON.parse(env.LAB_MIGRATIONS) as Migration[]) {
          const result = await db.batch(m.statements.map((sql) => db.prepare(sql)));
          applied.push({ file: m.file, sha256: m.sha256, statements: result.length });
        }
        return json({ applied });
      }
      if (path === '/_fixture/seed' && request.method === 'POST') {
        const invoke = async (method: string, url: string, body: unknown) => {
          const response = await app.fetch(
            new Request(`http://synthetic.invalid${url}`, {
              method,
              headers: {
                'cf-access-jwt-assertion': token ?? '',
                'x-careeros-client': 'web',
                'content-type': 'application/json',
              },
              body: JSON.stringify(body),
            }),
            appEnv,
            ctx,
          );
          return { status: response.status, json: await response.json<{ job?: { id: string } }>() };
        };
        return json(
          await seedGroundedRoutes(db, {
            post: (url, body = {}) => invoke('POST', url, body),
            put: (url, body) => invoke('PUT', url, body),
          }),
        );
      }
      if (path === '/_fixture/pause' && request.method === 'POST') {
        if (pending) return json({ error: 'already paused' }, 409);
        reached = false;
        batchChanges = null;
        pending = { reached: false, released: false };
        return json({ armed: true });
      }
      if (path === '/_fixture/barrier' && request.method === 'GET')
        return json({ armed: !!pending, reached, batchChanges });
      if (path === '/_fixture/release' && request.method === 'POST') {
        if (!pending?.reached) return json({ error: 'not reached' }, 409);
        pending.released = true;
        return json({ released: true });
      }
      if (path === '/_fixture/state' && request.method === 'GET') {
        const q = async (sql: string) => (await db.prepare(sql).all()).results;
        return json({
          schema: await q(
            "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name",
          ),
          drafts: await q(
            'SELECT id,job_id,status,superseded,text,record_json FROM tailor_drafts ORDER BY rowid',
          ),
          audit: await q('SELECT id,actor,action,target,detail_json FROM audit_log ORDER BY rowid'),
          ai: await q('SELECT COUNT(*) AS count FROM ai_audit'),
          outboundAttempts,
        });
      }
      return json({ error: 'not found' }, 404);
    } catch (error) {
      return json({ error: String(error) }, 500);
    }
  },
};
