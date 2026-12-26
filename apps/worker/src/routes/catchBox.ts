import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { configFromRow } from '../extract/prefilter';
import {
  CATCH_ELIGIBLE,
  CATCH_KEY,
  CATCH_LIMIT,
  CATCH_PENDING,
  type CatchOccurrence,
  HELD,
  OCCURRENCE_HELD,
  pruneCatchBox,
  readCatchBox,
  removeOccurrenceStatement,
} from '../lib/catchBox';
import { HttpError, jsonBody, newId, nowIso, parseBody } from '../lib/http';
import { hiddenByLocation } from '../lib/visibility';
import { getJobRecord, type TriageStatus } from './jobs';

const stowSchema = z.object({ request: z.string().uuid(), generation: z.number().int().nonnegative() });
const resolveSchema = z.object({ action: z.enum(['shortlist', 'skip']), occurrence: z.string().uuid() });
function readBox(rows: unknown[]) {
  const catches = rows as CatchOccurrence[];
  return { ids: catches.map((row) => row.jobId), catches };
}

/** Compare the exact validated admission inputs inside the conditional write. Profile edits
 * and job rescoring/relocation between the JS check and D1 commit must conflict rather than
 * admitting a now-different role. NULL-safe comparison also covers the initial no-profile case.
 */
// Existing indexed job events monotonically identify the decision/removal history.
const GENERATION =
  "(SELECT count(*) FROM job_events e WHERE e.job_id=j.id AND e.kind IN ('triage','removed'))";
const SNAPSHOT = `j.id = ? AND j.location IS ? AND j.source_type IS ? AND j.fit_score IS ?
  AND j.title IS ? AND j.company IS ? AND ${GENERATION} = ?
  AND (SELECT id FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1) IS ?
  AND (SELECT body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1) IS ?`;
const CAN_STOW = `${SNAPSHOT} AND ${CATCH_ELIGIBLE} AND NOT ${HELD}
  AND COALESCE((SELECT json_array_length(value_json) FROM settings WHERE key = '${CATCH_KEY}'), 0) < ${CATCH_LIMIT}`;

