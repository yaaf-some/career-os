import { describe, expect, it } from 'vitest';
import type { AiBinding } from '../../src/extract/ai';
import { GOLDEN_DAILY_NEURONS, GOLDEN_TASK } from '../../src/extract/golden';
import { makeClient } from '../api-helpers';
import { GOLDEN_POSTINGS } from './golden/postings';

const OPERATOR = 'operator-id.access';

/** A scripted model: replies in order, each reporting `neurons`. */
function fakeAi(replies: unknown[], neurons = 100) {
  const calls: { model: string; input: Record<string, unknown> }[] = [];
  const binding: AiBinding = {
    run: async (model, input) => {
      calls.push({ model, input });
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return { ...((next as object) ?? { response: { requirements: [] } }), usage: { neurons } };
    },
  };
  return { binding, calls };
}

const answer = { response: { requirements: [] } };
const plain = GOLDEN_POSTINGS.filter((p) => !p.guarded).slice(0, 3);
const guarded = GOLDEN_POSTINGS.find((p) => p.guarded);
const body = (postings: { id: string; text: string }[], extra: Record<string, unknown> = {}) => ({
  postings: postings.map(({ id, text }) => ({ id, text })),
  ...extra,
});
const today = () => new Date().toISOString().slice(0, 10);

describe('POST /api/golden/run', () => {
  it('runs the named model through the binding and counts what it spent', async () => {
    const ai = fakeAi([answer, answer, answer]);
    const client = await makeClient({ ai: ai.binding });
    const res = await client.post('/api/golden/run', body(plain, { model: '@cf/google/gemma-4-26b-a4b-it' }));
    expect(res.status).toBe(200);
    expect(res.json.model).toBe('@cf/google/gemma-4-26b-a4b-it');
    expect(res.json.replies.map((r: { id: string }) => r.id)).toEqual(plain.map((p) => p.id));
    expect(res.json.neurons).toBe(300);
    expect(ai.calls.every((c) => c.model === '@cf/google/gemma-4-26b-a4b-it')).toBe(true);
    // Only gpt-oss gets the live reader's effort by default.
    expect(ai.calls[0]?.input.reasoning_effort).toBeUndefined();
    const usage = client.db.sqlite
      .prepare(
        "SELECT metric, value FROM usage_daily WHERE day = ? AND metric IN ('ai_neurons', 'golden_neurons')",
      )
      .all(today()) as { metric: string; value: number }[];
    expect(Object.fromEntries(usage.map((u) => [u.metric, u.value]))).toEqual({
      ai_neurons: 300,
      golden_neurons: 300,
    });
    const audit = client.db.sqlite.prepare('SELECT DISTINCT task FROM ai_audit').all() as { task: string }[];
    expect(audit).toEqual([{ task: GOLDEN_TASK }]);
  });

  it('makes no call for a guarded posting', async () => {
    if (!guarded) throw new Error('the set has a guarded posting');
    const ai = fakeAi([]);
    const client = await makeClient({ ai: ai.binding });
    const res = await client.post('/api/golden/run', body([guarded]));
    expect(res.json.replies).toEqual([{ id: guarded.id, guarded: true }]);
    expect(ai.calls).toHaveLength(0);
  });

  it('stops at the golden share of the day and leaves the rest unrecorded', async () => {
    const ai = fakeAi([answer, answer, answer]);
    const client = await makeClient({ ai: ai.binding });
    client.db.sqlite
      .prepare("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'golden_neurons', ?)")
      .run(today(), GOLDEN_DAILY_NEURONS - 250);
    const res = await client.post('/api/golden/run', body(plain));
    expect(res.json.stopped).toBe('budget');
    expect(res.json.replies).toHaveLength(1);
    expect(ai.calls).toHaveLength(1);
  });

  it('refuses a model outside the list and more postings than a batch', async () => {
    const client = await makeClient({ ai: fakeAi([]).binding });
    expect((await client.post('/api/golden/run', body(plain, { model: '@cf/zai-org/glm-5.3' }))).status).toBe(
      400,
    );
    const six = GOLDEN_POSTINGS.slice(0, 6);
    expect((await client.post('/api/golden/run', body(six))).status).toBe(400);
  });

  it('is the owner’s only: the operator token cannot run it', async () => {
    const ai = fakeAi([answer]);
    const client = await makeClient({
      ai: ai.binding,
      serviceClients: JSON.stringify({ [OPERATOR]: 'operator' }),
    });
    const res = await client.asService(OPERATOR, 'POST', '/api/golden/run', body(plain.slice(0, 1)));
    expect(res.status).toBe(403);
    expect(ai.calls).toHaveLength(0);
  });
});
