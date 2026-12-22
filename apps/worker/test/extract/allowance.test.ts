/** The shared Neuron allowance (#550): a call is held before it is made, and settled after. */

import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/env';
import type { AiBinding } from '../../src/extract/ai';
import { reserveNeurons, settleStatements } from '../../src/extract/allowance';
import { runGolden } from '../../src/extract/golden';
import { runExtraction } from '../../src/extract/run';
import { FakeD1 } from '../d1';
import { PLATFORM_POSTING } from './fixtures';

const today = () => new Date().toISOString().slice(0, 10);

const used = (d1: FakeD1, metric: string, value: number, day = today()) =>
  d1.prepare('INSERT INTO usage_daily (day, metric, value) VALUES (?, ?, ?)').bind(day, metric, value).run();

const holds = (d1: FakeD1) => d1.sqlite.prepare('SELECT count(*) AS n FROM ai_holds').get() as { n: number };

const neurons = (d1: FakeD1, metric = 'ai_neurons') =>
  (
    d1.sqlite.prepare('SELECT value FROM usage_daily WHERE day = ? AND metric = ?').get(today(), metric) as
      | { value: number }
      | undefined
  )?.value ?? 0;

describe('reserveNeurons', () => {
  it('admits one of two calls when the day has room for one', async () => {
    const d1 = new FakeD1();
    await used(d1, 'ai_neurons', 7_800);
    const db = d1.asD1();
    const got = await Promise.all([
      reserveNeurons(db, today(), 'extract'),
      reserveNeurons(db, today(), 'golden'),
    ]);
    expect(got.filter(Boolean)).toHaveLength(1);
  });

  it('counts the account’s total when it is the higher, and starts afresh the next UTC day', async () => {
    const d1 = new FakeD1();
    await used(d1, 'ai_neurons', 100, '2026-12-01');
    await used(d1, 'account.workers_ai_neurons', 7_900, '2026-12-01');
    expect(await reserveNeurons(d1.asD1(), '2026-12-01', 'extract')).toBeNull();
    expect(await reserveNeurons(d1.asD1(), '2026-12-02', 'extract')).not.toBeNull();
  });

  it.each([
    ['a reported cost', { neurons: 111.4, errorCode: null }, 0, 112],
    ['a refused call', { neurons: null, errorCode: '4006' }, 0, 0],
    ['no reported cost', { neurons: null, errorCode: null }, 1, 0],
    ['a timeout', { neurons: null, errorCode: '3046' }, 1, 0],
    ['an error with no code', { neurons: null, errorCode: 'unknown' }, 1, 0],
  ])('settles %s', async (_name, call, open, spent) => {
    const d1 = new FakeD1();
    const db = d1.asD1();
    const hold = await reserveNeurons(db, today(), 'extract');
    if (!hold) throw new Error('an empty day has room');
    const statements = settleStatements(db, hold, call);
    if (statements.length) await db.batch(statements);
    expect(holds(d1).n).toBe(open);
    expect(neurons(d1)).toBe(spent);
  });
});

describe('a golden run while the extraction Cron is waiting on the model', () => {
  it('does not take the room the Cron’s call holds', async () => {
    const d1 = new FakeD1();
    await used(d1, 'ai_neurons', 7_800);
    await d1
      .prepare(
        `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, created_at, updated_at)
         VALUES ('p1', 'k-p1', 'https://career.example.com/jobs/p1', 'Example Cloud', 'Platform Engineer', 'manual', 'pending_triage', ?, ?, ?)`,
      )
      .bind(PLATFORM_POSTING, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
      .run();
    let calls = 0;
    let golden: Awaited<ReturnType<typeof runGolden>> | undefined;
    const ai: AiBinding = {
      run: async () => {
        calls++;
        golden ??= await runGolden(d1.asD1(), ai, [{ id: 'g1', text: PLATFORM_POSTING }], {
          model: '@cf/openai/gpt-oss-120b',
        });
        return { response: { requirements: [] }, usage: { neurons: 100 } };
      },
    };

    await runExtraction({ DB: d1.asD1(), AI: ai } as unknown as Env);

    expect(calls).toBe(1);
    expect(golden).toMatchObject({ stopped: 'budget', replies: [] });
    expect(neurons(d1)).toBe(7_900);
    expect(holds(d1).n).toBe(0);
  });
});
