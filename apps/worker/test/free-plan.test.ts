import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { fetchAccountUsage, pausedFor, readFreePlan, refreshAccountUsage } from '../src/usage/freePlan';
import { FakeD1 } from './d1';

const DAY = '2026-12-10';
const secrets = { CF_ACCOUNT_ID: 'acct-placeholder', CF_ANALYTICS_TOKEN: 'token-placeholder' };

/** A GraphQL answer shaped like Cloudflare's, as read on 2026-12-10 (figures rounded). */
const answer = {
  data: {
    viewer: {
      accounts: [
        {
          workers: [{ sum: { requests: 638 } }],
          d1: [{ sum: { rowsRead: 98667, rowsWritten: 6602 } }],
          ai: [{ sum: { totalNeurons: 18755.37 } }],
        },
      ],
    },
  },
  errors: null,
};

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe('the free-plan meter', () => {
  it('reads nothing without both secrets', async () => {
    const { fetcher, calls } = fakeFetch(200, answer);
    expect(await fetchAccountUsage({ CF_ACCOUNT_ID: 'acct-placeholder' }, DAY, fetcher)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("sums today's account totals and sends the day and account as variables", async () => {
    const { fetcher, calls } = fakeFetch(200, answer);
    expect(await fetchAccountUsage(secrets, DAY, fetcher)).toEqual({
      worker_requests: 638,
      d1_rows_read: 98667,
      d1_rows_written: 6602,
      workers_ai_neurons: 18756,
    });
    const sent = JSON.parse(String(calls[0]?.init.body));
    expect(sent.variables).toEqual({ accountTag: 'acct-placeholder', day: DAY });
    expect((calls[0]?.init.headers as Record<string, string> | undefined)?.authorization).toBe(
      'Bearer token-placeholder',
    );
  });

  it('a refused or broken answer is no answer, never zeros', async () => {
    expect(
      await fetchAccountUsage(secrets, DAY, fakeFetch(403, { errors: [{ code: 10000 }] }).fetcher),
    ).toBeNull();
    expect(
      await fetchAccountUsage(
        secrets,
        DAY,
        fakeFetch(200, { data: null, errors: [{ message: 'x' }] }).fetcher,
      ),
    ).toBeNull();
    const throwing = (async () => {
      throw new Error('network');
    }) as unknown as typeof fetch;
    expect(await fetchAccountUsage(secrets, DAY, throwing)).toBeNull();
  });

  it('stores each total in place of the last read, and the meter then prefers it', async () => {
    const d1 = new FakeD1();
    const env = { DB: d1.asD1(), ...secrets } as unknown as Env;
    await d1
      .prepare("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'ai_neurons', 619)")
      .bind(DAY)
      .run();

    expect(await refreshAccountUsage(env, DAY, fakeFetch(200, answer).fetcher)).toBe(true);
    expect(await refreshAccountUsage(env, DAY, fakeFetch(200, answer).fetcher)).toBe(true);
    const plan = await readFreePlan(d1.asD1(), DAY);
    expect(plan.map((m) => [m.key, m.value, m.source])).toEqual([
      ['worker_requests', 638, 'account'],
      ['d1_rows_read', 98667, 'account'],
      ['d1_rows_written', 6602, 'account'],
      ['workers_ai_neurons', 18756, 'account'],
    ]);
    expect(pausedFor(plan)).toEqual([]);
  });

  it('pauses at 80% of Worker requests or D1 rows, never for Neurons alone', () => {
    const entry = (key: string, limit: number, value: number | null) =>
      ({
        key,
        label: key,
        limit,
        value,
        source: value === null ? null : 'account',
        percent: null,
      }) as Parameters<typeof pausedFor>[0][number];
    expect(
      pausedFor([
        entry('worker_requests', 100_000, 80_000),
        entry('d1_rows_read', 5_000_000, 3_999_999),
        entry('d1_rows_written', 100_000, null),
        entry('workers_ai_neurons', 10_000, 50_000),
      ]),
    ).toEqual(['worker_requests']);
  });
});
