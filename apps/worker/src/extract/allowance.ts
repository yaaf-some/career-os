/**
 * The day's Neuron allowance, shared by every model call (issue #550). Each call reserves first,
 * in one SQL statement that inserts the hold only if it still fits, so the Cron, a manual run and
 * a golden run cannot each see the same room and overshoot together.
 */

import { newId } from '../lib/http';
import { accountMetric } from '../usage/freePlan';

/**
 * Daily Neuron ceiling for the model step: 80% of the 10,000 free Neurons a day (shared by every
 * model, reset at 00:00 UTC), so other work keeps some room. gpt-oss-120b uses about 90 to 110 a
 * posting, so this reads about 75 postings a day. Raised from 6,000 by the owner on 2026-12-10 to
 * clear the backlog sooner; it stays inside the free allowance.
 */
export const DAILY_NEURON_CAP = 8_000;
/** Golden runs stop at this many Neurons a day: a quarter of the free allowance, the rest is the Cron's. */
export const GOLDEN_DAILY_NEURONS = 2_500;
/** Neurons held for one call until it reports what it cost. */
export const NEURON_RESERVE_PER_CALL = 200;

/** Workers AI's request-timeout code: the model may have run, so the cost is unknown. */
const TIMED_OUT = '3046';

export interface Hold {
  day: string;
  id: string;
  purpose: 'extract' | 'golden';
}

const bump = (db: D1Database, day: string, metric: string, n: number) =>
  db
    .prepare(
      'INSERT INTO usage_daily (day, metric, value) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value',
    )
    .bind(day, metric, n);

/**
 * Holds room for one call, or null when the day has none left. What is used is the higher of this
 * Worker's own count and the account's total (all callers, read by the free-plan meter when its
 * secrets are set), plus every hold still open. A golden call must also fit the golden share.
 */
export async function reserveNeurons(
  db: D1Database,
  day: string,
  purpose: Hold['purpose'],
): Promise<Hold | null> {
  const id = newId();
  const result = await db
    .prepare(
      `INSERT INTO ai_holds (day, id, purpose, neurons)
       SELECT ?, ?, ?, ?
       WHERE COALESCE((SELECT max(value) FROM usage_daily WHERE day = ? AND metric IN ('ai_neurons', ?)), 0)
           + COALESCE((SELECT sum(neurons) FROM ai_holds WHERE day = ?), 0) + ? <= ?
         AND (? <> 'golden'
           OR COALESCE((SELECT value FROM usage_daily WHERE day = ? AND metric = 'golden_neurons'), 0)
            + COALESCE((SELECT sum(neurons) FROM ai_holds WHERE day = ? AND purpose = 'golden'), 0) + ? <= ?)`,
    )
    .bind(
      day,
      id,
      purpose,
      NEURON_RESERVE_PER_CALL,
      day,
      accountMetric('workers_ai_neurons'),
      day,
      NEURON_RESERVE_PER_CALL,
      DAILY_NEURON_CAP,
      purpose,
      day,
      day,
      NEURON_RESERVE_PER_CALL,
      GOLDEN_DAILY_NEURONS,
    )
    .run();
  return result.meta.changes === 1 ? { day, id, purpose } : null;
}

/**
 * The statements that close a hold, for the batch that audits the call. A reported cost is counted
 * on the day the call was dispatched and the hold goes. A refused call was not billed, so its hold
 * goes too. Anything else (no reported cost, a timeout, an error with no code) keeps the hold.
 */
export function settleStatements(
  db: D1Database,
  hold: Hold,
  call: { neurons: number | null; errorCode: string | null },
): D1PreparedStatement[] {
  const refused = call.errorCode !== null && call.errorCode !== 'unknown' && call.errorCode !== TIMED_OUT;
  if (call.neurons === null && !refused) return [];
  const release = db.prepare('DELETE FROM ai_holds WHERE day = ? AND id = ?').bind(hold.day, hold.id);
  const spent = Math.ceil(call.neurons ?? 0);
  if (spent <= 0) return [release];
  return [
    release,
    bump(db, hold.day, 'ai_neurons', spent),
    // Keeps the account's high-water ahead between two reads of the meter, which replaces it.
    db
      .prepare('UPDATE usage_daily SET value = value + ? WHERE day = ? AND metric = ?')
      .bind(spent, hold.day, accountMetric('workers_ai_neurons')),
    ...(hold.purpose === 'golden' ? [bump(db, hold.day, 'golden_neurons', spent)] : []),
  ];
}
