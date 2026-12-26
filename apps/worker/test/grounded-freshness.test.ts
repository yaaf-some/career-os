import { describe, expect, it, vi } from 'vitest';
import { completeStatements, writeSignals } from '../src/extract/run';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import { runScoring } from '../src/scoring/run';
import { CLOSING, FACT, SOURCE, seedGrounded, WHY } from './grounded-fixture';

describe('description write invalidates extraction before fresh analysis', () => {
  it('keeps an identical edit; invalidates all surviving old quotes on a real edited PUT and refuses new draft', async () => {
    const { worker, db, picked } = await seedGrounded();
    const fit = () => worker.get(`/api/jobs/${picked}/fit`);
    const edit = (text: string) => worker.put(`/api/jobs/${picked}/description`, { text });
    expect((await fit()).json.brief.findings.scoreState).toBe('matching_inputs');
    expect((await edit(SOURCE)).status).toBe(200);
    expect((await fit()).json.brief.findings.scoreState).toBe('matching_inputs');
    expect((await worker.post(`/api/triage/${picked}`, { action: 'shortlist' })).status).toBe(200);
    const compose = () => worker.post(`/api/jobs/${picked}/draft`, { whyCompany: WHY, closing: CLOSING });
    const saved = await compose();
    expect(saved.status).toBe(200);
    expect(saved.json.text).toContain(FACT);
    const staleInput = { id: picked, title: 'Platform Engineer', jd_text: SOURCE };
    const changed = SOURCE + ' Must operate production Go services.';
    expect((await edit(changed)).status).toBe(200);
    const stale = (await fit()).json;
    expect(stale.brief.findings).toMatchObject({
      evidenceState: 'stale',
      scoreState: 'stale',
      strength: null,
      angle: null,
    });
    expect(stale.strip).toEqual([]);
    expect((await compose()).json.code).toBe('POSTING_CHANGED');
    expect((await worker.get(`/api/jobs/${picked}/draft`)).json.id).toBe(saved.json.id);
    expect((await writeSignals(db, staleInput)).accepted).toBe(false);
    await db.batch(
      completeStatements(
        db,
        staleInput,
        'stale-model',
        [{ level: 'must', skill: 'Linux', years: null, quote: 'Maintain Linux servers', charOffset: 0 }],
        0,
        0,
      ),
    );
    expect((await fit()).json.brief.findings.strength).toBeNull();
    expect(
      (
        await db
          .prepare('SELECT status FROM extraction_runs WHERE job_id = ? AND engine_version = ?')
          .bind(picked, EXTRACT_ENGINE_VERSION)
          .first()
      )?.status,
    ).toBe('signals');
    // A fresh explicit extraction has a genuinely different new must, with no paid model.
    const fresh = { ...staleInput, jd_text: changed };
    expect((await writeSignals(db, fresh)).accepted).toBe(true);
    await db.batch(
      completeStatements(
        db,
        fresh,
        'synthetic',
        [
          { level: 'must', skill: 'Linux', years: null, quote: 'Maintain Linux servers', charOffset: 0 },
          {
            level: 'must',
            skill: 'Go',
            years: null,
            quote: 'Must operate production Go services',
            charOffset: changed.indexOf('Must operate production Go services'),
          },
        ],
        0,
        0,
      ),
    );
    expect((await fit()).json.brief.findings.gap.posting.skill).toBe('Go');
    await new Promise((r) => setTimeout(r, 5));
    expect((await worker.post('/api/score/run')).status).toBe(200);
    expect((await fit()).json.brief.findings.scoreState).toBe('matching_inputs');
  });
  it('preserves a non-selected years requirement in every strip row; selected fact cannot verify tenure', async () => {
    const { worker, db, picked } = await seedGrounded();
    // One row with years, while the selected Linux strength has no tenure requirement.
    await db
      .prepare('UPDATE job_requirements SET years=10 WHERE job_id=? AND skill=?')
      .bind(picked, 'Terraform')
      .run();
    const fit = (await worker.get(`/api/jobs/${picked}/fit`)).json;
    expect(fit.brief.findings.strength.posting.skill).toBe('Linux');
    expect(fit.brief.findings.strength.yearsUnchecked).toBe(false);
    expect(fit.strip).toContainEqual(
      expect.objectContaining({ skill: 'Terraform', years: 10, coverage: 'covered' }),
    );
  });
});

