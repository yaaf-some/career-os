import { nowIso } from './http';
import { MIN_MATCH_SCORE } from './visibility';

/** S9-24: one bounded pending haul, separate from the unbounded job Inventory. */
export const CATCH_KEY = 'waterline_catch_box';
export const CATCH_LIMIT = 4;
export type CatchOccurrence = { jobId: string; occurrence: string };

/** Same score and pending-state rule as the game's Surface; a removed job is never a catch. */
export const CATCH_PENDING = `j.triage_status = 'pending_triage'
  AND j.archived_at IS NULL AND j.removed_reason IS NULL
  AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)`;
// Admission uses the surface threshold; a durably aboard role remains pending even if it is
// rescored or its location changes. It cannot silently vanish and later resurrect.
export const CATCH_ELIGIBLE = `${CATCH_PENDING} AND j.fit_score >= ${MIN_MATCH_SCORE}`;

export const HELD = `EXISTS (SELECT 1 FROM settings s, json_each(s.value_json) h
  WHERE s.key = '${CATCH_KEY}' AND json_extract(h.value, '$.jobId') = j.id)`;
export const OCCURRENCE_HELD = `EXISTS (SELECT 1 FROM settings s, json_each(s.value_json) h
  WHERE s.key = '${CATCH_KEY}' AND json_extract(h.value, '$.jobId') = j.id
    AND json_extract(h.value, '$.occurrence') = ?)`;

export function readCatchBox(db: D1Database) {
  return db
    .prepare(
      `SELECT j.id AS jobId, json_extract(h.value, '$.occurrence') AS occurrence
     FROM settings s, json_each(s.value_json) h JOIN jobs j ON j.id = json_extract(h.value, '$.jobId')
     WHERE s.key = ? AND ${CATCH_PENDING} ORDER BY CAST(h.key AS INTEGER)`,
    )
    .bind(CATCH_KEY);
}

/** Keep the array bounded even when a job disappears or is decided from another client.
 * json() restores the object JSON subtype after the ordered subquery, not a stringified object.
 */
export function pruneCatchBox(db: D1Database) {
  return db
    .prepare(
      `UPDATE settings SET value_json = (SELECT json_group_array(json(value)) FROM
      (SELECT h.value FROM json_each(settings.value_json) h
       JOIN jobs j ON j.id = json_extract(h.value, '$.jobId')
       WHERE ${CATCH_PENDING} ORDER BY CAST(h.key AS INTEGER))), updated_at = ?
     WHERE key = ? AND EXISTS (SELECT 1 FROM json_each(settings.value_json) h
       WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = json_extract(h.value, '$.jobId') AND ${CATCH_PENDING}))`,
    )
    .bind(nowIso(), CATCH_KEY);
}

/** Called within the ordinary board/Inventory triage transaction. */
export function removeCatchStatement(
  db: D1Database,
  id: string,
  guard: 'removed' | 'notPending' | null = null,
) {
  const when =
    guard === 'removed'
      ? 'AND EXISTS (SELECT 1 FROM jobs WHERE id=? AND removed_reason IS NOT NULL)'
      : guard === 'notPending'
        ? "AND EXISTS (SELECT 1 FROM jobs WHERE id=? AND triage_status <> 'pending_triage')"
        : '';
  return db
    .prepare(
      `UPDATE settings SET value_json = json_remove(value_json,
       '$[' || (SELECT h.key FROM json_each(value_json) h WHERE json_extract(h.value, '$.jobId') = ?) || ']'), updated_at = ?
     WHERE key = ? AND EXISTS (SELECT 1 FROM json_each(value_json) h WHERE json_extract(h.value, '$.jobId') = ?)
       ${when}`,
    )
    .bind(id, nowIso(), CATCH_KEY, id, ...(guard ? [id] : []));
}

/** Removes only the occurrence resolved by this transaction, never a later catch of the same job. */
export function removeOccurrenceStatement(db: D1Database, id: string, occurrence: string) {
  const match = "json_extract(h.value, '$.jobId') = ? AND json_extract(h.value, '$.occurrence') = ?";
  return db
    .prepare(
      `UPDATE settings SET value_json = json_remove(value_json,
       '$[' || (SELECT h.key FROM json_each(value_json) h WHERE ${match}) || ']'), updated_at = ?
     WHERE key = ? AND EXISTS (SELECT 1 FROM json_each(value_json) h WHERE ${match})
       AND EXISTS (SELECT 1 FROM audit_log a WHERE a.target = ?
         AND json_extract(a.detail_json, '$.via') = 'catch_box'
         AND json_extract(a.detail_json, '$.occurrence') = ?)`,
    )
    .bind(id, occurrence, nowIso(), CATCH_KEY, id, occurrence, id, occurrence);
}

// Prune all invalid occurrences in the same transaction as a removal/automatic disappearance.
// The bounded row contains at most four entries; no per-job query fan-out.
export function clearCatchIds(db: D1Database, ids: readonly string[], onlyGone = false) {
  const list = JSON.stringify(ids);
  const selected = onlyGone
    ? "SELECT j.id FROM jobs j JOIN json_each(?) h ON j.id=h.value WHERE j.removed_reason='gone'"
    : 'SELECT value FROM json_each(?)';
  return db
    .prepare(`UPDATE settings SET value_json = (SELECT json_group_array(json(value)) FROM
    (SELECT h.value FROM json_each(settings.value_json) h WHERE json_extract(h.value,'$.jobId') NOT IN
      (${selected}) ORDER BY CAST(h.key AS INTEGER))), updated_at=?
    WHERE key=? AND EXISTS (SELECT 1 FROM json_each(settings.value_json) h WHERE json_extract(h.value,'$.jobId') IN
      (${selected}))`)
    .bind(list, nowIso(), CATCH_KEY, list);
}
