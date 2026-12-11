import { createApp } from './app';
import { AUDIT_CRON, runAuditExport } from './audit/export';
import { FREQUENT_CRON, runDiscoveryTick } from './discovery';
import type { Env } from './env';
import { runExtraction } from './extract/run';
import { MAIL_CRON, receiveMail, runMailTick } from './mail/inbound';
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
const logTickFailed = (task: string) => () => console.log(JSON.stringify({ event: 'scheduled_task_failed', task }));

/**
 * The free-plan meter (src/usage/freePlan.ts): read the account's totals (when its secrets are
 * set), then say whether the background work may run. Past 80% of the day's Worker requests or D1
 * rows, the scans, extraction and scoring wait for the next UTC day; pages and inbound mail keep
 * working. A meter that cannot be read lets the work run: it is a brake, not a gate.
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
  // Job-alert emails (mail/inbound.ts): stored here, read on MAIL_CRON.
  email: (message, env, ctx) => {
    ctx.waitUntil(receiveMail(message, env).catch(logTickFailed('mail_receive')));
  },
  scheduled: (event, env, ctx) => {
    // The mail tick has its own Cron, so its D1 queries never share the discovery tick's budget.
    if (event.cron === MAIL_CRON) {
      ctx.waitUntil(runMailTick(env, new Date(event.scheduledTime)).catch(logTickFailed('mail')));
      return;
    }
    // The audit export has its own Cron too, and is not paused by the free-plan meter: it is two
    // R2 calls a day, and a gap in the chain would be worse than the cost.
    if (event.cron === AUDIT_CRON) {
      ctx.waitUntil(runAuditExport(env, new Date(event.scheduledTime)).catch(logTickFailed('audit_export')));
      return;
    }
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
