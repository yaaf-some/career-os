/**
 * Optional, real local D1 runtime acceptance. Uses the Miniflare version pinned
 * by this repo's existing web Cloudflare Vite plugin; no new dependencies,
 * credentials, remote bindings, production access, or AI.
 * pnpm --filter @career-os/worker exec vite build --ssr test/catch-box-miniflare.ts --outDir dist --emptyOutDir=false
 * node apps/worker/dist/catch-box-miniflare.js
 */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { makeClient } from './api-helpers';
import { FakeD1 } from './d1';

const pluginRequire = createRequire(
  realpathSync(new URL('../../web/node_modules/@cloudflare/vite-plugin/package.json', import.meta.url)),
);
const { Miniflare } = (await import(pathToFileURL(pluginRequire.resolve('miniflare')).href)) as {
  Miniflare: new (
    options: object,
  ) => {
    getD1Database: (name: string, workerName?: string) => Promise<D1Database>;
    dispose: () => Promise<void>;
  };
};
const mf = new Miniflare({
  workers: [
    {
      config: {
        name: 'catch-fixture',
        compatibilityDate: '2026-12-01',
        manifest: {
          mainModule: 'fixture.js',
          modules: {
            'fixture.js': {
              type: 'esm',
              contents: "export default {fetch() { return new Response('local-only') }}",
            },
          },
        },
        env: { DB: { type: 'd1', id: 'career-catch-synthetic', dev: { remote: false } } },
      },
    },
  ],
});
try {
  const db = await mf.getD1Database('DB', 'catch-fixture');
  // Apply the real repo migrations in the established SQLite fixture, then create
  // that resulting schema in the independent, ephemeral actual D1 binding.
  // Migration *deployment* is not under test; the D1 statements and batches are.
  const schema = new FakeD1().sqlite
    .prepare(
      "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name",
    )
    .all() as { sql: string }[];
  await db.batch(schema.map(({ sql }) => db.prepare(sql)));

  const c = await makeClient({ database: db });
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const result = await c.post('/api/jobs', {
      url: `https://example.com/local-d1-${i}`,
      title: 'Platform Engineer',
      company: `Fixture Harbour ${i}`,
      addAnyway: true,
    });
    assert.equal(result.status, 201);
    const id: string = result.json.job.id;
    await db.prepare('UPDATE jobs SET fit_score = 91 WHERE id = ?').bind(id).run();
    ids.push(id);
  }
  const stow = async (id: string, request = crypto.randomUUID(), generation?: number) => {
    generation ??= (await c.get(`/api/catch-box/${id}/intent`)).json.generation ?? 0;
    return c.post(`/api/catch-box/${id}`, { request, generation });
  };
  const read = async () => (await c.get('/api/catch-box')).json;
  const resolve = (id: string, occurrence: string, action: 'shortlist' | 'skip') =>
    c.post(`/api/catch-box/${id}/resolve`, { occurrence, action });

  const results = await Promise.all(ids.map((id) => stow(id)));
  assert.equal(results.filter((r) => r.status === 200).length, 4);
  assert.equal(results.filter((r) => r.status === 409).length, 1);
  const initial = await read();
  assert.equal(new Set(initial.ids).size, 4);
  const fifth = ids.find((id) => !initial.ids.includes(id));
  assert.ok(fifth);
  const oldGen = (await c.get(`/api/catch-box/${fifth}/intent`)).json.generation;
  const delayed = crypto.randomUUID();
  assert.equal((await stow(fifth, delayed, oldGen)).json.code, 'CATCH_BOX_FULL');
  const first = initial.catches[0] as { jobId: string; occurrence: string };
  const alias = crypto.randomUUID();
  assert.deepEqual((await stow(first.jobId, alias)).json, initial);

  const resolves = await Promise.all([
    resolve(first.jobId, first.occurrence, 'shortlist'),
    resolve(first.jobId, first.occurrence, 'skip'),
  ]);
  assert.deepEqual(resolves.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await stow(fifth)).status, 200);
  const fifthHold = (await read()).catches.find((row: { jobId: string }) => row.jobId === fifth);
  assert.equal((await resolve(fifth, fifthHold.occurrence, 'skip')).status, 200);
  assert.equal((await c.post(`/api/triage/${fifth}`, { action: 'restore' })).status, 200);
  assert.equal((await stow(fifth, delayed, oldGen)).json.code, 'CATCH_GENERATION_CHANGED');
  const winner = resolves[0]?.status === 200 ? 'shortlist' : 'skip';
  const loser = winner === 'shortlist' ? 'skip' : 'shortlist';
  await c.post(`/api/triage/${first.jobId}`, { action: 'restore' });
  assert.equal((await stow(first.jobId, first.occurrence)).status, 409);
  assert.equal((await stow(first.jobId, alias)).status, 409);
  assert.equal((await stow(first.jobId)).status, 200);
  const fresh = (await read()).catches.find((r: { jobId: string }) => r.jobId === first.jobId);
  assert.notEqual(fresh.occurrence, first.occurrence);
  assert.equal((await resolve(first.jobId, first.occurrence, loser)).status, 409);
  assert.equal((await resolve(first.jobId, first.occurrence, winner)).status, 200);
  assert.deepEqual(
    (await read()).catches.find((r: { jobId: string }) => r.jobId === first.jobId),
    fresh,
  );
  assert.equal((await c.get(`/api/jobs/${first.jobId}`)).json.job.triageStatus, 'pending_triage');

  // Failure after the update must roll the other writes back with it.
  await db
    .prepare(
      "CREATE TRIGGER fixture_fail BEFORE INSERT ON applications BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
    )
    .run();
  assert.equal((await resolve(first.jobId, fresh.occurrence, 'shortlist')).status, 500);
  assert.deepEqual(
    (await read()).catches.find((r: { jobId: string }) => r.jobId === first.jobId),
    fresh,
  );
  assert.equal((await c.get(`/api/jobs/${first.jobId}`)).json.job.triageStatus, 'pending_triage');
  await db.prepare('DROP TRIGGER fixture_fail').run();
  assert.equal((await resolve(first.jobId, fresh.occurrence, 'shortlist')).status, 200);
  assert.equal((await read()).ids.length, 3);
  const owner = (await read()).catches[0];
  await db.prepare('UPDATE jobs SET fit_score=10 WHERE id=?').bind(owner.jobId).run();
  assert.ok((await read()).ids.includes(owner.jobId));
  assert.equal((await c.post(`/api/jobs/${owner.jobId}/remove`, {})).status, 200);
  assert.ok(!(await read()).ids.includes(owner.jobId));
  assert.equal((await c.post(`/api/jobs/${owner.jobId}/unremove`, {})).status, 200);
  assert.equal((await stow(owner.jobId, owner.occurrence)).status, 409);
  const direct = (await read()).catches[0];
  assert.equal((await c.post(`/api/triage/${direct.jobId}`, { action: 'skip' })).status, 200);
  assert.ok(!(await read()).ids.includes(direct.jobId));
  assert.equal((await c.post(`/api/triage/${direct.jobId}`, { action: 'restore' })).status, 200);
  assert.equal((await stow(direct.jobId, direct.occurrence)).status, 409);
  console.log(
    'Local Miniflare D1: capacity, concurrent resolution, exact receipt, re-stow, alias, score drop, owner removal/restore, ordinary triage/restore and rollback passed.',
  );
} finally {
  await mf.dispose();
}
