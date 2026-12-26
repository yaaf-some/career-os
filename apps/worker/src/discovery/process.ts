import { invalidatePostingEvidence } from '../extract/invalidate';
/**
 * Processes one claimed board-scan task (ADR-025 section 5c). One list call, then at most
 * MAX_POSTINGS_PER_TICK new or changed postings are written, each with at most one detail
 * call. A board with more work is re-queued, not stretched: the next tick lists it again,
 * and the postings already written now match by hash and are skipped.
 */
import { arrivalMark, loadTitleConfig } from '../extract/prefilter';
import { canonicalKey, hostLabel } from '../lib/canonical';
import { clearCatchIds } from '../lib/catchBox';
import { newId } from '../lib/http';
import { isExcludedLocation } from '../lib/visibility';
import { ADAPTERS, type Adapter, isProvider, isValidBoard, type Posting, type Provider } from './adapters';
import { type Fetcher, type FetchOutcome, getJson } from './client';
import { processFeedTask } from './feedProcess';
import { type FeedSecrets, isFeedProvider } from './feeds';
import { type ClaimedTask, type Gate, gateFor, MAX_ATTEMPTS } from './queue';

/**
 * Sized so a full tick stays inside D1's 50-queries-per-invocation budget. Per tick the
 * fixed overhead is about 10 statements, and each new posting costs 2 (job and event),
 * each changed one 1, plus up to 4 for the dead-posting check: 10 + 2 x 16 + 4 = 46.
 */
export const MAX_POSTINGS_PER_TICK = 16;
export const MAX_DETAIL_FETCHES = 40;
export const RETRY_BASE_MS = 15 * 60 * 1000;
export const CONTINUE_DELAY_MS = 2 * 60 * 1000;

export interface TaskOutcome {
  status: 'done' | 'partial' | 'requeued' | 'failed';
  fetched: number;
  inserted: number;
  changed: number;
  filtered: number;
  errored: number;
  fetches: number;
}

export const zero = (status: TaskOutcome['status']): TaskOutcome => ({
  status,
  fetched: 0,
  inserted: 0,
  changed: 0,
  filtered: 0,
  errored: 0,
  fetches: 0,
});

