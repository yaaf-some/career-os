import { Hono } from 'hono';
import { z } from 'zod';
import { auditStatement } from '../lib/audit';
import { canonicalKey, hostLabel, parsePostingUrl } from '../lib/canonical';
import { HttpError, intParam, newId, nowIso, parseBody } from '../lib/http';
import type { AppBindings } from '../env';
import { SCORE_ORDER } from '../scoring/run';
import { hiddenByLocation, hiddenScoreSql } from '../lib/visibility';

/** A job as the app reads it. The posting text is only in the single-job read, to keep the list light. */
const JOB_FIELDS = `
  j.id, j.url, j.company, j.title, j.location, j.workplace_type AS workplaceType,
  j.salary_min AS salaryMin, j.salary_max AS salaryMax, j.salary_currency AS salaryCurrency,
  j.source_type AS source, j.triage_status AS triageStatus, j.fit_score AS matchScore,
  j.created_at AS createdAt, j.posted_at AS postedAt, j.archived_at AS archivedAt`;

/** Large enough for the whole search in one read (a few hundred jobs, no posting text). */
const MAX_PAGE = 500;

/** The most rows one list read looks at before the location rule is applied. */
const VISIBLE_SCAN_MAX = 5000;

const MAX_DESCRIPTION = 20_000;

const quickAddSchema = z.object({
  url: z.string().min(1).max(2048),
  title: z.string().trim().min(1).max(300).optional(),
  company: z.string().trim().min(1).max(200).optional(),
  location: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(MAX_DESCRIPTION).optional(),
});

const descriptionSchema = z.object({ text: z.string().max(MAX_DESCRIPTION) });

const triageSchema = z.object({ action: z.enum(['shortlist', 'skip', 'blacklist', 'restore']) });

const TRIAGE_STATUS = {
  shortlist: 'shortlisted',
  skip: 'skipped',
  blacklist: 'blacklisted',
  restore: 'pending_triage',
} as const;

export async function getJobRecord(db: D1Database, id: string): Promise<Record<string, unknown> | null> {
  return db.prepare(`SELECT ${JOB_FIELDS}, j.jd_text AS description FROM jobs j WHERE j.id = ?`).bind(id).first();
}

export const jobs = new Hono<AppBindings>();

jobs.get('/jobs', async (c) => {
  const limit = intParam(c.req.query('limit'), 50, 1, MAX_PAGE);
  const offset = intParam(c.req.query('offset'), 0, 0, 1_000_000);
  const db = c.env.DB;
  // Rows under the match cutoff or clearly outside the owner's area stay in D1 but are off the
  // list. The score rule is SQL; the location rule is code (lib/visibility.ts), so the page is
  // cut after it.
  const hidden = hiddenScoreSql(true);
  const { results } = await db
    .prepare(
      `SELECT ${JOB_FIELDS}, a.stage, a.next_followup_at AS nextFollowUpAt
       FROM jobs j LEFT JOIN applications a ON a.job_id = j.id
       WHERE NOT ${hidden.sql}
       ORDER BY ${SCORE_ORDER}, j.fit_score DESC, j.created_at DESC, j.id
       LIMIT ${VISIBLE_SCAN_MAX}`,
    )
    .bind(...hidden.binds)
    .all<{ location: string | null; source: string; triageStatus: string; stage: string | null }>();
  const visible = results.filter((r) => !hiddenByLocation(r));
  const total = visible.length;
  const page = { results: visible.slice(offset, offset + limit) };
  return c.json({ jobs: page?.results ?? [], total });
});

jobs.post('/jobs', async (c) => {
  const body = await parseBody(c, quickAddSchema);
  const url = parsePostingUrl(body.url);
  if (!url) throw new HttpError(400, 'url must be a plain http(s) link', 'INVALID_URL');
  const key = canonicalKey(url);
  const db = c.env.DB;

  const existing = await db
    .prepare('SELECT id, jd_text FROM jobs WHERE canonical_key = ?')
    .bind(key)
    .first<{ id: string; jd_text: string | null }>();
  if (existing) {
    let descriptionResult: 'saved' | 'kept_existing' | null = null;
    if (body.description !== undefined) {
      if (existing.jd_text === null || existing.jd_text === '') {
        await db
          .prepare('UPDATE jobs SET jd_text = ?, updated_at = ? WHERE id = ?')
          .bind(body.description, nowIso(), existing.id)
          .run();
        descriptionResult = 'saved';
      } else {
        descriptionResult = 'kept_existing';
      }
    }
    return c.json({ job: await getJobRecord(db, existing.id), duplicate: true, descriptionResult });
  }

  const id = newId();
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO jobs (id, canonical_key, url, company, title, location, jd_text,
                           source_type, triage_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 'pending_triage', ?, ?)`,
      )
      .bind(
        id,
        key,
        url.toString(),
        body.company ?? hostLabel(url),
        body.title ?? 'Untitled role',
        body.location ?? null,
        body.description ?? null,
        now,
        now,
      ),
    db
      .prepare('INSERT INTO job_events (id, job_id, kind, from_value, to_value) VALUES (?, ?, ?, NULL, ?)')
      .bind(newId(), id, 'created', 'pending_triage'),
    auditStatement(db, c.get('user'), 'job.create', id, { source: 'manual' }),
  ]);
  return c.json(
    {
      job: await getJobRecord(db, id),
      duplicate: false,
      descriptionResult: body.description !== undefined ? 'saved' : null,
    },
    201,
  );
});

jobs.get('/jobs/:id', async (c) => {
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
    .first();
  return c.json({ job, application: application ?? null });
});

jobs.put('/jobs/:id/description', async (c) => {
  const id = c.req.param('id');
  const { text } = await parseBody(c, descriptionSchema);
  const result = await c.env.DB.prepare('UPDATE jobs SET jd_text = ?, updated_at = ? WHERE id = ?')
    .bind(text, nowIso(), id)
    .run();
  if ((result.meta.changes ?? 0) === 0) throw new HttpError(404, 'job not found', 'NOT_FOUND');
  return c.json({ status: 'ok' });
});

jobs.post('/triage/:id', async (c) => {
  const id = c.req.param('id');
  const { action } = await parseBody(c, triageSchema);
  const db = c.env.DB;
  const current = await db
    .prepare('SELECT triage_status FROM jobs WHERE id = ?')
    .bind(id)
    .first<{ triage_status: string }>();
  if (!current) throw new HttpError(404, 'job not found', 'NOT_FOUND');

  const next = TRIAGE_STATUS[action];
  const statements = [
    db.prepare('UPDATE jobs SET triage_status = ?, updated_at = ? WHERE id = ?').bind(next, nowIso(), id),
    db
      .prepare('INSERT INTO job_events (id, job_id, kind, from_value, to_value) VALUES (?, ?, ?, ?, ?)')
      .bind(newId(), id, 'triage', current.triage_status, next),
    auditStatement(db, c.get('user'), `job.${action}`, id, { from: current.triage_status, to: next }),
  ];
  if (action === 'shortlist') {
    statements.push(
      db
        .prepare("INSERT INTO applications (id, job_id, stage) VALUES (?, ?, 'shortlisted') ON CONFLICT (job_id) DO NOTHING")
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
  await db.batch(statements);
  return c.json({ status: next });
});
