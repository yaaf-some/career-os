import { describe, expect, it } from 'vitest';
import { REQUIREMENTS_TASK } from '../src/extract/requirements';
import { extractionCost, NEURON_MICRO_USD } from '../src/usage/costs';
import { makeClient } from './api-helpers';
import { FakeD1 } from './d1';

const TODAY = '2026-12-11';

function seed(d1: FakeD1) {
  const audit = d1.sqlite.prepare(
    `INSERT INTO ai_audit (id, task, tier, model, input_tokens, output_tokens, ok, error_code, neurons, created_at)
     VALUES (?, ?, ?, 'm', 0, 0, ?, ?, ?, ?)`,
  );
  // In the window: two answered calls with Neurons, one answered without, two refusals.
  audit.run('a1', REQUIREMENTS_TASK, 'workers-ai', 1, null, 600, '2026-12-11T01:00:00.000Z');
  audit.run('a2', REQUIREMENTS_TASK, 'workers-ai', 0, null, 400, '2026-12-09T10:00:00.000Z');
  audit.run('a3', REQUIREMENTS_TASK, 'workers-ai', 1, null, null, '2026-12-05T00:00:00.000Z');
  audit.run('a4', REQUIREMENTS_TASK, 'workers-ai', 0, '4006', null, '2026-12-10T12:00:00.000Z');
  audit.run('a5', REQUIREMENTS_TASK, 'workers-ai', 0, '4006', null, '2026-12-10T13:00:00.000Z');
  // Outside it: before the window, another task, an operator call.
  audit.run('b1', REQUIREMENTS_TASK, 'workers-ai', 1, null, 9000, '2026-12-04T23:59:59.000Z');
  audit.run('b2', 'other@v1', 'workers-ai', 1, null, 9000, '2026-12-11T02:00:00.000Z');
  audit.run('b3', REQUIREMENTS_TASK, 'operator', 1, null, 9000, '2026-12-11T03:00:00.000Z');

  const job = d1.sqlite.prepare(
    `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status)
     VALUES (?, ?, ?, 'Example Co', 'Engineer', 'ats_board', 'pending_triage')`,
  );
  const run = d1.sqlite.prepare(
    `INSERT INTO extraction_runs (job_id, engine_version, status, model, updated_at) VALUES (?, 2, ?, ?, ?)`,
  );
  const rows: [string, string, string | null, string][] = [
    ['j1', 'complete', '@cf/openai/gpt-oss-120b', '2026-12-11T01:00:01.000Z'],
    ['j2', 'complete', '@cf/openai/gpt-oss-120b', '2026-12-06T00:00:00.000Z'],
    ['j3', 'complete', 'operator:some-model', '2026-12-10T00:00:00.000Z'],
    ['j4', 'ai_failed', '@cf/openai/gpt-oss-120b', '2026-12-10T00:00:00.000Z'],
    ['j5', 'complete', '@cf/openai/gpt-oss-120b', '2026-12-01T00:00:00.000Z'],
  ];
  for (const [id, status, model, at] of rows) {
    job.run(id, `example.test/${id}`, `https://example.test/${id}`);
    run.run(id, status, model, at);
  }
}

describe('extraction cost per posting', () => {
  it('prices the Neurons of the last 7 UTC days and divides by the postings Workers AI finished', async () => {
    const d1 = new FakeD1();
    seed(d1);
    const cost = await extractionCost(d1.asD1(), TODAY);
    expect(cost).toEqual({
      from: '2026-12-05',
      to: TODAY,
      calls: 5,
      refused: 2,
      unreported: 1,
      neurons: 1000,
      outcomes: 2,
      shadowMicroUsd: 1000 * NEURON_MICRO_USD,
      perOutcomeMicroUsd: 5500,
    });
  });

  it('matches the list price: 1,000 Neurons cost $0.011', () => {
    expect(1000 * NEURON_MICRO_USD).toBe(11_000);
  });

  it('gives no cost per posting when nothing was extracted, never a divide by zero', async () => {
    const d1 = new FakeD1();
    const cost = await extractionCost(d1.asD1(), TODAY);
    expect(cost).toMatchObject({
      calls: 0,
      neurons: 0,
      outcomes: 0,
      shadowMicroUsd: 0,
      perOutcomeMicroUsd: null,
    });
  });

  it('is in GET /api/usage with the price it used', async () => {
    const c = await makeClient();
    const { json } = await c.get('/api/usage');
    expect(json.costs).toMatchObject({
      neuronMicroUsd: 11,
      freeNeuronsPerDay: 10000,
      extraction: { calls: 0, outcomes: 0, perOutcomeMicroUsd: null },
    });
  });
});
