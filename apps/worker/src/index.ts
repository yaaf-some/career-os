import { createApp } from './app';
import { runCredentialsCheckIfDue } from './credentials/run';
import { FREQUENT_CRON, runDiscoveryTick } from './discovery';
import type { Env } from './env';
import { type ExtractionSummary, runExtraction } from './extract/run';
import { loadProfile, runScoring, type ScoringSummary } from './scoring/run';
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
 * One line per frequent tick: what extraction and scoring did and why they stopped, so Workers
 * Logs show a stalled queue (no model calls, an allowance refusal, a back-off) without a D1 read.
 * Counts and stop reasons only, never a title or a posting's text (docs/trust.md section 3).
 * `null` means that step threw, which `scheduled_task_failed` already names.
 */
function logTickSummary(extraction: ExtractionSummary | null, scoring: ScoringSummary | null) {
  console.log(
    JSON.stringify({
      event: 'extraction_tick',
      extraction: extraction && {
        processed: extraction.processed,
        aiCalls: extraction.aiCalls,
        requirementsKept: extraction.requirementsKept,
        failed: extraction.failed,
        guarded: extraction.guarded,
        prefiltered: extraction.prefiltered,
        stoppedFor: extraction.stoppedFor,
      },
      scoring: scoring && {
        scored: scoring.scored,
        dropped: scoring.dropped,
        stoppedFor: scoring.stoppedFor,
      },
    }),
  );
}

/** Extraction, then scoring (it reads what extraction wrote), then the one summary line. */
async function extractAndScore(env: Env) {
  // Read once for both steps: each D1 call and config parse costs CPU out of the tick's 10 ms.
  // Only a successful read is kept, so a failed one is tried again by scoring.
  let loaded: Awaited<ReturnType<typeof loadProfile>> | undefined;
  const profile = async () => {
    loaded ??= await loadProfile(env.DB);
    return loaded;
  };
  const extraction = await runExtraction(env, { limit: SCHEDULED_EXTRACT_LIMIT, profile }).catch(() => {
    logTickFailed('extraction')();
    return null;
  });
  // A failed extraction still lets scoring run.
  const scoring = await runScoring(env, { limit: SCHEDULED_SCORE_LIMIT, profile }).catch(() => {
    logTickFailed('scoring')();
    return null;
  });
  logTickSummary(extraction, scoring);
}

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
      ctx.waitUntil(allowed.then((go) => (go ? extractAndScore(env) : null)));
    }
    // The key check is not background work the meter may pause: three reads a day, and a security check.
    ctx.waitUntil(
      runCredentialsCheckIfDue(env, event.cron, new Date(event.scheduledTime)).catch(
        logTickFailed('credentials'),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