export const catchBox = new Hono<AppBindings>()
  .get('/catch-box', async (c) => {
    const { results } = await readCatchBox(c.env.DB).all<CatchOccurrence>();
    return c.json(readBox(results));
  })
  .get('/catch-box/:id/intent', async (c) => {
    const row = await c.env.DB.prepare(`SELECT ${GENERATION} AS generation FROM jobs j WHERE j.id=?`)
      .bind(c.req.param('id'))
      .first<{ generation: number }>();
    if (!row) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    c.header('Cache-Control', 'no-store');
    return c.json(row);
  })
  .post('/catch-box/:id', jsonBody(stowSchema), async (c) => {
    const id = c.req.param('id');
    const { request, generation } = await parseBody(c, stowSchema);
    const db = c.env.DB;
    // Every acknowledged request maps immutably to the authoritative occurrence.
    // A duplicate from another device records an alias, not a second catch.
    const receiptSql = `SELECT target AS jobId, json_extract(detail_json,'$.occurrence') AS occurrence FROM audit_log
      WHERE action IN ('catch.stow','catch.stow.alias') AND json_extract(detail_json,'$.request') = ? LIMIT 1`;
    const receipt = () => db.prepare(receiptSql).bind(request);
    const generationCurrent = () =>
      db.prepare(`SELECT 1 FROM jobs j WHERE j.id=? AND ${GENERATION}=?`).bind(id, generation);
    const stale = (box: ReturnType<typeof readBox>) =>
      new HttpError(409, 'That catch changed. Recheck the haul.', 'CATCH_GENERATION_CHANGED', box);
    const record = (expected: string | null = null) =>
      db
        .prepare(`INSERT INTO audit_log (id,actor,action,target,detail_json)
      SELECT ?,?,CASE WHEN json_extract(h.value,'$.occurrence')=? THEN 'catch.stow' ELSE 'catch.stow.alias' END,
      j.id,json_object('request',?,'occurrence',json_extract(h.value,'$.occurrence'))
      FROM settings s,json_each(s.value_json) h JOIN jobs j ON j.id=json_extract(h.value,'$.jobId')
      WHERE s.key=? AND j.id=? AND ${GENERATION}=? AND (? IS NULL OR json_extract(h.value,'$.occurrence')=?) AND ${CATCH_PENDING} AND NOT EXISTS (${receiptSql})`)
        .bind(
          newId(),
          c.get('user'),
          request,
          request,
          CATCH_KEY,
          id,
          generation,
          expected,
          expected,
          request,
        );
    const check = (box: ReturnType<typeof readBox>, row: CatchOccurrence | undefined) => {
      if (!row) return false;
      if (row.jobId === id && box.catches.some((r) => r.jobId === id && r.occurrence === row.occurrence))
        return true;
      throw new HttpError(409, 'That catch is no longer aboard. Check the haul.', 'CATCH_NOT_HELD', box);
    };
    const [oldRead, oldReceipt] = await db.batch([readCatchBox(db), receipt()]);
    const existing = readBox(oldRead?.results ?? []);
    if (check(existing, oldReceipt?.results[0] as CatchOccurrence | undefined)) return c.json(existing);
    const job = await getJobRecord(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const config = await db
      .prepare('SELECT id, body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1')
      .first<{ id: string; body: string }>();
    const excluded = hiddenByLocation(job, configFromRow(config)?.location);
    // A new request against an already held role acknowledges the same occurrence, even after
    // location/score changes. If it disappears before the atomic alias write, fail closed.
    if (existing.ids.includes(id) || excluded) {
      const [, r, held, validGeneration] = await db.batch([
        record(existing.catches.find((held) => held.jobId === id)?.occurrence ?? null),
        receipt(),
        readCatchBox(db),
        generationCurrent(),
      ]);
      const box = readBox(held?.results ?? []);
      if (check(box, r?.results[0] as CatchOccurrence | undefined)) return c.json(box);
      if (!validGeneration?.results.length) throw stale(box);
      throw new HttpError(
        409,
        excluded ? 'Job is outside your search' : 'Catch changed. Check the haul.',
        excluded ? 'CATCH_NOT_ELIGIBLE' : 'CATCH_NOT_HELD',
        box,
      );
    }
    const snapshot = [
      id,
      job.location,
      job.source,
      job.matchScore,
      job.title,
      job.company,
      generation,
      config?.id ?? null,
      config?.body ?? null,
    ];
    const [, , , r, held, current, validGeneration] = await db.batch([
      pruneCatchBox(db),
      db
        .prepare(`INSERT INTO settings (key,value_json,updated_at)
        SELECT ?,json_array(json_object('jobId',j.id,'occurrence',?)),? FROM jobs j WHERE ${CAN_STOW}
        AND NOT EXISTS (${receiptSql})
        ON CONFLICT (key) DO UPDATE SET value_json=json_insert(settings.value_json,'$[#]',json_object('jobId',?,'occurrence',?)),
        updated_at=excluded.updated_at`)
        .bind(CATCH_KEY, request, nowIso(), ...snapshot, request, id, request),
      record(),
      receipt(),
      readCatchBox(db),
      db.prepare(`SELECT 1 AS valid FROM jobs j WHERE ${SNAPSHOT} AND ${CATCH_ELIGIBLE}`).bind(...snapshot),
      generationCurrent(),
    ]);
    const box = readBox(held?.results ?? []);
    if (check(box, r?.results[0] as CatchOccurrence | undefined)) return c.json(box);
    if (!validGeneration?.results.length) throw stale(box);
    if (!current?.results.length)
      throw new HttpError(
        409,
        'Catch changed. Check the posting and try again.',
        'CATCH_SNAPSHOT_CHANGED',
        box,
      );
    if (box.ids.length === CATCH_LIMIT)
      throw new HttpError(
        409,
        'Catch box is full. Unload it at the Wheelhouse, or read or keep this role now.',
        'CATCH_BOX_FULL',
        box,
      );
    throw new HttpError(409, 'Job is no longer eligible to be caught', 'CATCH_NOT_ELIGIBLE', box);
  })
  .post('/catch-box/:id/resolve', jsonBody(resolveSchema), async (c) => {
    const id = c.req.param('id');
    const { action, occurrence } = await parseBody(c, resolveSchema);
    const db = c.env.DB;
    const next = action === 'shortlist' ? 'shortlisted' : 'skipped';
    const guard = `j.id = ? AND ${CATCH_PENDING} AND ${OCCURRENCE_HELD}`;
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
      db.prepare('SELECT triage_status AS currentStatus FROM jobs WHERE id=?').bind(id),
    );
    const results = await db.batch(statements);
    const receipt = results.at(-3)?.results[0] as { action: string } | undefined;
    const box = readBox(results.at(-2)?.results ?? []);
    const current = results.at(-1)?.results[0] as { currentStatus: TriageStatus } | undefined;
    // Receipt belongs to a particular occurrence, independent of later job restores/re-stows.
    // Opposite stale decisions cannot become new writes or successful retries.
    if (receipt?.action !== `job.${action}`)
      throw new HttpError(409, 'Catch is no longer on board', 'CATCH_NOT_HELD', box);
    return c.json({ ...box, status: next, currentStatus: current?.currentStatus ?? null } as const);
  });
