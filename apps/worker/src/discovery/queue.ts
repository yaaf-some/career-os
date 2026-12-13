/**
 * The discovery queue is the existing `fetch_tasks` table (ADR-025 section 5a), not a
 * Cloudflare Queue. A task is a board scan of one `sources` row. Enqueueing and claiming
 * are single statements where possible, to stay inside D1's per-invocation query budget.
 */
export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 5 * 60 * 1000;

/**
 * A source is scanned only when its provider-level policy row is enabled and its terms
 * were read (ADR-025 section 3). Shared by enqueueing and by the gate at processing time.
 */
export const GATE_FROM = `sources s JOIN source_policy p ON p.provider = s.provider AND p.board = ''`;
export const GATE_WHERE = `s.enabled = 1 AND p.enabled = 1 AND p.terms_status = 'read'`;

export interface Gate {
  sourceId: string;
  company: string;
  provider: string;
  boardId: string | null;
  careersUrl: string;
  policyId: string;
  dailyCap: number | null;
  /** The source's own settings (a feed's search terms), as stored JSON. */
  optionsJson: string | null;
}

export async function gateFor(db: D1Database, sourceId: string): Promise<Gate | null> {
  const row = await db
    .prepare(
      `SELECT s.id AS sourceId, s.company, s.provider, s.board_id AS boardId, s.careers_url AS careersUrl,
              p.id AS policyId, p.daily_cap AS dailyCap, s.options_json AS optionsJson
       FROM ${GATE_FROM} WHERE s.id = ? AND ${GATE_WHERE}`,
    )
    .bind(sourceId)
    .first<Gate>();
  return row ?? null;
}

export interface EnqueueOptions {
  priority: number;
  /** One source only ("Scan now" for a single company). */
  sourceId?: string;
  /** Only sources not scanned since this ISO time (the daily cron). */
  dueBefore?: string;
  now: string;
}

/**
 * Inserts one queued task per gated source that has no task already queued or leased.
 * Returns the number of tasks inserted. One statement, whatever the number of sources.
 */
export async function enqueueScans(db: D1Database, opts: EnqueueOptions): Promise<number> {
  const conditions = [
    GATE_WHERE,
    `NOT EXISTS (SELECT 1 FROM fetch_tasks t WHERE t.target = s.id AND t.kind = 'board_scan' AND t.state IN ('queued', 'leased'))`,
  ];
  const binds: unknown[] = [opts.priority, opts.now, opts.now];
  if (opts.sourceId !== undefined) {
    conditions.push('s.id = ?');
    binds.push(opts.sourceId);
  }
  if (opts.dueBefore !== undefined) {
    conditions.push('(s.last_scanned_at IS NULL OR s.last_scanned_at < ?)');
    binds.push(opts.dueBefore);
  }
  const result = await db
    .prepare(
      `INSERT INTO fetch_tasks (id, kind, source_policy_id, target, state, priority, attempts, created_at, updated_at)
       SELECT lower(hex(randomblob(16))), 'board_scan', p.id, s.id, 'queued', ?, 0, ?, ?
       FROM ${GATE_FROM} WHERE ${conditions.join(' AND ')}`,
    )
    .bind(...binds)
    .run();
  return result.meta.changes ?? 0;
}

export interface ClaimedTask {
  id: string;
  target: string;
  attempts: number;
}

/**
 * Claims up to `limit` tasks whose lease has lapsed (or was never set), highest priority
 * first. A task whose attempts are used up is failed instead of claimed. Each claim is a
 * conditional update, so two invocations cannot both take one task.
 */
export async function claimTasks(db: D1Database, now: string, limit: number): Promise<ClaimedTask[]> {
  const { results } = await db
    .prepare(
      `SELECT id, target, attempts FROM fetch_tasks
       WHERE kind = 'board_scan' AND state IN ('queued', 'leased')
         AND (lease_expires_at IS NULL OR lease_expires_at <= ?)
       ORDER BY priority DESC, created_at, id LIMIT ?`,
    )
    .bind(now, limit)
    .all<ClaimedTask>();

  const claimed: ClaimedTask[] = [];
  for (const task of results) {
    if (task.attempts >= MAX_ATTEMPTS) {
      await finishTask(db, task.id, 'failed', null, null, now);
      continue;
    }
    const leaseUntil = new Date(Date.parse(now) + LEASE_MS).toISOString();
    const update = await db
      .prepare(
        `UPDATE fetch_tasks SET state = 'leased', lease_expires_at = ?, attempts = attempts + 1, updated_at = ?
         WHERE id = ? AND state IN ('queued', 'leased') AND (lease_expires_at IS NULL OR lease_expires_at <= ?)`,
      )
      .bind(leaseUntil, now, task.id, now)
      .run();
    if ((update.meta.changes ?? 0) === 1) claimed.push({ ...task, attempts: task.attempts + 1 });
  }
  return claimed;
}

/** Ends a task: `done`, or `failed` (terminal), or `queued` again not before `notBefore`. */
export async function finishTask(
  db: D1Database,
  id: string,
  state: 'done' | 'failed' | 'queued',
  notBefore: string | null,
  resultRef: string | null,
  now: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE fetch_tasks SET state = ?, lease_expires_at = ?, result_ref = COALESCE(?, result_ref), updated_at = ?
       WHERE id = ?`,
    )
    .bind(state, notBefore, resultRef, now, id)
    .run();
}