/** Lowercase hex SHA-256 of the posting's id and change key. Used for change detection only. */
export async function contentHash(externalId: string, changeKey: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${externalId}\n${changeKey}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The board token: the stored one, else what the adapter reads from the careers link (by
 * default its first path segment). An adapter can hold a token to a stricter test.
 */
export function boardFor(gate: Gate, adapter?: Adapter): string | null {
  const ok = (b: string | null | undefined): b is string =>
    typeof b === 'string' && isValidBoard(b) && (adapter?.acceptsBoard?.(b) ?? true);
  if (ok(gate.boardId)) return gate.boardId;
  try {
    const url = new URL(gate.careersUrl);
    const fromUrl = adapter?.boardFromUrl
      ? adapter.boardFromUrl(url)
      : url.pathname.split('/').find((s) => s !== '');
    return ok(fromUrl) ? fromUrl : null;
  } catch {
    return null;
  }
}

export const utcDayAfter = (now: string): string => {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
};

export const later = (now: string, ms: number): string => new Date(Date.parse(now) + ms).toISOString();

interface ExistingJob {
  id: string;
  sourceType: string;
  contentHash: string | null;
  removedReason: string | null;
}

/**
 * Dead-posting check (2026-12-10). When one scan read a board's whole list and a job this board
 * saved earlier is no longer in it, the posting is gone: the job is removed from the lists with
 * reason 'gone' (the same soft removal as the owner's, so Undo or the posting coming back
 * restores it). Never touches a job the owner has acted on, and does nothing when the list looks
 * wrong (empty, or it would remove more than half the board's open jobs at once).
 */
export const GONE_MIN_LIVE = 4;

async function goneStatements(
  db: D1Database,
  sourceId: string,
  keys: string[],
  now: string,
): Promise<D1PreparedStatement[]> {
  if (keys.length === 0) return [];
  const { results: gone } = await db
    .prepare(
      `SELECT j.id, (SELECT count(*) FROM jobs l WHERE l.source_id = ?1 AND l.source_type = 'ats_board' AND l.removed_reason IS NULL) AS live
       FROM jobs j
       WHERE j.source_id = ?1 AND j.source_type = 'ats_board' AND j.removed_reason IS NULL
         AND j.triage_status IN ('pending_scoring', 'pending_triage')
         AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)
         AND j.canonical_key NOT IN (SELECT value FROM json_each(?2))`,
    )
    .bind(sourceId, JSON.stringify(keys))
    .all<{ id: string; live: number }>();
  const first = gone[0];
  if (!first) return [];
  if (first.live >= GONE_MIN_LIVE && gone.length * 2 > first.live) {
    console.log(
      JSON.stringify({ event: 'discovery_gone_skipped', candidates: gone.length, live: first.live }),
    );
    return [];
  }
  const ids = JSON.stringify(gone.map((g) => g.id));
  const eligible = `id IN (SELECT value FROM json_each(?)) AND removed_reason IS NULL
    AND triage_status IN ('pending_scoring','pending_triage')
    AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id=jobs.id)`;
  return [
    db
      .prepare(`INSERT INTO job_events (id,job_id,kind,from_value,to_value)
      SELECT lower(hex(randomblob(16))),id,'removed',NULL,'gone' FROM jobs WHERE ${eligible}`)
      .bind(ids),
    db
      .prepare(`UPDATE jobs SET archived_at=?,removed_reason='gone',updated_at=? WHERE ${eligible}`)
      .bind(now, now, ids),
    clearCatchIds(
      db,
      gone.map((g) => g.id),
      true,
    ),
  ];
}

/** Jobs a scan removed as gone whose posting is listed again: back on the lists. */
function reappearedStatements(db: D1Database, ids: string[], now: string): D1PreparedStatement[] {
  if (ids.length === 0) return [];
  const json = JSON.stringify(ids);
  return [
    clearCatchIds(db, ids, true),
    db
      .prepare(`INSERT INTO job_events (id,job_id,kind,from_value,to_value)
      SELECT lower(hex(randomblob(16))),id,'removed','gone','back' FROM jobs
      WHERE removed_reason='gone' AND id IN (SELECT value FROM json_each(?))`)
      .bind(json),
    db
      .prepare(`UPDATE jobs SET archived_at=NULL,removed_reason=NULL,updated_at=?
      WHERE removed_reason='gone' AND id IN (SELECT value FROM json_each(?))`)
      .bind(now, json),
  ];
}

type Work = { kind: 'new' | 'changed'; posting: Posting; key: string; hash: string; jobId: string | null };

/** The statement that ends a task. Run inside the task's final batch. */
export const finishSql = (
  db: D1Database,
  id: string,
  state: 'done' | 'failed' | 'queued',
  notBefore: string | null,
  runId: string | null,
  now: string,
) =>
  db
    .prepare(
      `UPDATE fetch_tasks SET state = ?, lease_expires_at = ?, result_ref = COALESCE(?, result_ref), updated_at = ? WHERE id = ?`,
    )
    .bind(state, notBefore, runId, now, id);

export const usageSql = (db: D1Database, day: string, values: Record<string, number>) => {
  const entries = Object.entries(values);
  const placeholders = entries.map(() => '(?, ?, ?)').join(', ');
  const binds = entries.flatMap(([metric, value]) => [day, metric, value]);
  return db
    .prepare(
      `INSERT INTO usage_daily (day, metric, value) VALUES ${placeholders}
       ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value`,
    )
    .bind(...binds);
};

/** A failed fetch: a 429 backs off for the server's Retry-After, a block is terminal, a fault retries with backoff. */
export async function endOnFetchFailure(
  db: D1Database,
  task: ClaimedTask,
  gate: Gate,
  runId: string,
  now: string,
  failure: Exclude<FetchOutcome, { ok: true }>,
  fetches: number,
): Promise<TaskOutcome> {
  const day = now.slice(0, 10);
  let state: 'failed' | 'queued' = 'failed';
  let notBefore: string | null = null;
  let runError: string;
  let lastError: string;
  if (failure.kind === 'rate_limited') {
    state = 'queued';
    notBefore = later(now, failure.retryAfterSec * 1000);
    runError = 'rate limited (HTTP 429); backing off';
    lastError = 'rate limited';
  } else if (failure.kind === 'blocked') {
    runError = `blocked (HTTP ${failure.status}); not retried`;
    lastError = `HTTP ${failure.status}`;
  } else {
    if (task.attempts < MAX_ATTEMPTS) {
      state = 'queued';
      notBefore = later(now, RETRY_BASE_MS * task.attempts);
    }
    runError = `request failed (${failure.status ?? failure.reason})`;
    lastError = failure.status ? `HTTP ${failure.status}` : 'request failed';
  }
  await db.batch([
    db
      .prepare(
        `UPDATE sync_runs SET status = 'failed', items_fetched = 0, error_message = ?, finished_at = ? WHERE id = ?`,
      )
      .bind(runError, now, runId),
    db.prepare('UPDATE sources SET last_error = ? WHERE id = ?').bind(lastError, gate.sourceId),
    usageSql(db, day, { requests: fetches, [`fetch.${gate.provider}`]: fetches }),
    finishSql(db, task.id, state, notBefore, runId, now),
  ]);
  return { ...zero(state === 'queued' ? 'requeued' : 'failed'), fetches };
}

export async function processBoardTask(
  db: D1Database,
  task: ClaimedTask,
  now: string,
  fetcher: Fetcher,
  secrets: FeedSecrets = {},
): Promise<TaskOutcome> {
  const gate = await gateFor(db, task.target);
  // An aggregator feed (feeds.ts) runs through the same queue and gate, with its own processing.
  if (gate && isFeedProvider(gate.provider)) {
    return processFeedTask(db, task, { ...gate, provider: gate.provider }, now, fetcher, secrets);
  }
  if (!gate || !isProvider(gate.provider)) {
    // Disabled, unclear or forbidden since it was queued: never fetched (ADR-025 section 3).
    await finishSql(db, task.id, 'failed', null, null, now).run();
    return zero('failed');
  }
  const provider: Provider = gate.provider;
  const day = now.slice(0, 10);

  if (gate.dailyCap !== null) {
    const used = await db
      .prepare('SELECT value FROM usage_daily WHERE day = ? AND metric = ?')
      .bind(day, `fetch.${provider}`)
      .first<{ value: number }>();
    if ((used?.value ?? 0) >= gate.dailyCap) {
      await finishSql(db, task.id, 'queued', utcDayAfter(now), null, now).run();
      return zero('requeued');
    }
  }

  const adapter = ADAPTERS[provider];
  const board = boardFor(gate, adapter);
  if (!board) {
    await finishSql(db, task.id, 'failed', null, null, now).run();
    return zero('failed');
  }

  const runId = newId();
  await db
    .prepare(
      `INSERT INTO sync_runs (id, run_type, status, meta_json, started_at) VALUES (?, 'discovery', 'running', ?, ?)`,
    )
    .bind(runId, JSON.stringify({ provider }), now)
    .run();

  let fetches = 1;
  const list = await getJson(fetcher, adapter.listUrl(board));
  if (!list.ok) return endOnFetchFailure(db, task, gate, runId, now, list, fetches);

  let postings: Posting[];
  let listComplete = true;
  try {
    postings = adapter.parseList(list.body);
    listComplete = adapter.isComplete ? adapter.isComplete(list.body) : true;
  } catch {
    // A shape we do not recognise will not fix itself on retry: fail, record, do not guess.
    await db.batch([
      db
        .prepare(
          `UPDATE sync_runs SET status = 'failed', error_message = 'unexpected list shape', finished_at = ? WHERE id = ?`,
        )
        .bind(now, runId),
      db
        .prepare('UPDATE sources SET last_error = ? WHERE id = ?')
        .bind('unexpected list shape', gate.sourceId),
      usageSql(db, day, { requests: fetches, [`fetch.${provider}`]: fetches }),
      finishSql(db, task.id, 'failed', null, runId, now),
    ]);
    return { ...zero('failed'), fetches };
  }

  // The owner's config: the home for the location rule and the title gates for new postings.
  const config = await loadTitleConfig(db);
  const home = config?.location ?? null;

  // Dedupe against the whole list in one statement: keys passed as a JSON array.
  const keys = [...new Set(postings.map((p) => canonicalKey(p.url)))];
  const { results: existingRows } = await db
    .prepare(
      `SELECT id, canonical_key AS key, source_type AS sourceType, content_hash AS contentHash, removed_reason AS removedReason
       FROM jobs WHERE canonical_key IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(keys))
    .all<ExistingJob & { key: string }>();
  const byKey = new Map(existingRows.map((r) => [r.key, r]));

  const seen = new Set<string>();
  const work: Work[] = [];
  let filtered = 0;
  let remaining = false;
  for (const posting of postings) {
    // Never saved: a location the owner excluded (lib/visibility.ts).
    if (isExcludedLocation(posting.location, home)) {
      filtered++;
      continue;
    }
    const key = canonicalKey(posting.url);
    if (seen.has(key)) {
      filtered++;
      continue;
    }
    seen.add(key);
    const existing = byKey.get(key);
    let kind: Work['kind'];
    let hash: string;
    if (!existing) {
      kind = 'new';
      hash = await contentHash(posting.externalId, posting.changeKey);
    } else if (existing.sourceType !== 'ats_board') {
      // The owner's own entry, or another source's: never overwritten.
      filtered++;
      continue;
    } else {
      hash = await contentHash(posting.externalId, posting.changeKey);
      if (existing.contentHash === hash) {
        filtered++;
        continue;
      }
      kind = 'changed';
    }
    if (work.length >= MAX_POSTINGS_PER_TICK) {
      remaining = true;
      break;
    }
    work.push({ kind, posting, key, hash, jobId: existing?.id ?? null });
  }

  // Detail calls only for new or changed postings, and only where the list lacks text.
  let errored = 0;
  const descriptions = new Map<number, string | null>();
  let detailCalls = 0;
  for (let i = 0; i < work.length; i++) {
    const item = work[i];
    if (!item || !adapter.needsDetail || item.posting.description !== null) continue;
    if (detailCalls >= MAX_DETAIL_FETCHES) break;
    detailCalls++;
    fetches++;
    const detail = await getJson(fetcher, adapter.detailUrl(board, item.posting.externalId));
    if (!detail.ok && detail.kind === 'rate_limited') {
      // Stop the whole task and write nothing from this batch: the retry starts clean.
      return endOnFetchFailure(db, task, gate, runId, now, detail, fetches);
    }
    if (detail.ok) {
      descriptions.set(i, adapter.parseDetail(detail.body));
    } else {
      errored++;
      descriptions.set(i, null);
    }
  }

  const statements: D1PreparedStatement[] = [];
  let inserted = 0;
  let changed = 0;
  // A new posting whose title the owner's gates drop is marked as it is saved (extract/prefilter.ts).
  const titleConfig = config;
  for (let i = 0; i < work.length; i++) {
    const item = work[i];
    if (!item) continue;
    const p = item.posting;
    const description = p.description ?? descriptions.get(i) ?? null;
    if (item.kind === 'new') {
      const id = newId();
      inserted++;
      statements.push(
        db
          .prepare(
            `INSERT INTO jobs (id, canonical_key, url, company, title, location, workplace_type, posted_at, jd_text,
                               source_type, source_id, triage_status, content_hash, first_seen_at, last_seen_at,
                               created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ats_board', ?, 'pending_triage', ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            item.key,
            p.url.toString(),
            gate.company || hostLabel(p.url),
            p.title,
            p.location,
            p.workplaceType,
            p.postedAt,
            description,
            gate.sourceId,
            item.hash,
            now,
            now,
            now,
            now,
          ),
      );
      statements.push(
        db
          .prepare(
            `INSERT INTO job_events (id, job_id, kind, from_value, to_value) VALUES (?, ?, 'created', NULL, 'pending_triage')`,
          )
          .bind(newId(), id),
        ...arrivalMark(db, { id, title: p.title }, titleConfig, now),
      );
    } else {
      changed++;
      statements.push(
        ...invalidatePostingEvidence(db, item.jobId, description, p.title),
        db
          .prepare(
            `UPDATE jobs SET title = ?, location = ?, workplace_type = ?, posted_at = ?,
                             jd_text = COALESCE(?, jd_text), content_hash = ?, last_seen_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(
            p.title,
            p.location,
            p.workplaceType,
            p.postedAt,
            description,
            item.hash,
            now,
            now,
            item.jobId,
          ),
      );
    }
  }

  // The dead-posting check. Only a scan that saw the whole list can say a posting is gone.
  statements.push(
    ...reappearedStatements(
      db,
      existingRows.filter((r) => r.removedReason === 'gone').map((r) => r.id),
      now,
    ),
  );
  // A list cut at a page limit (SmartRecruiters over 100) cannot say a posting is gone.
  if (!remaining && listComplete) statements.push(...(await goneStatements(db, gate.sourceId, keys, now)));

  const status: TaskOutcome['status'] = remaining ? 'requeued' : errored > 0 ? 'partial' : 'done';
  const runStatus = errored > 0 ? 'partial' : 'succeeded';
  statements.push(
    usageSql(db, day, {
      requests: fetches,
      [`fetch.${provider}`]: fetches,
      rows_written: inserted + changed,
    }),
    db
      .prepare(
        `UPDATE sync_runs SET status = ?, items_fetched = ?, items_ingested = ?, items_filtered = ?, items_errored = ?,
                              error_message = NULL, finished_at = ? WHERE id = ?`,
      )
      .bind(runStatus, postings.length, inserted + changed, filtered, errored, now, runId),
  );
  if (remaining) {
    statements.push(finishSql(db, task.id, 'queued', later(now, CONTINUE_DELAY_MS), runId, now));
  } else {
    statements.push(
      db
        .prepare(`UPDATE sources SET last_scanned_at = ?, last_error = ? WHERE id = ?`)
        .bind(now, errored > 0 ? 'some postings could not be read' : null, gate.sourceId),
      finishSql(db, task.id, 'done', null, runId, now),
    );
  }

  try {
    await db.batch(statements);
  } catch {
    // A conflicting write (a race with a manual add) rolls the batch back. Retry later.
    await db.batch([
      db
        .prepare(
          `UPDATE sync_runs SET status = 'failed', error_message = 'write failed; rolled back', finished_at = ? WHERE id = ?`,
        )
        .bind(now, runId),
      finishSql(
        db,
        task.id,
        task.attempts < MAX_ATTEMPTS ? 'queued' : 'failed',
        later(now, RETRY_BASE_MS),
        runId,
        now,
      ),
    ]);
    return { ...zero('requeued'), fetched: postings.length, fetches, errored: work.length };
  }

  console.log(
    JSON.stringify({
      event: 'discovery_task',
      provider,
      fetched: postings.length,
      inserted,
      changed,
      filtered,
      errored,
      status,
    }),
  );
  return { status, fetched: postings.length, inserted, changed, filtered, errored, fetches };
}
