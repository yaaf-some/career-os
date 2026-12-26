import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { configFromRow, latestConfig } from '../extract/prefilter';
import { CATCH_ELIGIBLE, CATCH_KEY, CATCH_LIMIT, HELD, pruneCatchBox, readCatchBox } from '../lib/catchBox';
import { HttpError, jsonBody, newId, nowIso, parseBody } from '../lib/http';
import { hiddenByLocation } from '../lib/visibility';
import { getJobRecord } from './jobs';

const resolveSchema = z.object({ action: z.enum(['shortlist', 'skip']) });
const readIds = (rows: unknown[]) => (rows as { id: string }[]).map(({ id }) => id);

/** Every statement in the stow transaction uses the same eligibility/capacity predicate.
 * A conditional SQL insert, not a JavaScript read-modify-write, serializes contention.
 */
const CAN_STOW = `j.id = ? AND ${CATCH_ELIGIBLE} AND NOT ${HELD}
  AND COALESCE((SELECT json_array_length(value_json) FROM settings WHERE key = '${CATCH_KEY}'), 0) < ${CATCH_LIMIT}`;

export const catchBox = new Hono<AppBindings>()
  .get('/catch-box', async (c) => {
    const { results } = await readCatchBox(c.env.DB).all<{ id: string }>();
    return c.json({ ids: readIds(results) });
  })
  .post('/catch-box/:id', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    const job = await getJobRecord(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const home = configFromRow(await latestConfig(db).first<{ body: string }>())?.location;
    if (hiddenByLocation(job, home))
      throw new HttpError(409, 'Job is outside your search', 'CATCH_NOT_ELIGIBLE');
    const [, , , read] = await db.batch([
      pruneCatchBox(db),
      db
        .prepare(
          `INSERT INTO audit_log (id, actor, action, target)
         SELECT ?, ?, 'catch.stow', j.id FROM jobs j WHERE ${CAN_STOW}`,
        )
        .bind(newId(), c.get('user'), id),
      db
        .prepare(
          `INSERT INTO settings (key, value_json, updated_at)
         SELECT ?, json_array(j.id), ? FROM jobs j WHERE ${CAN_STOW}
         ON CONFLICT (key) DO UPDATE SET value_json = json_insert(settings.value_json, '$[#]', ?),
         updated_at = excluded.updated_at`,
        )
        .bind(CATCH_KEY, nowIso(), id, id),
      readCatchBox(db),
    ]);
    const ids = readIds(read?.results ?? []);
    if (ids.includes(id)) return c.json({ ids });
    if (ids.length === CATCH_LIMIT)
      throw new HttpError(409, 'Sail home to unload your catch', 'CATCH_BOX_FULL', { ids });
    throw new HttpError(409, 'Job is no longer eligible to be caught', 'CATCH_NOT_ELIGIBLE', { ids });
  })
  .post('/catch-box/:id/resolve', jsonBody(resolveSchema), async (c) => {
    const id = c.req.param('id');
    const { action } = await parseBody(c, resolveSchema);
    const db = c.env.DB;
    const next = action === 'shortlist' ? 'shortlisted' : 'skipped';
    // The hold itself is the transaction gate. Events and audit read the same condition
    // before the job update; only one device can resolve a held ID. A second retry of the
    // same decision returns its recorded result without duplicating audit/application rows.
    const guard = `j.id = ? AND ${CATCH_ELIGIBLE} AND ${HELD}`;
    const statements = [
      db
        .prepare(
          `INSERT INTO job_events (id, job_id, kind, from_value, to_value)
         SELECT ?, j.id, 'triage', j.triage_status, ? FROM jobs j WHERE ${guard}`,
        )
        .bind(newId(), next, id),
      db
        .prepare(
          `INSERT INTO audit_log (id, actor, action, target, detail_json)
         SELECT ?, ?, ?, j.id, json_object('from', j.triage_status, 'to', ?, 'via', 'catch_box') FROM jobs j WHERE ${guard}`,
        )
        .bind(newId(), c.get('user'), `job.${action}`, next, id),
      db
        .prepare(`UPDATE jobs AS j SET triage_status = ?, updated_at = ? WHERE ${guard}`)
        .bind(next, nowIso(), id),
    ];
    if (action === 'shortlist')
      statements.push(
        db
          .prepare(
            `INSERT INTO applications (id, job_id, stage)
         SELECT ?, j.id, 'shortlisted' FROM jobs j WHERE j.id = ? AND j.triage_status = 'shortlisted' AND ${HELD}
         ON CONFLICT (job_id) DO NOTHING`,
          )
          .bind(newId(), id),
      );
    statements.push(
      // Removes only the selected job. If it no longer qualifies, housekeeping frees its slot.
      pruneCatchBox(db),
      db
        .prepare(
          `SELECT j.triage_status AS status, EXISTS (SELECT 1 FROM audit_log a WHERE a.target = j.id
          AND a.action = ? AND json_extract(a.detail_json, '$.via') = 'catch_box') AS resolved FROM jobs j WHERE j.id = ?`,
        )
        .bind(`job.${action}`, id),
      readCatchBox(db),
    );
    const results = await db.batch(statements);
    const current = results.at(-2)?.results[0] as { status: string; resolved: number } | undefined;
    if (!current) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const ids = readIds(results.at(-1)?.results ?? []);
    if (current.status !== next || current.resolved !== 1)
      throw new HttpError(409, 'Catch is no longer on board', 'CATCH_NOT_HELD', { ids });
    return c.json({ ids, status: next } as const);
  });
