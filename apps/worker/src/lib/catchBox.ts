import { nowIso } from './http';
import { MIN_MATCH_SCORE } from './visibility';

/** S9-24: one bounded pending haul, separate from the unbounded job Inventory. */
export const CATCH_KEY = 'waterline_catch_box';
export const CATCH_LIMIT = 4;

/** Same score and pending-state rule as the game's Surface; a removed job is never a catch. */
export const CATCH_ELIGIBLE = `j.triage_status = 'pending_triage' AND j.fit_score >= ${MIN_MATCH_SCORE}
  AND j.archived_at IS NULL AND j.removed_reason IS NULL
  AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)`;

export const HELD = `EXISTS (SELECT 1 FROM settings s, json_each(s.value_json) h
  WHERE s.key = '${CATCH_KEY}' AND h.value = j.id)`;

export function readCatchBox(db: D1Database) {
  return db
    .prepare(
      `SELECT j.id FROM settings s, json_each(s.value_json) h JOIN jobs j ON j.id = h.value
     WHERE s.key = ? AND ${CATCH_ELIGIBLE} ORDER BY CAST(h.key AS INTEGER)`,
    )
    .bind(CATCH_KEY);
}

/** Keep the array bounded even when a job disappears or is decided from another client. */
export function pruneCatchBox(db: D1Database) {
  return db
    .prepare(
      `UPDATE settings SET value_json = (SELECT json_group_array(value) FROM
      (SELECT h.value FROM json_each(settings.value_json) h JOIN jobs j ON j.id = h.value
       WHERE ${CATCH_ELIGIBLE} ORDER BY CAST(h.key AS INTEGER))), updated_at = ?
     WHERE key = ? AND EXISTS (SELECT 1 FROM json_each(settings.value_json) h
       WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = h.value AND ${CATCH_ELIGIBLE}))`,
    )
    .bind(nowIso(), CATCH_KEY);
}

/** Called within the triage transaction, including ordinary board/Inventory decisions. */
export function removeCatchStatement(db: D1Database, id: string) {
  return db
    .prepare(
      `UPDATE settings SET value_json = json_remove(value_json,
       '$[' || (SELECT h.key FROM json_each(value_json) h WHERE h.value = ?) || ']'), updated_at = ?
     WHERE key = ? AND EXISTS (SELECT 1 FROM json_each(value_json) h WHERE h.value = ?)`,
    )
    .bind(id, nowIso(), CATCH_KEY, id);
}
