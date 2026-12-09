import { Hono } from 'hono';
import { nowIso } from '../lib/http';
import type { AppBindings } from '../env';

/**
 * The free-plan limits (Cloudflare's free allocation, per UTC day). `value` stays null until the
 * Worker counts that metric: the web shows "not counted yet" and draws no bar for it. Nothing here
 * is a guess: a number appears only when `usage_daily` or `ai_audit` holds it.
 */
const FREE_PLAN = [
  { key: 'worker_requests', label: 'Worker requests', limit: 100_000 },
  { key: 'd1_rows_read', label: 'Database rows read', limit: 5_000_000 },
  { key: 'd1_rows_written', label: 'Database rows written', limit: 100_000 },
  { key: 'workers_ai_neurons', label: 'AI neurons', limit: 10_000 },
] as const;

export const usage = new Hono<AppBindings>();

/** Today's counts (UTC day), read only. Board requests are outbound fetches, not Worker requests. */
usage.get('/usage', async (c) => {
  const db = c.env.DB;
  const day = nowIso().slice(0, 10);

  const counts = await db
    .prepare('SELECT metric, value FROM usage_daily WHERE day = ?')
    .bind(day)
    .all<{ metric: string; value: number }>();
  const byMetric = new Map(counts.results.map((r) => [r.metric, r.value]));

  const policies = await db
    .prepare("SELECT provider, daily_cap AS dailyCap FROM source_policy WHERE board = '' ORDER BY provider")
    .all<{ provider: string; dailyCap: number | null }>();

  const audit = await db
    .prepare(
      `SELECT count(*) AS calls, coalesce(sum(input_tokens + output_tokens), 0) AS tokens
       FROM ai_audit WHERE substr(created_at, 1, 10) = ?`,
    )
    .bind(day)
    .first<{ calls: number; tokens: number }>();

  return c.json({
    day,
    // Every free-plan metric is null: the Worker does not count any of them yet.
    freePlan: FREE_PLAN.map((m) => ({ key: m.key, label: m.label, limit: m.limit, value: null })),
    boards: policies.results.map((p) => ({
      provider: p.provider,
      requests: byMetric.get(`fetch.${p.provider}`) ?? 0,
      dailyCap: p.dailyCap,
    })),
    scans: { rowsWritten: byMetric.get('rows_written') ?? 0 },
    ai: { calls: audit?.calls ?? 0, tokens: audit?.tokens ?? 0 },
  });
});
