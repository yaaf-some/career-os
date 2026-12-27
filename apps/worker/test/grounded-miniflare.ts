/**
 * Real local D1 runtime acceptance (required in Worker CI). Uses the Miniflare version pinned
 * by this repo's existing web Cloudflare Vite plugin; no new dependencies,
 * credentials, remote bindings, production access, or AI.
 * (cd apps/worker && ../web/node_modules/.bin/vite build --ssr test/grounded-miniflare.ts --outDir dist --emptyOutDir=false && node dist/grounded-miniflare.js)
 */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { FakeD1 } from './d1';
import { CLOSING, FACT, SOURCE, seedGrounded, WHY } from './grounded-fixture';

// Tag prepared statements only to locate a precise write boundary. Every
// statement sent to D1 is the original binding's statement, unchanged.
function writeBarrier(real: D1Database) {
  const tags = new WeakMap<D1PreparedStatement, { sql: string; raw: D1PreparedStatement }>();
  let nextPause: {
    sql: string;
    reached: () => void;
    wait: Promise<void>;
    failed: (error: unknown) => void;
  } | null = null;
  function tagged(sql: string, raw: D1PreparedStatement): D1PreparedStatement {
    const wrapped = new Proxy(raw, {
      get(target, key) {
        if (key === 'bind') return (...values: unknown[]) => tagged(sql, target.bind(...values));
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    tags.set(wrapped, { sql, raw });
    return wrapped;
  }
  const database = new Proxy(real, {
    get(target, key) {
      if (key === 'prepare') return (sql: string) => tagged(sql, target.prepare(sql));
      if (key === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          const batch = statements.map((statement) => {
            const entry = tags.get(statement);
            assert(entry, 'unexpected untagged D1 statement');
            return entry;
          });
          if (nextPause && batch[0]?.sql.includes(nextPause.sql)) {
            const pause = nextPause;
            nextPause = null;
            pause.reached();
            await pause.wait;
            try {
              return await target.batch(batch.map(({ raw }) => raw));
            } catch (error) {
              pause.failed(error);
              throw error;
            }
          }
          return target.batch(batch.map(({ raw }) => raw));
        };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  function pauseNextWrite(sql: string) {
    assert.equal(nextPause, null);
    let reached!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    let failure: unknown;
    nextPause = { sql, reached, wait, failed: (error) => (failure = error) };
    return { entered, release, failure: () => failure };
  }
  return { database, pauseNextWrite };
}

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

  const { database, pauseNextWrite } = writeBarrier(db);
  const { worker, picked, other } = await seedGrounded(database);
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

  // Unlike the completed-edit check below, a fresh compose has already read
  // and checked its evidence here. Pause precisely before its D1 write. Retire
  // the cited fact through the authenticated production route, then release
  // the unchanged real D1 batch. No wall time or mock DB determines ordering.
  const draftRows = async () =>
    (
      await db
        .prepare(
          'SELECT id, status, superseded, text, record_json FROM tailor_drafts WHERE job_id=? ORDER BY rowid',
        )
        .bind(picked)
        .all()
    ).results;
  const composeReceipts = async () =>
    (
      await db
        .prepare(
          "SELECT id, detail_json FROM audit_log WHERE target=? AND action='tailor.compose' ORDER BY rowid",
        )
        .bind(picked)
        .all()
    ).results;
  const beforeDrafts = await draftRows();
  const beforeReceipts = await composeReceipts();
  assert.equal(beforeDrafts.length, 1);
  assert.equal(beforeReceipts.length, 1);

  const pause = pauseNextWrite('INSERT INTO tailor_drafts');
  const pending = compose();
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let refused: Awaited<ReturnType<typeof compose>>;
  try {
    // Timeout is only a watchdog for a broken test; the promises enforce the interleaving.
    await Promise.race([
      pause.entered,
      pending.then(() => {
        throw new Error('composition returned before the guarded batch');
      }),
      new Promise<never>((_, reject) => {
        watchdog = setTimeout(() => reject(new Error('composition did not reach the write boundary')), 15000);
      }),
    ]);
    assert.deepEqual(await draftRows(), beforeDrafts);
    assert.deepEqual(await composeReceipts(), beforeReceipts);
    const retired = await worker.post('/api/facts/fixture-linux/retire', {
      reason: 'Synthetic interleaved fact retirement',
    });
    assert.equal(retired.status, 200);
    assert.equal(retired.json.version, 2);
    assert.equal(retired.json.retired, true);
    assert.deepEqual(
      await db
        .prepare('SELECT version, retired FROM facts_current WHERE fact_id=?')
        .bind('fixture-linux')
        .first(),
      { version: 2, retired: 1 },
    );
  } finally {
    if (watchdog) clearTimeout(watchdog);
    pause.release();
    refused = await pending;
  }

  const afterDrafts = await draftRows();
  const afterReceipts = await composeReceipts();
  const current = await worker.get(`/api/jobs/${picked}/draft`);
  console.log(
    'Actual D1 retirement during guarded compose:',
    JSON.stringify({
      status: refused.status,
      code: refused.json.code ?? null,
      draftRowsBefore: beforeDrafts.length,
      draftRowsAfter: afterDrafts.length,
      receiptsBefore: beforeReceipts.length,
      receiptsAfter: afterReceipts.length,
      previousDraftStillCurrent: current.json.id === saved.json.id,
    }),
  );
  assert.equal(refused.status, 409);
  assert.equal(refused.json.code, 'POSTING_CHANGED');
  assert.deepEqual(afterDrafts, beforeDrafts);
  assert.deepEqual(afterReceipts, beforeReceipts);
  assert.deepEqual(current.json, saved.json);

  // A newly computed draft can use the surviving supported fact. Only this
  // guarded insertion may supersede the old document and append its receipt.
  const fresh = await compose();
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.json.id, saved.json.id);
  assert(!fresh.json.text.includes(FACT));
  assert.deepEqual(
    fresh.json.bullets.map((bullet: { versionId: string }) => bullet.versionId),
    ['fixture-tf-v1'],
  );
  assert.equal((await draftRows()).length, 2);
  assert.equal((await composeReceipts()).length, 2);
  assert.equal(
    (await db.prepare('SELECT superseded FROM tailor_drafts WHERE id=?').bind(saved.json.id).first())
      ?.superseded,
    1,
  );
  console.log('Actual D1 fresh compose: surviving fixture-tf-v1 only; one new draft and compose receipt.');
  // Restore a matching-input score before demonstrating that an edit makes
  // it stale; otherwise the retirement above would already explain staleness.
  assert.equal((await worker.post('/api/score/run')).status, 200);
  assert.equal((await get()).json.brief.findings.scoreState, 'matching_inputs');
  const edited = `${SOURCE} Must operate Go services.`;
  assert.equal((await worker.put(`/api/jobs/${picked}/description`, { text: edited })).status, 200);
  const stale = (await get()).json.brief.findings;
  assert.equal(stale.evidenceState, 'stale');
  assert.equal(stale.scoreState, 'stale');
  assert.equal(stale.strength, null);
  assert.equal(stale.angle, null);
  assert.equal(stale.gap, null);
  assert.equal((await compose()).status, 409);
  assert.equal((await worker.get(`/api/jobs/${picked}/draft`)).json.id, fresh.json.id);
  assert.equal((await worker.get(`/api/jobs/${other}/draft`)).status, 404);
  console.log(
    'Actual local D1: verified source offsets, versioned fact, same-ID draft and edited source retaining all old quotes invalidates analysis; refusal retains saved draft.',
  );

  // A second real Add can win the canonical-key race after the first Add has
  // completed duplicate lookup. The losing batch rolls back; handle that
  // same job exactly like an ordinary duplicate without losing pasted text.
  async function raceIntake(url: string, supplied: string, existing?: string, unrelatedFailure = false) {
    const pause = pauseNextWrite('INSERT INTO jobs');
    const pending = worker.post('/api/jobs', { url, description: supplied });
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let winner: Awaited<typeof pending>;
    let duplicate: Awaited<typeof pending>;
    try {
      await Promise.race([
        pause.entered,
        pending.then(() => {
          throw new Error('intake returned before its insert batch');
        }),
        new Promise<never>((_, reject) => {
          watchdog = setTimeout(() => reject(new Error('intake did not reach insert boundary')), 15000);
        }),
      ]);
      winner = await worker.post('/api/jobs', { url, ...(existing ? { description: existing } : {}) });
      assert.equal(winner.status, 201);
      assert.equal(winner.json.job.description, existing ?? null);
      if (unrelatedFailure) {
        // A different genuine D1 constraint failure must not be reported as
        // a successful duplicate merely because the canonical row now exists.
        await db
          .prepare(`CREATE TRIGGER fixture_intake_abort BEFORE INSERT ON jobs
          WHEN NEW.url = 'https://example.com/jobs/race-other-error'
          BEGIN SELECT RAISE(ABORT, 'fixture unrelated insert failure'); END`)
          .run();
      }
    } finally {
      if (watchdog) clearTimeout(watchdog);
      pause.release();
      duplicate = await pending;
    }
    const id = winner.json.job.id;
    if (unrelatedFailure) {
      await db.prepare('DROP TRIGGER fixture_intake_abort').run();
      assert.match(String(pause.failure()), /fixture unrelated insert failure/);
      assert.equal(duplicate.status, 500);
      assert.equal((await worker.get(`/api/jobs/${id}`)).json.job.description, existing ?? null);
      console.log('Actual D1 unrelated insert failure propagated; winning row unchanged.');
      return;
    }
    assert.match(String(pause.failure()), /UNIQUE constraint failed: jobs\.canonical_key/);
    console.log('Real D1 canonical-key constraint:', String(pause.failure()));
    const rows = (await db.prepare('SELECT id, jd_text FROM jobs WHERE url=?').bind(url).all()).results;
    const events = await db
      .prepare("SELECT count(*) AS n FROM job_events WHERE job_id=? AND kind='created'")
      .bind(id)
      .first<{ n: number }>();
    const receipts = await db
      .prepare("SELECT count(*) AS n FROM audit_log WHERE target=? AND action='job.create'")
      .bind(id)
      .first<{ n: number }>();
    console.log(
      'Actual D1 duplicate intake race:',
      JSON.stringify({
        status: duplicate.status,
        descriptionResult: duplicate.json.descriptionResult,
        sameId: duplicate.json.job.id === id,
        descriptionPreserved: duplicate.json.job.description === (existing ?? supplied),
        jobs: rows.length,
        createdEvents: events?.n,
        createReceipts: receipts?.n,
      }),
    );
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.json.duplicate, true);
    assert.equal(duplicate.json.job.id, id);
    assert.equal(duplicate.json.descriptionResult, existing ? 'kept_existing' : 'saved');
    assert.equal(duplicate.json.job.description, existing ?? supplied);
    assert.deepEqual(rows, [{ id, jd_text: existing ?? supplied }]);
    assert.equal(events?.n, 1);
    assert.equal(receipts?.n, 1);
  }
  await raceIntake('https://example.com/jobs/race-empty', 'Synthetic pasted posting text');
  await raceIntake(
    'https://example.com/jobs/race-existing',
    'Synthetic losing posting text',
    'Synthetic original posting text',
  );
  await raceIntake('https://example.com/jobs/race-other-error', 'Synthetic losing text', undefined, true);
} finally {
  await mf.dispose();
}
