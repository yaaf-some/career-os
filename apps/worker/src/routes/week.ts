import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { HttpError, validate } from '../lib/http';

const SINCE_REQUIRED = 'since: an ISO date-time is required';
const querySchema = z.object({
  since: z.string({ error: 'an ISO date-time is required' }).min(1, 'an ISO date-time is required'),
});

/** The longest window the recap reads: a week, with room for the client's time zone. */
const MAX_DAYS = 9;
const DAY = 24 * 60 * 60 * 1000;
const DECISIONS = ['job.shortlist', 'job.skip', 'job.blacklist', 'job.restore'] as const;

/**
 * The week so far, for the recap on Today ("Your week"): each opening decided and each
 * application sent since `since` (the start of the owner's week in their time zone, sent by the
 * client), with times, so the client groups them by its own local day. Read only, built from
 * what the Worker already records: a decision from the audit log, where an undo (`job.restore`)
 * cancels the decision before it; a send from the application's `applied_at`, which an undone
 * send clears. Nothing is counted that the database does not hold.
 */
export const week = new Hono<AppBindings>().get('/week', validate('query', querySchema), async (c) => {
  const since = new Date(c.req.valid('query').since);
  if (Number.isNaN(since.getTime())) throw new HttpError(400, SINCE_REQUIRED, 'INVALID_REQUEST');
  const now = Date.now();
  if (since.getTime() > now || now - since.getTime() > MAX_DAYS * DAY) {
    throw new HttpError(400, `since: must be within the last ${MAX_DAYS} days`, 'INVALID_REQUEST');
  }
  const from = since.toISOString();
  const db = c.env.DB;

  const audit = await db
    .prepare(
      `SELECT target, action, created_at AS at FROM audit_log
       WHERE action IN (${DECISIONS.map(() => '?').join(', ')}) AND created_at >= ? AND target IS NOT NULL
       ORDER BY created_at, rowid`,
    )
    .bind(...DECISIONS, from)
    .all<{ target: string; action: string; at: string }>();
  // The last word on each job in the window: a decision, or an undo that cancels it.
  const last = new Map<string, { action: string; at: string }>();
  for (const row of audit.results) last.set(row.target, { action: row.action, at: row.at });
  const decided = [...last.entries()]
    .filter(([, v]) => v.action !== 'job.restore')
    .map(([jobId, v]) => ({ jobId, at: v.at }))
    .sort((a, b) => a.at.localeCompare(b.at));

  const sent = await db
    .prepare(
      `SELECT a.job_id AS jobId, a.applied_at AS at, j.title, j.company
       FROM applications a JOIN jobs j ON j.id = a.job_id
       WHERE a.applied_at IS NOT NULL AND a.applied_at >= ?
       ORDER BY a.applied_at DESC`,
    )
    .bind(from)
    .all<{ jobId: string; at: string; title: string; company: string }>();

  return c.json({ since: from, decided, sent: sent.results });
});
