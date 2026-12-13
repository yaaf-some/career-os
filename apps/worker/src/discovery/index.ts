/**
 * The discovery entry points. The Worker's `scheduled` handler calls `runDiscoveryTick`;
 * the "Scan now" route calls `requestScan`. Both go through the same queue (ADR-025 5a).
 */
import type { Env } from '../env';
import type { Fetcher } from './client';
import type { FeedSecrets } from './feeds';
import { processBoardTask, type TaskOutcome } from './process';
import { claimTasks, type EnqueueOptions, enqueueScans } from './queue';

/** Once a day, enqueue every due source. Must match the first `triggers.scheduled` entry in apps/web/cloudflare.config.ts. */
export const DAILY_CRON = '0 6 * * *';
/** Every 15 minutes, process one claimed task. Must match the second `triggers.scheduled` entry in apps/web/cloudflare.config.ts. */
export const FREQUENT_CRON = '*/15 * * * *';

/** A source counts as due when it has not been scanned in the last 23 hours. */
const DUE_WINDOW_MS = 23 * 60 * 60 * 1000;
/** "Scan now" tasks run ahead of the daily ones. */
const SCAN_NOW_PRIORITY = 10;

const defaultFetcher: Fetcher = (url, init) => fetch(url, init);

/**
 * One scheduled invocation: on the daily cron, enqueue the due sources; then claim and
 * process one task. One task per tick keeps the invocation inside the D1 query budget
 * and the 10 ms CPU rule (ADR-025 5c).
 */
export async function runDiscoveryTick(
  env: Pick<Env, 'DB'> & FeedSecrets,
  cron: string,
  now: Date = new Date(),
  fetcher: Fetcher = defaultFetcher,
): Promise<TaskOutcome | null> {
  const nowIso = now.toISOString();
  if (cron === DAILY_CRON) {
    const dueBefore = new Date(now.getTime() - DUE_WINDOW_MS).toISOString();
    const queued = await enqueueScans(env.DB, { priority: 0, dueBefore, now: nowIso });
    console.log(JSON.stringify({ event: 'discovery_enqueued', queued }));
  }
  const [task] = await claimTasks(env.DB, nowIso, 1);
  if (!task) return null;
  const secrets: FeedSecrets = {
    ADZUNA_APP_ID: env.ADZUNA_APP_ID,
    ADZUNA_APP_KEY: env.ADZUNA_APP_KEY,
    USAJOBS_API_KEY: env.USAJOBS_API_KEY,
    USAJOBS_EMAIL: env.USAJOBS_EMAIL,
  };
  return processBoardTask(env.DB, task, nowIso, fetcher, secrets);
}

/** "Scan now": queue high-priority scans for one source, or for every readable source. */
export async function requestScan(
  db: D1Database,
  opts: { sourceId?: string; now?: Date } = {},
): Promise<number> {
  const options: EnqueueOptions = {
    priority: SCAN_NOW_PRIORITY,
    now: (opts.now ?? new Date()).toISOString(),
  };
  if (opts.sourceId !== undefined) options.sourceId = opts.sourceId;
  return enqueueScans(db, options);
}
