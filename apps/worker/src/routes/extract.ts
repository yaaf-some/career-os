import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { runExtraction } from '../extract/run';
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, parseBody } from '../lib/http';
import { runScoring } from '../scoring/run';

const runSchema = z.object({ limit: z.number().int().min(1).max(20).optional() });

/** Signals and requirements for one job, each with its verbatim text and offset. Read-only. */
export const extract = new Hono<AppBindings>()
  .get('/jobs/:id/signals', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const job = await db
      .prepare('SELECT role_family AS roleFamily FROM jobs WHERE id = ?')
      .bind(id)
      .first<{ roleFamily: string | null }>();
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');

    const [signals, requirements, run] = await db.batch([
      db
        .prepare(
          'SELECT kind, phrase, char_offset AS charOffset FROM job_signals WHERE job_id = ? AND engine_version = ? ORDER BY char_offset, id',
        )
        .bind(id, EXTRACT_ENGINE_VERSION),
      db
        .prepare(
          `SELECT level, skill, years, quote, char_offset AS charOffset FROM job_requirements
         WHERE job_id = ? AND engine_version = ? ORDER BY char_offset, id`,
        )
        .bind(id, EXTRACT_ENGINE_VERSION),
      db
        .prepare(
          `SELECT status, model, signals_count AS signalsCount, requirements_kept AS requirementsKept,
                dropped_malformed AS droppedMalformed, dropped_unsupported AS droppedUnsupported
         FROM extraction_runs WHERE job_id = ? AND engine_version = ?`,
        )
        .bind(id, EXTRACT_ENGINE_VERSION),
    ]);

    return c.json({
      roleFamily: job.roleFamily,
      engineVersion: EXTRACT_ENGINE_VERSION,
      extraction: run?.results[0] ?? null,
      signals: signals?.results ?? [],
      requirements: requirements?.results ?? [],
    });
  })

  /** Owner-triggered extraction batch (at most 20 postings). Audited; the counts go in the audit detail. */
  .post('/extract/run', jsonBody(runSchema), async (c) => {
    const body = await parseBody(c, runSchema);
    const summary = await runExtraction(c.env, { limit: body.limit });
    await auditStatement(c.env.DB, c.get('user'), 'extract.run', null, { ...summary }).run();
    // Score what was just extracted, so the board and the strip catch up in the same tap.
    const scoring = await runScoring(c.env);
    return c.json({ ...summary, scoring });
  });
