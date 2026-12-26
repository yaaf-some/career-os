import { nowIso } from '../lib/http';
import { EXTRACT_ENGINE_VERSION } from './signals';

// Internal run-model prefix records that this ID has been edited. Keep it across
// completed/failing extractions so pre-edit legacy operator submissions cannot revive old work.
export const POSTING_CHANGED = 'posting-changed:';

/** Derived evidence belongs to the exact posting the extractor saw. Run immediately before
 * the source write in the SAME D1 batch; unchanged text and missing discovery text preserve it.
 * Historical fit results and saved documents are not deleted or rewritten. */
export function invalidatePostingEvidence(
  db: D1Database,
  id: string | null,
  nextText: string | null,
  nextTitle: string | null = null,
  onlyEmpty = false,
): D1PreparedStatement[] {
  if (!id || (nextText === null && nextTitle === null)) return [];
  const changed = `EXISTS (SELECT 1 FROM jobs j WHERE j.id = ?
    AND ((? IS NOT NULL AND j.jd_text IS NOT ?) OR (? IS NOT NULL AND j.title IS NOT ?))
    ${onlyEmpty ? "AND (j.jd_text IS NULL OR trim(j.jd_text) = '')" : ''})`;
  const args = [id, nextText, nextText, nextTitle, nextTitle];
  const now = nowIso();
  return [
    ...['job_requirements', 'job_signals'].map((table) =>
      db
        .prepare(`DELETE FROM ${table} WHERE job_id = ? AND engine_version = ? AND ${changed}`)
        .bind(id, EXTRACT_ENGINE_VERSION, ...args),
    ),
    db
      .prepare(`INSERT INTO extraction_runs (job_id, engine_version, status, model, created_at, updated_at)
       SELECT ?, ?, 'signals', ?, ?, ? WHERE ${changed}
       ON CONFLICT (job_id, engine_version) DO UPDATE SET status = 'signals', model = excluded.model,
       signals_count = 0, requirements_kept = 0, dropped_malformed = 0, dropped_unsupported = 0,
       guard_flags = '[]', updated_at = excluded.updated_at`)
      .bind(id, EXTRACT_ENGINE_VERSION, POSTING_CHANGED, now, now, ...args),
  ];
}
