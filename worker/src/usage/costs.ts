import { REQUIREMENTS_TASK } from '../extract/requirements';
import { nowIso } from '../lib/http';

/**
 * What the model work would cost at Cloudflare's list price, and what each result costs.
 *
 * Workers AI bills $0.011 per 1,000 Neurons past the free 10,000 a day, which is 11 micro-dollars a
 * Neuron (Cloudflare's Workers AI pricing page, read 2026-12-11; docs/costs.md keeps the source and
 * the other prices). On the free plan nothing is charged, so this is a shadow price: it says what
 * the same work would cost without the allowance, so a change that doubles the Neurons per posting
 * shows up before it matters.
 */
export const NEURON_MICRO_USD = 11;
export const FREE_NEURONS_PER_DAY = 10_000;
/** The window the cost per outcome is measured over, in UTC days, today included. */
export const COST_WINDOW_DAYS = 7;

export interface ExtractionCost {
  /** First and last UTC day of the window. */
  from: string;
  to: string;
  /** Workers AI calls for extraction, and the ones Cloudflare refused without an answer. */
  calls: number;
  refused: number;
  /** Calls that answered but reported no Neurons: their cost is unknown, never taken as 0. */
  unreported: number;
  neurons: number;
  /** Postings whose requirements Workers AI extracted in the window (operator runs excluded). */
  outcomes: number;
  shadowMicroUsd: number;
  /** null when nothing was extracted, so there is nothing to divide by. */
  perOutcomeMicroUsd: number | null;
}

/** The UTC day `days - 1` days before `day`. */
function daysBefore(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - (days - 1));
  return d.toISOString().slice(0, 10);
}

/** The extraction's cost over the last COST_WINDOW_DAYS UTC days, from the audit and the runs. */
export async function extractionCost(db: D1Database, today = nowIso().slice(0, 10)): Promise<ExtractionCost> {
  const from = daysBefore(today, COST_WINDOW_DAYS);
  const since = `${from}T00:00:00.000Z`;

  const calls = await db
    .prepare(
      `SELECT count(*) AS calls,
              coalesce(sum(error_code IS NOT NULL), 0) AS refused,
              coalesce(sum(error_code IS NULL AND neurons IS NULL), 0) AS unreported,
              coalesce(sum(neurons), 0) AS neurons
       FROM ai_audit
       WHERE task = ? AND tier = 'workers-ai' AND created_at >= ?`,
    )
    .bind(REQUIREMENTS_TASK, since)
    .first<{ calls: number; refused: number; unreported: number; neurons: number }>();

  // An outcome is a posting the model step finished; an operator extraction ("operator:<model>")
  // spends no Workers AI, so it would make the cost per posting look lower than it is.
  const outcomes = await db
    .prepare(
      `SELECT count(*) AS n FROM extraction_runs
       WHERE status = 'complete' AND updated_at >= ? AND model IS NOT NULL AND model NOT LIKE 'operator:%'`,
    )
    .bind(since)
    .first<{ n: number }>();

  const neurons = calls?.neurons ?? 0;
  const done = outcomes?.n ?? 0;
  const shadowMicroUsd = neurons * NEURON_MICRO_USD;
  return {
    from,
    to: today,
    calls: calls?.calls ?? 0,
    refused: calls?.refused ?? 0,
    unreported: calls?.unreported ?? 0,
    neurons,
    outcomes: done,
    shadowMicroUsd,
    perOutcomeMicroUsd: done === 0 ? null : Math.round(shadowMicroUsd / done),
  };
}
