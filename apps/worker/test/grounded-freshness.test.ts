import { describe, expect, it } from 'vitest';
import { completeStatements, writeSignals } from '../src/extract/run';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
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
