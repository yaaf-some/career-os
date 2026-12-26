/**
 * The operator's lane (ADR-020 tier 3): a Claude cloud session, through its own Access service
 * token, reads postings that still need their requirements and hands back what it found.
 *
 * Claude never writes to the database. The Worker does everything a program can check:
 * it re-runs the posting guard and refuses a guarded posting, it keeps a requirement only if
 * its quote is verbatim in the ORIGINAL posting (ADR-022), it writes the audit rows, and it
 * scores the job. `?dryRun=1` does the checks and reports, writing nothing: the pilot uses it.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { POSTING_CHANGED } from '../extract/invalidate';
import { MAX_POSTING_CHARS, parseReply, REQUIREMENTS_TASK } from '../extract/requirements';
import { completeStatements, verifyItems, writeSignals } from '../extract/run';
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { screenPosting } from '../guard/screen';
import { HttpError, newId, parseBody } from '../lib/http';
import { runScoring } from '../scoring/run';

/** Postings handed out per request; a batch is small so each reading starts fresh. */
export const MAX_QUEUE = 10;
/** Rows looked at to fill a batch, since a guarded posting is skipped. */
const SCAN_ROWS = 60;
/** Recorded as the ai_audit tier. */
export const OPERATOR_TIER = 'claude-operator';

async function inputHash(title: string, text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([title, text])));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const submitSchema = z.object({
  jobId: z.string().min(1).max(64),
  /** The model that read it, for the record: letters, digits, dots and dashes. */
  model: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9][a-z0-9.-]*$/i),
  inputHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  requirements: z.array(z.unknown()).max(40),
  /** The four stated facts, in the reply's shape (extract/facts.ts). Optional: left out, none is stated. */
  facts: z.unknown().optional(),
});

/**
 * Postings that still need their requirements: never read, waiting at `signals`, or failed by
 * the small model. A guarded posting is never handed out. Oldest first, the other end of the queue
 * from the Cron (technical titles, newest first, `extract/run.ts`), so the two rarely meet. The text
 * is the guard's cleaned text, as the model step reads it.
 */
