/**
 * Optional, real local D1 runtime acceptance. Uses the Miniflare version pinned
 * by this repo's existing web Cloudflare Vite plugin; no new dependencies,
 * credentials, remote bindings, production access, or AI.
 * pnpm --filter @career-os/worker exec vite build --ssr test/grounded-miniflare.ts --outDir dist --emptyOutDir=false
 * node apps/worker/dist/grounded-miniflare.js
 */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { FakeD1 } from './d1';
import { CLOSING, FACT, SOURCE, seedGrounded, WHY } from './grounded-fixture';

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
        name: 'grounded-fixture',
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
        env: { DB: { type: 'd1', id: 'career-grounded-synthetic', dev: { remote: false } } },
      },
    },
  ],
});
try {
  const db = await mf.getD1Database('DB', 'grounded-fixture');
  // Apply the real repo migrations in the established SQLite fixture, then create
  // that resulting schema in the independent, ephemeral actual D1 binding.
  // Migration *deployment* is not under test; the D1 statements and batches are.
  const schema = new FakeD1().sqlite
    .prepare(
      "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name",
    )
    .all() as { sql: string }[];
  await db.batch(schema.map(({ sql }) => db.prepare(sql)));

  const { worker, picked, other } = await seedGrounded(db);
  const get = () => worker.get(`/api/jobs/${picked}/fit`);
  const first = await get();
  assert.equal(first.status, 200);
  const findings = first.json.brief.findings;
  assert.equal(findings.scoreState, 'matching_inputs');
  assert.equal(findings.evidenceState, 'ready');
  assert.equal(findings.jobId, picked);
  assert.equal(findings.strength.fact.versionId, 'fixture-linux-v1');
  assert.equal(findings.strength.fact.statement, FACT);
  for (const item of [findings.strength, findings.gap]) {
    const { quote, charOffset } = item.posting;
    assert.equal(SOURCE.slice(charOffset, charOffset + quote.length), quote);
  }
  assert.equal((await worker.get(`/api/jobs/${other}/fit`)).json.brief.findings.jobId, other);
  assert.equal((await worker.post(`/api/triage/${picked}`, { action: 'shortlist' })).status, 200);
  const compose = () => worker.post(`/api/jobs/${picked}/draft`, { whyCompany: WHY, closing: CLOSING });
  const saved = await compose();
  assert.equal(saved.status, 200);
  assert(saved.json.text.includes(FACT));
  assert.equal(saved.json.bullets[0].versionId, findings.angle.versionId);
  await db
    .prepare('UPDATE jobs SET jd_text = ? WHERE id = ?')
    .bind('Python experience is a plus.', picked)
    .run();
  const partial = (await get()).json.brief.findings;
  assert.equal(partial.evidenceState, 'partial');
  assert.equal(partial.scoreState, 'stale');
  assert.equal(partial.strength, null);
  assert.equal(partial.angle, null);
  assert.equal(partial.gap.posting.charOffset, 0);
  assert.notEqual((await compose()).status, 200);
  assert.equal((await worker.get(`/api/jobs/${picked}/draft`)).json.id, saved.json.id);
  assert.equal((await worker.get(`/api/jobs/${other}/draft`)).status, 404);
  await db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind('Edited posting entirely.', picked).run();
  const stale = (await get()).json.brief.findings;
  assert.equal(stale.evidenceState, 'stale');
  assert.equal(stale.gap, null);
  assert.equal(stale.strength, null);
  console.log(
    'Actual local D1: verified source offsets, versioned fact, same-ID draft and surviving partial evidence; refusal retains saved draft.',
  );
} finally {
  await mf.dispose();
}
