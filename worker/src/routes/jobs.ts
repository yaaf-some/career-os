import { Hono } from 'hono';
import { z } from 'zod';
import { auditStatement } from '../lib/audit';
import { canonicalKey, hostLabel, parsePostingUrl } from '../lib/canonical';
import { HttpError, intParam, newId, nowIso, parseBody } from '../lib/http';
import type { AppBindings } from '../env';

/** Columns the web client reads as an `ApiJobRecord`. `fit_score` is exposed under the older names. */
const JOB_COLUMNS = `
  j.id, j.url, j.company, j.title, j.location, j.workplace_type,
  j.salary_min, j.salary_max, j.salary_currency, j.source_type, j.jd_text,
  j.triage_status, j.fit_score AS tier1_score, NULL AS tier1_json,
  j.fit_score AS rank_score, j.created_at, j.posted_at, j.archived_at`;

const LIST_EXTRAS = `,
  a.stage AS application_stage, a.next_followup_at,
  (SELECT json_group_array(t.tag) FROM job_tags t WHERE t.job_id = j.id) AS tags_json`;

/** Page size cap the web client already assumes. */
const MAX_PAGE = 200;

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
  return db.prepare(`SELECT ${JOB_COLUMNS} FROM jobs j WHERE j.id = ?`).bind(id).first();
}

export const jobs = new Hono<AppBindings>();

jobs.get('/jobs', async (c) => {
  const limit = intParam(c.req.query('limit'), 50, 1, MAX_PAGE);
  const offset = intParam(c.req.query('offset'), 0, 0, 1_000_000);
  const db = c.env.DB;
  const [page, count] = await db.batch([
    db
      .prepare(
        `SELECT ${JOB_COLUMNS}${LIST_EXTRAS}
         FROM jobs j LEFT JOIN applications a ON a.job_id = j.id
         ORDER BY j.fit_score IS NULL, j.fit_score DESC, j.created_at DESC, j.id
         LIMIT ? OFFSET ?`,
      )
      .bind(limit, offset),
    db.prepare('SELECT count(*) AS n FROM jobs'),
  ]);
  const total = (count?.results[0] as { n: number } | undefined)?.n ?? 0;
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
    const record = await getJobRecord(db, existing.id);
    return c.json({ ...record, duplicate: true, description_result: descriptionResult });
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
  const record = await getJobRecord(db, id);
  return c.json(
    { ...record, duplicate: false, description_result: body.description !== undefined ? 'saved' : null },
    201,
  );
});

jobs.get('/jobs/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const job = await getJobRecord(db, id);
  if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
  const application = await db
    .prepare('SELECT stage, next_followup_at FROM applications WHERE job_id = ?')
    .bind(id)
    .first<{ stage: string; next_followup_at: string | null }>();
  return c.json({
    job,
    // Scoring, mail and calendar land in later phases; the shape stays stable for the web client.
    evaluations: [],
    application: application ? { ...application, gmail_thread_id: null } : null,
    mail_threads: [],
    calendar_events: [],
    mail_draft: null,
  });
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

// Fetching a posting from its board needs the guarded fetcher that arrives with discovery (phase 3).
jobs.post('/jobs/:id/fetch-description', (c) => c.json({ status: 'unsupported' }));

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
