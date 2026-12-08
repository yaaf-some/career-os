import { Hono } from 'hono';
import type { AppBindings } from '../env';

interface FollowUpRow {
  jobId: string;
  company: string;
  role: string;
  dueAt: string;
  stage: string;
}

export const today = new Hono<AppBindings>();

today.get('/today', async (c) => {
  const db = c.env.DB;
  const now = new Date();
  const nowIsoString = now.toISOString();

  const [followUps, top] = await db.batch([
    db
      .prepare(
        `SELECT a.job_id AS jobId, j.company, j.title AS role, a.next_followup_at AS dueAt, a.stage
         FROM applications a JOIN jobs j ON j.id = a.job_id
         WHERE a.next_followup_at IS NOT NULL AND a.stage <> 'closed' AND a.next_followup_at <= ?
         ORDER BY a.next_followup_at LIMIT 20`,
      )
      .bind(new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()),
    db.prepare(
      `SELECT j.id, j.url, j.company, j.title, j.location, j.workplace_type,
              j.salary_min, j.salary_max, j.salary_currency, j.source_type, j.jd_text,
              j.triage_status, j.fit_score AS tier1_score, NULL AS tier1_json,
              j.fit_score AS rank_score, j.created_at, j.posted_at, j.archived_at
       FROM jobs j
       WHERE j.triage_status IN ('pending_scoring', 'pending_triage') AND j.archived_at IS NULL
       ORDER BY j.fit_score IS NULL, j.fit_score DESC, j.created_at DESC LIMIT 5`,
    ),
  ]);

  return c.json({
    date: nowIsoString.slice(0, 10),
    // Mail and calendar are not part of this deployment; the fields keep the web contract.
    unreadReplies: [],
    agenda: [],
    followUpsDue: ((followUps?.results ?? []) as FollowUpRow[]).map((r) => ({
      ...r,
      overdue: r.dueAt < nowIsoString,
    })),
    topMatches: top?.results ?? [],
  });
});
