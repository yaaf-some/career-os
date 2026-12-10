import { createApp } from './app';
import { FREQUENT_CRON, runDiscoveryTick } from './discovery';
import type { Env } from './env';
import { runExtraction } from './extract/run';
import { MAIL_CRON, receiveMail, runMailTick } from './mail/inbound';
import { runScoring } from './scoring/run';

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
    // Each tick is its own waitUntil with its own catch, so one failure does not stop the other.
    ctx.waitUntil(runDiscoveryTick(env, event.cron, new Date(event.scheduledTime)).catch(logTickFailed('discovery')));
    if (event.cron === FREQUENT_CRON) {
      // Scoring follows extraction (it reads what extraction wrote); a failed extraction still lets it run.
      ctx.waitUntil(
        runExtraction(env, { limit: SCHEDULED_EXTRACT_LIMIT })
          .catch(logTickFailed('extraction'))
          .then(() => runScoring(env, { limit: SCHEDULED_SCORE_LIMIT }))
          .catch(logTickFailed('scoring')),
      );
    }
  },
} satisfies ExportedHandler<Env>;
