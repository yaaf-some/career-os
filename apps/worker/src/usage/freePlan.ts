/**
 * The free-plan meter (2026-12-11). Cloudflare's free plan gives each account a daily allowance per
 * product, reset at 00:00 UTC. The Worker's own counters only see what this Worker did; the
 * account's GraphQL analytics see everything on the account, including calls made from a laptop
 * or another session (on 2026-12-10 one such call used 14,998 Neurons, more than the whole day's
 * allowance, and every extraction call after it was refused).
 *
 * `refreshAccountUsage` reads today's account totals when the owner has set the analytics secrets
 * (CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN, a token with Account Analytics Read and nothing else) and
 * stores them in `usage_daily` under `account.<metric>`. `readFreePlan` gives each metric's best
 * known value (the account's when known, else the Worker's own count, else null), and
 * `pausedFor` says whether the background work should wait (docs/runbooks/free-plan.md).
 */
import type { Env } from '../env';

export const FREE_PLAN = [
  { key: 'worker_requests', label: 'Worker requests', limit: 100_000, own: null },
  { key: 'd1_rows_read', label: 'Database rows read', limit: 5_000_000, own: null },
  { key: 'd1_rows_written', label: 'Database rows written', limit: 100_000, own: null },
  // The model step adds each call's reported Neurons to `usage_daily` (`worker/src/extract/run.ts`).
  { key: 'workers_ai_neurons', label: 'AI neurons', limit: 10_000, own: 'ai_neurons' },
] as const;

export type FreePlanKey = (typeof FREE_PLAN)[number]['key'];

/** The `usage_daily` metric holding the account-wide value of a free-plan key. */
export const accountMetric = (key: FreePlanKey) => `account.${key}`;

/**
 * At this share of any allowance below, the scheduled scans, extraction and scoring stop for the
 * rest of the UTC day; pages, the API and inbound mail keep working. AI Neurons are left out:
 * the extraction run has its own Neuron cap and simply stops asking (worker/src/extract/run.ts).
 */
export const PAUSE_AT = 0.8;
const PAUSE_KEYS: readonly FreePlanKey[] = ['worker_requests', 'd1_rows_read', 'd1_rows_written'];

export interface FreePlanEntry {
  key: FreePlanKey;
  label: string;
  limit: number;
  /** Null when nothing counts this metric yet. */
  value: number | null;
  /** Where the value came from: the account's analytics, or this Worker's own count. */
  source: 'account' | 'worker' | null;
  /** Whole percent of the allowance used, or null with no value. */
  percent: number | null;
}

const GRAPHQL_URL = 'https://api.cloudflare.com/client/v4/graphql';

const QUERY = `query FreePlanUsage($accountTag: string!, $day: Date!) {
  viewer { accounts(filter: { accountTag: $accountTag }) {
    workers: workersInvocationsAdaptive(limit: 10000, filter: { date: $day }) { sum { requests } }
    d1: d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date: $day }) { sum { rowsRead rowsWritten } }
    ai: aiInferenceAdaptiveGroups(limit: 10000, filter: { date: $day }) { sum { totalNeurons } }
  } }
}`;

type Groups<T> = { sum?: T }[] | undefined;
interface AccountData {
  workers?: Groups<{ requests?: number }>;
  d1?: Groups<{ rowsRead?: number; rowsWritten?: number }>;
  ai?: Groups<{ totalNeurons?: number }>;
}

const total = <T>(groups: Groups<T>, pick: (s: T) => number | undefined): number =>
  Math.ceil((groups ?? []).reduce((n, g) => n + (g.sum ? Number(pick(g.sum)) || 0 : 0), 0));

/**
 * Today's account-wide totals, or null when the secrets are not set or the read failed. Nothing
 * from the response other than the four sums is kept, and a failure is reported by name only.
 */
export async function fetchAccountUsage(
  env: Pick<Env, 'CF_ACCOUNT_ID' | 'CF_ANALYTICS_TOKEN'>,
  day: string,
  fetcher: typeof fetch = fetch,
): Promise<Record<FreePlanKey, number> | null> {
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) return null;
  let res: Response;
  try {
    res = await fetcher(GRAPHQL_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: QUERY, variables: { accountTag: env.CF_ACCOUNT_ID, day } }),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as {
    data?: { viewer?: { accounts?: AccountData[] } };
    errors?: unknown[];
  } | null;
  const account = body?.data?.viewer?.accounts?.[0];
  if (!account || (Array.isArray(body?.errors) && body.errors.length > 0)) return null;
  return {
    worker_requests: total(account.workers, (s) => s.requests),
    d1_rows_read: total(account.d1, (s) => s.rowsRead),
    d1_rows_written: total(account.d1, (s) => s.rowsWritten),
    workers_ai_neurons: total(account.ai, (s) => s.totalNeurons),
  };
}

/** Reads the account's totals and stores them (each replaces the last read, it is not added). */
export async function refreshAccountUsage(
  env: Env,
  day: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const usage = await fetchAccountUsage(env, day, fetcher);
  if (!usage) return false;
  const db = env.DB;
  await db.batch(
    FREE_PLAN.map((m) =>
      db
        .prepare(
          'INSERT INTO usage_daily (day, metric, value) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET value = excluded.value',
        )
        .bind(day, accountMetric(m.key), Math.max(0, usage[m.key])),
    ),
  );
  return true;
}

/** Each free-plan metric's best known value for the day. */
export async function readFreePlan(db: D1Database, day: string): Promise<FreePlanEntry[]> {
  const { results } = await db
    .prepare('SELECT metric, value FROM usage_daily WHERE day = ?')
    .bind(day)
    .all<{ metric: string; value: number }>();
  const byMetric = new Map(results.map((r) => [r.metric, r.value]));
  return FREE_PLAN.map((m) => {
    const account = byMetric.get(accountMetric(m.key));
    const own = m.own === null ? undefined : (byMetric.get(m.own) ?? 0);
    // The account's figure includes this Worker's own work, but it lags by a few minutes, so the
    // higher of the two is the safer one to show and act on.
    const value = account === undefined ? (own ?? null) : Math.max(account, own ?? 0);
    const source = account !== undefined ? 'account' : own !== undefined ? 'worker' : null;
    return {
      key: m.key,
      label: m.label,
      limit: m.limit,
      value,
      source,
      percent: value === null ? null : Math.floor((value / m.limit) * 100),
    };
  });
}

/** The allowances at or past PAUSE_AT, by key; empty when the background work may run. */
export function pausedFor(entries: FreePlanEntry[]): FreePlanKey[] {
  return entries
    .filter((e) => PAUSE_KEYS.includes(e.key) && e.value !== null && e.value >= e.limit * PAUSE_AT)
    .map((e) => e.key);
}
