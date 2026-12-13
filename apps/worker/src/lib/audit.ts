import { newId } from './http';

/** The statement for one append-only audit row (who, what, which record). Run it inside a `batch`. */
export function auditStatement(
  db: D1Database,
  actor: string,
  action: string,
  target: string | null,
  detail?: Record<string, unknown>,
): D1PreparedStatement {
  return db
    .prepare('INSERT INTO audit_log (id, actor, action, target, detail_json) VALUES (?, ?, ?, ?, ?)')
    .bind(newId(), actor, action, target, detail ? JSON.stringify(detail) : null);
}
