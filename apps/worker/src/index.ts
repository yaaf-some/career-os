import { createApp } from './app';
import { FREQUENT_CRON, runDiscoveryTick } from './discovery';
import type { Env } from './env';
import { runExtraction } from './extract/run';
import { runScoring } from './scoring/run';
import { pausedFor, readFreePlan, refreshAccountUsage } from './usage/freePlan';

/** Postings scored per tick: four queries whatever the number, so it can catch up after a profile change. */
const SCHEDULED_SCORE_LIMIT = 20;

const app = createApp();

/**
 * Postings per scheduled extraction tick. Small on purpose: the discovery tick shares this
 * invocation's D1 query budget and CPU budget (docs/architecture.md).
 */
const SCHEDULED_EXTRACT_LIMIT = 2;

/** A failed tick is logged by name only. Errors can echo request text, so they are not logged. */
const logTickFailed = (task: string) => () =>
  console.log(JSON.stringify({ event: 'scheduled_task_failed', task }));

/**
 * The free-plan meter (src/usage/freePlan.ts): read the account's totals (when its secrets are
 * set), then say whether the background work may run. Past 80% of the day's Worker requests or D1
 * rows, the scans, extraction and scoring wait for the next UTC day; pages keep working. A meter that cannot be read lets the work run: it is a brake, not a gate.
 */
async function backgroundAllowed(env: Env, at: Date): Promise<boolean> {
  const day = at.toISOString().slice(0, 10);
  try {
    await refreshAccountUsage(env, day);
    const paused = pausedFor(await readFreePlan(env.DB, day));
    if (paused.length === 0) return true;
    console.log(JSON.stringify({ event: 'background_paused', for: paused }));
    return false;
  } catch {
    console.log(JSON.stringify({ event: 'free_plan_check_failed' }));
    return true;
  }
}

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
  scheduled: (event, env, ctx) => {
    const allowed = backgroundAllowed(env, new Date(event.scheduledTime));
    // Each tick is its own waitUntil with its own catch, so one failure does not stop the other.
    ctx.waitUntil(
      allowed
        .then((go) => (go ? runDiscoveryTick(env, event.cron, new Date(event.scheduledTime)) : null))
        .catch(logTickFailed('discovery')),
    );
    if (event.cron === FREQUENT_CRON) {
      // Scoring follows extraction (it reads what extraction wrote); a failed extraction still lets it run.
      ctx.waitUntil(
        allowed.then((go) =>
          go
            ? runExtraction(env, { limit: SCHEDULED_EXTRACT_LIMIT })
                .catch(logTickFailed('extraction'))
                .then(() => runScoring(env, { limit: SCHEDULED_SCORE_LIMIT }))
                .catch(logTickFailed('scoring'))
            : null,
        ),
      );
    }
  },
} satisfies ExportedHandler<Env>;