it('does not commit an old computed score over an interleaved posting edit and fresh extraction', async () => {
  const { worker, db, picked } = await seedGrounded();
  const old = (await worker.get(`/api/jobs/${picked}/fit`)).json;
  const oldCount = worker.db.sqlite
    .prepare('SELECT COUNT(*) AS n FROM fit_results WHERE job_id=?')
    .get(picked);
  const oldScore = worker.db.sqlite.prepare('SELECT fit_score FROM jobs WHERE id=?').get(picked);
  // Select A again, then replace it precisely between scoring read and score write.
  await db
    .prepare('UPDATE extraction_runs SET updated_at=? WHERE job_id=?')
    .bind(new Date(Date.parse(old.fit.createdAt) + 1).toISOString(), picked)
    .run();
  const original = worker.db.batch.bind(worker.db);
  let interleaved = false;
  const spy = vi.spyOn(worker.db, 'batch').mockImplementation(async (statements) => {
    if (!interleaved && statements[0]?.sql.includes('INSERT INTO fit_results')) {
      interleaved = true;
      const text = SOURCE + ' Must operate Go services.';
      expect((await worker.put(`/api/jobs/${picked}/description`, { text })).status).toBe(200);
      const fresh = { id: picked, title: 'Platform Engineer', jd_text: text };
      expect((await writeSignals(db, fresh)).accepted).toBe(true);
      await db.batch(
        completeStatements(
          db,
          fresh,
          'fixture',
          [
            {
              level: 'must',
              skill: 'Go',
              years: null,
              quote: 'Must operate Go services',
              charOffset: text.indexOf('Must operate Go services'),
            },
          ],
          0,
          0,
        ),
      );
    }
    return original(statements);
  });
  try {
    expect(await runScoring({ DB: db }, { jobIds: [picked] })).toMatchObject({ scored: 0, dropped: 0 });
  } finally {
    spy.mockRestore();
  }
  expect(interleaved).toBe(true);
  expect(
    worker.db.sqlite.prepare('SELECT COUNT(*) AS n FROM fit_results WHERE job_id=?').get(picked),
  ).toEqual(oldCount);
  expect(worker.db.sqlite.prepare('SELECT fit_score FROM jobs WHERE id=?').get(picked)).toEqual(oldScore);
  expect((await worker.get(`/api/jobs/${picked}/fit`)).json.brief.findings.scoreState).toBe('stale');
  await new Promise((r) => setTimeout(r, 5));
  expect(await runScoring({ DB: db }, { jobIds: [picked] })).toMatchObject({ scored: 1 });
  expect((await worker.get(`/api/jobs/${picked}/fit`)).json.brief.findings.scoreState).toBe(
    'matching_inputs',
  );
});

it('rejects a concurrent description edit between cover composition read and save, retaining the previous letter', async () => {
  const { worker, picked } = await seedGrounded();
  expect((await worker.post(`/api/triage/${picked}`, { action: 'shortlist' })).status).toBe(200);
  const compose = () => worker.post(`/api/jobs/${picked}/draft`, { whyCompany: WHY, closing: CLOSING });
  const old = await compose();
  expect(old.status).toBe(200);
  const original = worker.db.batch.bind(worker.db);
  let edited = false;
  const spy = vi.spyOn(worker.db, 'batch').mockImplementation(async (statements) => {
    if (!edited && statements[0]?.sql.includes('INSERT INTO tailor_drafts')) {
      edited = true;
      expect(
        (await worker.put(`/api/jobs/${picked}/description`, { text: SOURCE + ' Must operate Go services.' }))
          .status,
      ).toBe(200);
    }
    return original(statements);
  });
  try {
    expect(await compose()).toMatchObject({ status: 409, json: { code: 'POSTING_CHANGED' } });
  } finally {
    spy.mockRestore();
  }
  expect(edited).toBe(true);
  expect((await worker.get(`/api/jobs/${picked}/draft`)).json.id).toBe(old.json.id);
  expect(worker.db.sqlite.prepare('SELECT COUNT(*) n FROM tailor_drafts WHERE job_id=?').get(picked)).toEqual(
    { n: 1 },
  );
});
