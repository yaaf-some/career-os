import { Hono } from 'hono';
import { readCredentialsCheck } from '../credentials/run';
import type { AppBindings } from '../env';
import { nowIso } from '../lib/http';
import { extractionCost, FREE_NEURONS_PER_DAY, NEURON_MICRO_USD } from '../usage/costs';
import { PAUSE_AT, pausedFor, readFreePlan } from '../usage/freePlan';

/**
 * The free-plan meter (src/usage/freePlan.ts). A metric's `value` stays null until something counts
 * it: the web shows "not counted yet" and draws no bar for it. Nothing here is a guess: a number
 * appears only when `usage_daily` or `ai_audit` holds it. With the analytics secrets set, the values
 * are the whole account's (`source: 'account'`), which includes work done outside this Worker;
 * without them, only the AI Neurons this Worker's own calls reported (`source: 'worker'`).
 * `GET /usage` is today's counts (UTC day), read only. Board requests are outbound fetches, not
 * Worker requests.
 */
export const usage = new Hono<AppBindings>().get('/usage', async (c) => {
  const db = c.env.DB;
  const day = nowIso().slice(0, 10);

  const freePlan = await readFreePlan(db, day);
  const counts = await db
    .prepare("SELECT metric, value FROM usage_daily WHERE day = ? AND metric NOT LIKE 'account.%'")
    .bind(day)
    .all<{ metric: string; value: number }>();
  const byMetric = new Map(counts.results.map((r) => [r.metric, r.value]));

  const policies = await db
    .prepare("SELECT provider, daily_cap AS dailyCap FROM source_policy WHERE board = '' ORDER BY provider")
    .all<{ provider: string; dailyCap: number | null }>();

  const audit = await db
    .prepare(
      `SELECT count(*) AS calls, coalesce(sum(input_tokens + output_tokens), 0) AS tokens,
              coalesce(sum(error_code IS NOT NULL), 0) AS refused
       FROM ai_audit WHERE substr(created_at, 1, 10) = ?`,
    )
    .bind(day)
    .first<{ calls: number; tokens: number; refused: number }>();

  const extraction = await extractionCost(db, day);

  return c.json({
    day,
    // A metric nothing counts stays null; a counted one is 0 until something is used.
    freePlan,
    // The background work waits while any of these is at or past `pauseAt` of its allowance.
    pauseAt: PAUSE_AT,
    pausedFor: pausedFor(freePlan),
    boards: policies.results.map((p) => ({
      provider: p.provider,
      requests: byMetric.get(`fetch.${p.provider}`) ?? 0,
      dailyCap: p.dailyCap,
    })),
    scans: { rowsWritten: byMetric.get('rows_written') ?? 0 },
    // `refused`: calls Cloudflare turned away without an answer, today.
    ai: { calls: audit?.calls ?? 0, tokens: audit?.tokens ?? 0, refused: audit?.refused ?? 0 },
    // What the last 7 days of extraction would cost at list price, nothing of it charged on the
    // free plan (src/usage/costs.ts, docs/costs.md).
    costs: {
      neuronMicroUsd: NEURON_MICRO_USD,
      freeNeuronsPerDay: FREE_NEURONS_PER_DAY,
      extraction,
    },
    // The daily key check's lines (src/credentials/run.ts): empty when every key is fine.
    credentials: await readCredentialsCheck(db, new Date()),
  });
});
