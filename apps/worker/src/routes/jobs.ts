import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { invalidatePostingEvidence } from '../extract/invalidate';
import { configFromRow, latestConfig } from '../extract/prefilter';
import { auditStatement } from '../lib/audit';
import { removeCatchStatement } from '../lib/catchBox';
import { HttpError, intParam, jsonBody, newId, nowIso, parseBody, validate } from '../lib/http';
import { hiddenByLocation, hiddenScoreSql } from '../lib/visibility';
import { SCORE_ORDER } from '../scoring/run';
import type { Stage } from './tracker';

/** Where a job stands on its own: still to decide, passed on, or picked. */
export type TriageStatus = 'pending_scoring' | 'pending_triage' | 'shortlisted' | 'skipped' | 'blacklisted';

/** A job as `JOB_FIELDS` reads it. */
interface JobRow {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  workplaceType: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  source: string;
  triageStatus: TriageStatus;
  matchScore: number | null;
  createdAt: string;
  postedAt: string | null;
  archivedAt: string | null;
  removedReason: string | null;
}

/** One job with its posting text, as the single-job read and the intake routes return it. */
export type JobRecord = JobRow & { description: string | null };

/** One row of the list: the job, with its application's stage once it has one. */
type JobListRow = JobRow & { stage: Stage | null; nextFollowUpAt: string | null };

const listQuerySchema = z.object({ limit: z.string().optional(), offset: z.string().optional() });

/** A job as the app reads it. The posting text is only in the single-job read, to keep the list light. */
const JOB_FIELDS = `
  j.id, j.url, j.company, j.title, j.location, j.workplace_type AS workplaceType,
  j.salary_min AS salaryMin, j.salary_max AS salaryMax, j.salary_currency AS salaryCurrency,
  j.source_type AS source, j.triage_status AS triageStatus, j.fit_score AS matchScore,
  j.created_at AS createdAt, j.posted_at AS postedAt, j.archived_at AS archivedAt,
  j.removed_reason AS removedReason`;

/** Large enough for the whole search in one read (a few hundred jobs, no posting text). */
const MAX_PAGE = 500;

/** The most rows one list read looks at before the location rule is applied. */
const VISIBLE_SCAN_MAX = 5000;

const MAX_DESCRIPTION = 20_000;

const descriptionSchema = z.object({ text: z.string().max(MAX_DESCRIPTION) });

const triageSchema = z.object({ action: z.enum(['shortlist', 'skip', 'blacklist', 'restore']) });

const TRIAGE_STATUS = {
  shortlist: 'shortlisted',
  skip: 'skipped',
  blacklist: 'blacklisted',
  restore: 'pending_triage',
} as const;

export async function getJobRecord(db: D1Database, id: string): Promise<JobRecord | null> {
  return db
    .prepare(`SELECT ${JOB_FIELDS}, j.jd_text AS description FROM jobs j WHERE j.id = ?`)
    .bind(id)
    .first<JobRecord>();
}

/** What puts a removed job back on the lists: the row is untouched otherwise. */
export function restoreStatements(
  db: D1Database,
  actor: string,
  id: string,
  reason: string,
  via: 'undo' | 'scan' | 'add',
) {
  return [
    removeCatchStatement(db, id, 'removed'),
    db
      .prepare('UPDATE jobs SET archived_at = NULL, removed_reason = NULL, updated_at = ? WHERE id = ?')
      .bind(nowIso(), id),
    db
      .prepare('INSERT INTO job_events (id, job_id, kind, from_value, to_value) VALUES (?, ?, ?, ?, ?)')
      .bind(newId(), id, 'removed', reason, 'back'),
    auditStatement(db, actor, 'job.unremove', id, { reason, via }),
  ];
}