export const operator = new Hono<AppBindings>()
  .get('/operator/queue', async (c) => {
    const db = c.env.DB;
    const asked = Number(c.req.query('limit') ?? MAX_QUEUE);
    const limit = Math.min(MAX_QUEUE, Math.max(1, Number.isFinite(asked) ? Math.trunc(asked) : MAX_QUEUE));
    const where = `j.jd_text IS NOT NULL AND trim(j.jd_text) <> '' AND j.archived_at IS NULL
                 AND (r.job_id IS NULL OR r.status IN ('signals', 'ai_failed'))`;
    const [rows, count] = await db.batch([
      db
        .prepare(
          `SELECT j.id, j.title, j.company, j.jd_text FROM jobs j
         LEFT JOIN extraction_runs r ON r.job_id = j.id AND r.engine_version = ?1
         WHERE ${where}
         ORDER BY j.created_at, j.id
         LIMIT ?2`,
        )
        .bind(EXTRACT_ENGINE_VERSION, SCAN_ROWS),
      db
        .prepare(
          `SELECT count(*) AS n FROM jobs j LEFT JOIN extraction_runs r ON r.job_id = j.id AND r.engine_version = ?1 WHERE ${where}`,
        )
        .bind(EXTRACT_ENGINE_VERSION),
    ]);
    const jobs: { id: string; title: string; company: string | null; text: string; inputHash: string }[] = [];
    let guarded = 0;
    for (const row of (rows?.results ?? []) as {
      id: string;
      title: string;
      company: string | null;
      jd_text: string;
    }[]) {
      if (jobs.length >= limit) break;
      const guard = screenPosting(row.jd_text);
      if (guard.flags.some((f) => f.severity === 'high')) {
        guarded++;
        continue;
      }
      jobs.push({
        id: row.id,
        title: row.title,
        company: row.company,
        text: guard.text.slice(0, MAX_POSTING_CHARS),
        inputHash: await inputHash(row.title, row.jd_text),
      });
    }
    const remaining = ((count?.results?.[0] as { n: number } | undefined)?.n ?? 0) as number;
    return c.json({ task: REQUIREMENTS_TASK, jobs, remaining, guardedSkipped: guarded });
  })

  /** Hand back one posting's requirements. The Worker checks them; see the file comment. */
  .post('/operator/requirements', async (c) => {
    const db = c.env.DB;
    const dryRun = c.req.query('dryRun') === '1';
    const body = await parseBody(c, submitSchema);
    const parsed = parseReply({ requirements: body.requirements, facts: body.facts });
    if (!parsed) throw new HttpError(400, 'requirements must be a list', 'BAD_REQUEST');
    const job = await db
      .prepare(`SELECT j.id, j.title, j.jd_text, r.model FROM jobs j LEFT JOIN extraction_runs r
        ON r.job_id = j.id AND r.engine_version = ? WHERE j.id = ?`)
      .bind(EXTRACT_ENGINE_VERSION, body.jobId)
      .first<{ id: string; title: string; jd_text: string | null; model: string | null }>();
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    if (!job.jd_text || job.jd_text.trim() === '')
      throw new HttpError(409, 'this job has no posting text', 'NO_TEXT');
    const posting = { id: job.id, title: job.title, jd_text: job.jd_text };
    // Existing operator clients can still submit an unchanged, never-invalidated posting.
    // Once edited, only a queue fingerprint of the current exact input is authoritative.
    if (
      (body.inputHash && body.inputHash !== (await inputHash(job.title, job.jd_text))) ||
      (!body.inputHash && job.model?.startsWith(POSTING_CHANGED))
    )
      throw new HttpError(
        409,
        'Posting changed. Read it again before submitting requirements.',
        'POSTING_CHANGED',
      );

    if (dryRun) {
      if (screenPosting(posting.jd_text).flags.some((f) => f.severity === 'high')) {
        throw new HttpError(409, 'the posting guard holds this posting back', 'GUARDED');
      }
      const { kept, facts, unsupported } = verifyItems(posting.jd_text, parsed.items, parsed.facts);
      return c.json({
        dryRun: true,
        kept,
        facts,
        droppedMalformed: parsed.malformed,
        droppedUnsupported: unsupported,
      });
    }

    const { guarded, accepted } = await writeSignals(db, posting);
    if (!accepted) throw new HttpError(409, 'Posting changed. Read it again.', 'POSTING_CHANGED');
    if (guarded) throw new HttpError(409, 'the posting guard holds this posting back', 'GUARDED');
    const { kept, facts, unsupported } = verifyItems(posting.jd_text, parsed.items, parsed.facts);
    const model = `operator:${body.model}`;
    const completion = completeStatements(db, posting, model, kept, parsed.malformed, unsupported, facts);
    const writes = await db.batch([
      ...completion,
      // Counts only, as for every AI call: never the posting, never the reply (docs/trust.md section 3).
      db
        .prepare(
          `INSERT INTO ai_audit (id, task, tier, model, input_tokens, output_tokens, cache_hit, cost_micro_usd, ok, latency_ms)
         VALUES (?, ?, ?, ?, 0, 0, 0, 0, 1, NULL)`,
        )
        .bind(newId(), REQUIREMENTS_TASK, OPERATOR_TIER, body.model),
      db
        .prepare(`INSERT INTO audit_log (id, actor, action, target, detail_json)
        SELECT ?, ?, 'extract.operator', ?, ? WHERE EXISTS
        (SELECT 1 FROM jobs WHERE id = ? AND jd_text IS ? AND title IS ?)`)
        .bind(
          newId(),
          c.get('user'),
          job.id,
          JSON.stringify({
            model: body.model,
            kept: kept.length,
            droppedMalformed: parsed.malformed,
            droppedUnsupported: unsupported,
          }),
          posting.id,
          posting.jd_text,
          posting.title,
        ),
    ]);
    if ((writes[completion.length - 1]?.meta.changes ?? 0) === 0)
      throw new HttpError(409, 'Posting changed. Read it again.', 'POSTING_CHANGED');
    const scoring = await runScoring(c.env, { jobIds: [job.id] });
    return c.json({
      kept: kept.length,
      droppedMalformed: parsed.malformed,
      droppedUnsupported: unsupported,
      scoring,
    });
  });
