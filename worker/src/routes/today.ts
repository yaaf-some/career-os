import { Hono } from 'hono';
import type { AppBindings } from '../env';
import { SCORE_ORDER } from '../scoring/run';

interface FollowUpRow {
  jobId: string;
  company: string;
  title: string;
  dueAt: string;
  stage: string;
}

export const today = new Hono<AppBindings>();

/**
 * What needs the owner today: follow-ups due within a day, and the openings still waiting for a
 * decision (the best five, and the total). Mail and calendar are not part of this deployment, so nothing here comes from them.
 */
today.get('/today', async (c) => {
  const db = c.env.DB;
  const now = new Date();
  const nowIsoString = now.toISOString();

  const waiting = `j.triage_status IN ('pending_scoring', 'pending_triage') AND j.archived_at IS NULL`;
  const [followUps, openings, openingsCount] = await db.batch([
    db
      .prepare(
        `SELECT a.job_id AS jobId, j.company, j.title, a.next_followup_at AS dueAt, a.stage
         FROM applications a JOIN jobs j ON j.id = a.job_id
         WHERE a.next_followup_at IS NOT NULL AND a.stage <> 'closed' AND a.next_followup_at <= ?
         ORDER BY a.next_followup_at LIMIT 20`,
      )
      .bind(new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()),
    db.prepare(
      `SELECT j.id, j.url, j.company, j.title, j.location, j.fit_score AS matchScore, j.created_at AS createdAt
       FROM jobs j
       WHERE ${waiting}
       ORDER BY ${SCORE_ORDER}, j.fit_score DESC, j.created_at DESC LIMIT 5`,
    ),
    db.prepare(`SELECT count(*) AS n FROM jobs j WHERE ${waiting}`),
  ]);

  return c.json({
    date: nowIsoString.slice(0, 10),
    followUpsDue: ((followUps?.results ?? []) as FollowUpRow[]).map((r) => ({
      ...r,
      overdue: r.dueAt < nowIsoString,
    })),
    // The best five, and how many are waiting in all.
    openings: openings?.results ?? [],
    openingsTotal: (openingsCount?.results[0] as { n: number } | undefined)?.n ?? 0,
  });
});