export const jobs = new Hono<AppBindings>()
  .get('/jobs', validate('query', listQuerySchema), async (c) => {
    const query = c.req.valid('query');
    const limit = intParam(query.limit, 50, 1, MAX_PAGE);
    const offset = intParam(query.offset, 0, 0, 1_000_000);
    const db = c.env.DB;
    // Rows under the match cutoff or clearly outside the owner's area stay in D1 but are off the
    // list. The score rule is SQL; the location rule is code (lib/visibility.ts), so the page is
    // cut after it.
    const hidden = hiddenScoreSql(true);
    const [listRes, configRes] = await db.batch([
      db
        .prepare(
          `SELECT ${JOB_FIELDS}, a.stage, a.next_followup_at AS nextFollowUpAt
       FROM jobs j LEFT JOIN applications a ON a.job_id = j.id
       WHERE j.removed_reason IS NULL AND NOT ${hidden.sql}
       ORDER BY ${SCORE_ORDER}, j.fit_score DESC, j.created_at DESC, j.id
       LIMIT ${VISIBLE_SCAN_MAX}`,
        )
        .bind(...hidden.binds),
      latestConfig(db),
    ]);
    const results = (listRes?.results ?? []) as JobListRow[];
    const home = configFromRow(configRes?.results[0] as { body: string } | undefined)?.location;
    const visible = results.filter((r) => !hiddenByLocation(r, home));
    const total = visible.length;
    const page = { results: visible.slice(offset, offset + limit) };
    return c.json({ jobs: page?.results ?? [], total });
  })

  .get('/jobs/:id', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const job = await getJobRecord(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const application = await db
      .prepare(
        `SELECT stage, applied_at AS appliedAt, next_followup_at AS nextFollowUpAt, notes
       FROM applications WHERE job_id = ?`,
      )
      .bind(id)
      .first<{
        stage: Stage;
        appliedAt: string | null;
        nextFollowUpAt: string | null;
        notes: string | null;
      }>();
    return c.json({ job, application: application ?? null });
  })

  .put('/jobs/:id/description', async (c) => {
    const id = c.req.param('id');
    const { text } = await parseBody(c, descriptionSchema);
    const db = c.env.DB;
    const results = await db.batch([
      ...invalidatePostingEvidence(db, id, text),
      db.prepare('UPDATE jobs SET jd_text = ?, updated_at = ? WHERE id = ?').bind(text, nowIso(), id),
    ]);
    if ((results.at(-1)?.meta.changes ?? 0) === 0) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    return c.json({ status: 'ok' });
  })

  .post('/triage/:id', jsonBody(triageSchema), async (c) => {
    const id = c.req.param('id');
    const { action } = await parseBody(c, triageSchema);
    const db = c.env.DB;
    const current = await db
      .prepare('SELECT triage_status FROM jobs WHERE id = ?')
      .bind(id)
      .first<{ triage_status: TriageStatus }>();
    if (!current) throw new HttpError(404, 'job not found', 'NOT_FOUND');

    const next = TRIAGE_STATUS[action];
    const statements = [
      ...(action === 'restore' ? [removeCatchStatement(db, id, 'notPending')] : []),
      db.prepare('UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?').bind(next, nowIso(), id),
      db
        .prepare('INSERT INTO job_events (id, job_id, kind, from_value, to_value) VALUES (?, ?, ?, ?, ?)')
        .bind(newId(), id, 'triage', current.triage_status, next),
      auditStatement(db, c.get('user'), `job.${action}`, id, { from: current.triage_status, to: next }),
    ];
    if (action === 'shortlist') {
      statements.push(
        db
          .prepare(
            "INSERT INTO applications (id, job_id, stage) VALUES (?, ?, 'shortlisted') ON CONFLICT (job_id) DO NOTHING",
          )
          .bind(newId(), id),
      );
    }
    if (action === 'restore') {
      // Restoring undoes a shortlist, so the application it created goes too, but only while it is
      // untouched. One that has moved on, or has notes or a follow-up, is the owner's work and stays.
      statements.push(
        db
          .prepare(
            `DELETE FROM applications
           WHERE job_id = ? AND stage = 'shortlisted' AND applied_at IS NULL
             AND next_followup_at IS NULL AND (notes IS NULL OR notes = '')`,
          )
          .bind(id),
      );
    }
    if (action !== 'restore') statements.push(removeCatchStatement(db, id));
    await db.batch(statements);
    return c.json({ status: next });
  })

  /**
   * Remove a job from the list. Nothing is deleted: the row, its score and its history stay, so Undo
   * brings it back and a rescan (which finds the same link) never adds it again. A job that is
   * being tracked has an application and is closed there instead.
   */
  .post('/jobs/:id/remove', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    const row = await db
      .prepare(
        `SELECT j.removed_reason, EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id) AS tracked
       FROM jobs j WHERE j.id = ?`,
      )
      .bind(id)
      .first<{ removed_reason: string | null; tracked: number }>();
    if (!row) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    if (row.removed_reason !== null) {
      await removeCatchStatement(db, id, 'removed').run();
      return c.json({ removed: true, reason: row.removed_reason });
    }
    if (row.tracked) {
      throw new HttpError(
        409,
        'this job is being tracked; close it there instead of removing it',
        'JOB_TRACKED',
      );
    }
    const now = nowIso();
    const writes = await db.batch([
      db
        .prepare(`UPDATE jobs SET archived_at=?,removed_reason='owner',updated_at=? WHERE id=?
        AND removed_reason IS NULL AND NOT EXISTS (SELECT 1 FROM applications WHERE job_id=jobs.id)`)
        .bind(now, now, id),
      db
        .prepare(`INSERT INTO job_events (id,job_id,kind,from_value,to_value)
        SELECT ?,?,'removed',NULL,'owner' WHERE changes()>0`)
        .bind(newId(), id),
      db
        .prepare(`INSERT INTO audit_log (id,actor,action,target,detail_json)
        SELECT ?,?,'job.remove',?,json_object('reason','owner') WHERE changes()>0`)
        .bind(newId(), c.get('user'), id),
      removeCatchStatement(db, id, 'removed'),
    ]);
    if ((writes[0]?.meta.changes ?? 0) === 0) {
      const actual = await db
        .prepare('SELECT removed_reason FROM jobs WHERE id=?')
        .bind(id)
        .first<{ removed_reason: string | null }>();
      if (actual?.removed_reason) return c.json({ removed: true, reason: actual.removed_reason });
      if (!actual) throw new HttpError(404, 'job not found', 'NOT_FOUND');
      throw new HttpError(
        409,
        'this job is being tracked; close it there instead of removing it',
        'JOB_TRACKED',
      );
    }
    return c.json({ removed: true, reason: 'owner' });
  })

  /** Undo a removal (by the owner, or one a scan made because the posting vanished). */
  .post('/jobs/:id/unremove', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    const row = await db
      .prepare('SELECT removed_reason FROM jobs WHERE id = ?')
      .bind(id)
      .first<{ removed_reason: string | null }>();
    if (!row) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    if (row.removed_reason === null) return c.json({ removed: false });
    await db.batch(restoreStatements(db, c.get('user'), id, row.removed_reason, 'undo'));
    return c.json({ removed: false });
  });
