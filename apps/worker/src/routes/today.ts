import { Hono } from 'hono';
import { readCredentialsCheck } from '../credentials/run';
import type { AppBindings } from '../env';
import { configFromRow, latestConfig } from '../extract/prefilter';
import { hiddenByLocation, hiddenScoreSql } from '../lib/visibility';
import { SCORE_ORDER } from '../scoring/run';

interface FollowUpRow {
  jobId: string;
  company: string;
  title: string;
  dueAt: string;
  stage: string;
}

interface OpeningRow {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  matchScore: number | null;
  createdAt: string;
  source: string;
  triageStatus: string;
}

/**
 * What needs the owner today: follow-ups due within a day, the openings still waiting for a
 * decision (the best five, and the total), and the daily key check's lines. Mail and calendar are not part of this deployment, so nothing here comes from them.
 */
export const today = new Hono<AppBindings>().get('/today', async (c) => {
  const db = c.env.DB;
  const now = new Date();
  const nowIsoString = now.toISOString();

  const hidden = hiddenScoreSql(false);
  const waiting = `j.triage_status IN ('pending_scoring', 'pending_triage') AND j.archived_at IS NULL AND NOT ${hidden.sql}`;
  const [followUps, waitingRows, configRows] = await db.batch([
    db
      .prepare(
        `SELECT a.job_id AS jobId, j.company, j.title, a.next_followup_at AS dueAt, a.stage
         FROM applications a JOIN jobs j ON j.id = a.job_id
         WHERE a.next_followup_at IS NOT NULL AND a.stage <> 'closed' AND a.next_followup_at <= ?
         ORDER BY a.next_followup_at LIMIT 20`,
      )
      .bind(new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()),
    db
      .prepare(
        `SELECT j.id, j.url, j.company, j.title, j.location, j.fit_score AS matchScore, j.created_at AS createdAt,
                j.source_type AS source, j.triage_status AS triageStatus
         FROM jobs j
         WHERE ${waiting}
         ORDER BY ${SCORE_ORDER}, j.fit_score DESC, j.created_at DESC LIMIT 2000`,
      )
      .bind(...hidden.binds),
    latestConfig(db),
  ]);

  // Clearly-elsewhere locations are off the briefing (lib/visibility.ts), so the best five and the count follow it.
  const home = configFromRow(configRows?.results[0] as { body: string } | undefined)?.location;
  const open = ((waitingRows?.results ?? []) as OpeningRow[]).filter((r) => !hiddenByLocation(r, home));
  const openings = open.slice(0, 5).map(({ source: _s, triageStatus: _t, ...rest }) => rest);

  return c.json({
    date: nowIsoString.slice(0, 10),
    followUpsDue: ((followUps?.results ?? []) as FollowUpRow[]).map((r) => ({
      ...r,
      overdue: r.dueAt < nowIsoString,
    })),
    // The best five, and how many are waiting in all.
    openings,
    openingsTotal: open.length,
    // The daily key check (src/credentials/run.ts): one line per key or change that needs you.
    credentials: await readCredentialsCheck(db, now),
  });
});
