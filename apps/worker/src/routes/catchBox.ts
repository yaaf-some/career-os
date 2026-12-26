import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { configFromRow } from '../extract/prefilter';
import {
  CATCH_ELIGIBLE,
  CATCH_KEY,
  CATCH_LIMIT,
  type CatchOccurrence,
  HELD,
  OCCURRENCE_HELD,
  pruneCatchBox,
  readCatchBox,
  removeOccurrenceStatement,
} from '../lib/catchBox';
import { HttpError, jsonBody, newId, nowIso, parseBody } from '../lib/http';
import { hiddenByLocation } from '../lib/visibility';
import { getJobRecord } from './jobs';

const resolveSchema = z.object({ action: z.enum(['shortlist', 'skip']), occurrence: z.string().uuid() });
function readBox(rows: unknown[]) {
  const catches = rows as CatchOccurrence[];
  return { ids: catches.map((row) => row.jobId), catches };
}

/** Compare the exact validated admission inputs inside the conditional write. Profile edits
 * and job rescoring/relocation between the JS check and D1 commit must conflict rather than
 * admitting a now-different role. NULL-safe comparison also covers the initial no-profile case.
 */
const SNAPSHOT = `j.id = ? AND j.location IS ? AND j.source_type IS ? AND j.fit_score IS ?
  AND j.title IS ? AND j.company IS ?
  AND (SELECT id FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1) IS ?
  AND (SELECT body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1) IS ?`;
const CAN_STOW = `${SNAPSHOT} AND ${CATCH_ELIGIBLE} AND NOT ${HELD}
  AND COALESCE((SELECT json_array_length(value_json) FROM settings WHERE key = '${CATCH_KEY}'), 0) < ${CATCH_LIMIT}`;

export const catchBox = new Hono<AppBindings>()
  .get('/catch-box', async (c) => {
    const { results } = await readCatchBox(c.env.DB).all<CatchOccurrence>();
    return c.json(readBox(results));
  })
  .post('/catch-box/:id', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    // An already-held occurrence is authoritative; re-admission rules do not apply to retry.
    const existing = readBox((await readCatchBox(db).all<CatchOccurrence>()).results);
    if (existing.ids.includes(id)) return c.json(existing);
    const job = await getJobRecord(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const config = await db
      .prepare('SELECT id, body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1')
      .first<{ id: string; body: string }>();
    if (hiddenByLocation(job, configFromRow(config)?.location)) {
      const latest = readBox((await readCatchBox(db).all<CatchOccurrence>()).results);
      if (latest.ids.includes(id)) return c.json(latest);
      throw new HttpError(409, 'Job is outside your search', 'CATCH_NOT_ELIGIBLE', latest);
    }
    const snapshot = [
      id,
      job.location,
      job.source,
      job.matchScore,
      job.title,
      job.company,
      config?.id ?? null,
      config?.body ?? null,
    ];
    const occurrence = newId();
    const [, , , read, current] = await db.batch([
      pruneCatchBox(db),
      db
        .prepare(
          `INSERT INTO audit_log (id, actor, action, target, detail_json)
         SELECT ?, ?, 'catch.stow', j.id, json_object('occurrence', ?) FROM jobs j WHERE ${CAN_STOW}`,
        )
        .bind(newId(), c.get('user'), occurrence, ...snapshot),
      db
        .prepare(
          `INSERT INTO settings (key, value_json, updated_at)
         SELECT ?, json_array(json_object('jobId', j.id, 'occurrence', ?)), ? FROM jobs j WHERE ${CAN_STOW}
         ON CONFLICT (key) DO UPDATE SET value_json = json_insert(settings.value_json, '$[#]', json_object('jobId', ?, 'occurrence', ?)),
         updated_at = excluded.updated_at`,
        )
        .bind(CATCH_KEY, occurrence, nowIso(), ...snapshot, id, occurrence),
      readCatchBox(db),
      db.prepare(`SELECT 1 AS valid FROM jobs j WHERE ${SNAPSHOT} AND ${CATCH_ELIGIBLE}`).bind(...snapshot),
    ]);
    const box = readBox(read?.results ?? []);
    if (box.ids.includes(id)) return c.json(box);
    if (!current?.results.length)
      throw new HttpError(
        409,
        'Catch changed. Check the posting and try again.',
        'CATCH_SNAPSHOT_CHANGED',
        box,
      );
    if (box.ids.length === CATCH_LIMIT)
      throw new HttpError(409, 'Sail home to unload your catch', 'CATCH_BOX_FULL', box);
    throw new HttpError(409, 'Job is no longer eligible to be caught', 'CATCH_NOT_ELIGIBLE', box);
  })
  .post('/catch-box/:id/resolve', jsonBody(resolveSchema), async (c) => {
    const id = c.req.param('id');
    const { action, occurrence } = await parseBody(c, resolveSchema);
    const db = c.env.DB;
    const next = action === 'shortlist' ? 'shortlisted' : 'skipped';
    const guard = `j.id = ? AND ${CATCH_ELIGIBLE} AND ${OCCURRENCE_HELD}`;
    const statements = [
      db
        .prepare(
          `INSERT INTO job_events (id, job_id, kind, from_value, to_value)
         SELECT ?, j.id, 'triage', j.triage_status, ? FROM jobs j WHERE ${guard}`,
        )
        .bind(newId(), next, id, occurrence),
      db
        .prepare(
          `INSERT INTO audit_log (id, actor, action, target, detail_json)
         SELECT ?, ?, ?, j.id, json_object('from', j.triage_status, 'to', ?, 'via', 'catch_box', 'occurrence', ?)
         FROM jobs j WHERE ${guard}`,
        )
        .bind(newId(), c.get('user'), `job.${action}`, next, occurrence, id, occurrence),
      db
        .prepare(`UPDATE jobs AS j SET triage_status = ?, updated_at = ? WHERE ${guard}`)
        .bind(next, nowIso(), id, occurrence),
    ];
    if (action === 'shortlist')
      statements.push(
        db
          .prepare(
            `INSERT INTO applications (id, job_id, stage)
         SELECT ?, j.id, 'shortlisted' FROM jobs j WHERE j.id = ? AND j.triage_status = 'shortlisted'
           AND ${OCCURRENCE_HELD} ON CONFLICT (job_id) DO NOTHING`,
          )
          .bind(newId(), id, occurrence),
      );
    statements.push(
      removeOccurrenceStatement(db, id, occurrence),
      db
        .prepare(
          `SELECT action FROM audit_log WHERE target = ?
         AND json_extract(detail_json, '$.via') = 'catch_box'
         AND json_extract(detail_json, '$.occurrence') = ? LIMIT 1`,
        )
        .bind(id, occurrence),
      readCatchBox(db),
    );
    const results = await db.batch(statements);
    const receipt = results.at(-2)?.results[0] as { action: string } | undefined;
    const box = readBox(results.at(-1)?.results ?? []);
    // Receipt belongs to a particular occurrence, independent of later job restores/re-stows.
    // Opposite stale decisions cannot become new writes or successful retries.
    if (receipt?.action !== `job.${action}`)
      throw new HttpError(409, 'Catch is no longer on board', 'CATCH_NOT_HELD', box);
    return c.json({ ...box, status: next } as const);
  });
