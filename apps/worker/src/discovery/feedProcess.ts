/**
 * Processes one claimed scan of an aggregator feed (feeds.ts). The same queue, policy gate, daily
 * cap, back-off, location rule and per-tick bound as a company board (process.ts), with three
 * differences:
 *
 * - A feed spans companies, so each posting brings its own company, and a posting is kept only when
 *   its title names one of the source's terms and the owner's title gates do not already drop it.
 * - Feed jobs are saved with `source_type = 'discovery'`. A feed never overwrites a job another
 *   source holds, and a feed list is never complete, so nothing is marked gone from it.
 * - A feed that needs the owner's API keys fails as "not configured" without a fetch until they are set.
 */
import { matchAmong } from '../intake/match';
import { normCompany } from '../intake/normalize';
import { canonicalKey } from '../lib/canonical';
import { newId } from '../lib/http';
import { isExcludedLocation } from '../lib/visibility';
import { type ProfileConfig, profileConfigSchema, titlePrefilter } from '../scoring/adapter';
import { type Fetcher, getBody } from './client';
import {
  FEEDS,
  type FeedPosting,
  type FeedProvider,
  type FeedSecrets,
  feedOptions,
  missingSecrets,
  titleMatches,
} from './feeds';
import {
  CONTINUE_DELAY_MS,
  contentHash,
  endOnFetchFailure,
  finishSql,
  later,
  MAX_POSTINGS_PER_TICK,
  RETRY_BASE_MS,
  type TaskOutcome,
  usageSql,
  utcDayAfter,
  zero,
} from './process';
import { type ClaimedTask, type Gate, MAX_ATTEMPTS } from './queue';

/** The owner's latest scoring config, for the title gates. Null when none is loaded: nothing is dropped. */
async function loadConfig(db: D1Database): Promise<ProfileConfig | null> {
  const row = await db
    .prepare('SELECT body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1')
    .first<{ body: string }>();
  if (!row) return null;
  try {
    return profileConfigSchema.parse(JSON.parse(row.body));
  } catch {
    return null;
  }
}

/** Rows read for the company-and-title dedupe in one scan. */
const SAME_COMPANY_ROWS = 2000;

type Work = {
  kind: 'new' | 'changed';
  posting: FeedPosting;
  key: string;
  hash: string;
  jobId: string | null;
};

export async function processFeedTask(
  db: D1Database,
  task: ClaimedTask,
  gate: Gate & { provider: FeedProvider },
  now: string,
  fetcher: Fetcher,
  secrets: FeedSecrets,
): Promise<TaskOutcome> {
  const provider = gate.provider;
  const adapter = FEEDS[provider];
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

  const missing = missingSecrets(adapter, secrets);
  if (missing.length > 0) {
    // Names only, never values. Terminal: a retry cannot set a secret.
    await db.batch([
      db
        .prepare('UPDATE sources SET last_error = ? WHERE id = ?')
        .bind(`not configured: ${missing.join(', ')}`, gate.sourceId),
      finishSql(db, task.id, 'failed', null, null, now),
    ]);
    return zero('failed');
  }

  const opts = feedOptions(gate.optionsJson, adapter);
  const runId = newId();
  await db
    .prepare(
      `INSERT INTO sync_runs (id, run_type, status, meta_json, started_at) VALUES (?, 'discovery', 'running', ?, ?)`,
    )
    .bind(runId, JSON.stringify({ provider }), now)
    .run();

  let fetches = 1;
  const first = adapter.firstRequest(gate.boardId, opts, secrets);
  let res = await getBody(fetcher, first.url, { format: first.format, headers: first.headers });
  if (!res.ok) return endOnFetchFailure(db, task, gate, runId, now, res, fetches);

  let postings: FeedPosting[];
  try {
    if (adapter.nextRequest) {
      const next = adapter.nextRequest(res.body);
      if (next === null) {
        // Nothing to read yet (no thread this month): a clean, empty run.
        await db.batch([
          db
            .prepare(
              `UPDATE sync_runs SET status = 'succeeded', items_fetched = 0, finished_at = ? WHERE id = ?`,
            )
            .bind(now, runId),
          db
            .prepare('UPDATE sources SET last_scanned_at = ?, last_error = NULL WHERE id = ?')
            .bind(now, gate.sourceId),
          usageSql(db, day, { requests: fetches, [`fetch.${provider}`]: fetches }),
          finishSql(db, task.id, 'done', null, runId, now),
        ]);
        return { ...zero('done'), fetches };
      }
      fetches++;
      res = await getBody(fetcher, next.url, { format: next.format, headers: next.headers });
      if (!res.ok) return endOnFetchFailure(db, task, gate, runId, now, res, fetches);
    }
    postings = adapter.parse(res.body);
  } catch {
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

  // Code first: the feed's terms, the owner's location rule and title gates, before any write.
  const config = await loadConfig(db);
  let filtered = 0;
  const candidates: FeedPosting[] = [];
  for (const p of postings) {
    if (
      !titleMatches(p.title, opts.terms) ||
      isExcludedLocation(p.location) ||
      (config && titlePrefilter(p.title, config))
    ) {
      filtered++;
      continue;
    }
    candidates.push(p);
  }

  const keys = [...new Set(candidates.map((p) => canonicalKey(p.url)))];
  const { results: existingRows } = await db
    .prepare(
      `SELECT id, canonical_key AS key, source_type AS sourceType, source_id AS sourceId, content_hash AS contentHash
       FROM jobs WHERE canonical_key IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(keys))
    .all<{
      id: string;
      key: string;
      sourceType: string;
      sourceId: string | null;
      contentHash: string | null;
    }>();
  const byKey = new Map(existingRows.map((r) => [r.key, r]));

  // Cross-source dedupe (intake/match.ts): one read of the jobs at these companies, narrowed in
  // SQL by each company's longest word, then matched whole in code by matchAmong.
  const companyWords = [
    ...new Set(
      candidates
        .filter((p) => !byKey.has(canonicalKey(p.url)))
        .map(
          (p) =>
            normCompany(p.company)
              .split(' ')
              .sort((a, b) => b.length - a.length)[0] ?? '',
        )
        .filter((w) => w.length >= 2),
    ),
  ];
  const sameCompanyRows =
    companyWords.length === 0
      ? []
      : ((
          await db
            .prepare(
              `SELECT DISTINCT j.id, j.company, j.title, j.location FROM jobs j, json_each(?) w
               WHERE instr(lower(j.company), w.value) > 0 LIMIT ${SAME_COMPANY_ROWS}`,
            )
            .bind(JSON.stringify(companyWords))
            .all<{ id: string; company: string; title: string; location: string | null }>()
        ).results ?? []);

  const seen = new Set<string>();
  const work: Work[] = [];
  let remaining = false;
  for (const posting of candidates) {
    const key = canonicalKey(posting.url);
    if (seen.has(key)) {
      filtered++;
      continue;
    }
    seen.add(key);
    const existing = byKey.get(key);
    const hash = await contentHash(posting.externalId, posting.changeKey);
    let kind: Work['kind'] = 'new';
    if (!existing && matchAmong(posting, sameCompanyRows) !== null) {
      // The same job is already here from another source (the employer's board, the owner).
      // A 'similar' match is skipped too: a feed never adds what might be a duplicate.
      filtered++;
      continue;
    }
    if (existing) {
      // Only this feed's own row is ever updated; the owner's and other sources' rows are left alone.
      if (
        existing.sourceType !== 'discovery' ||
        existing.sourceId !== gate.sourceId ||
        existing.contentHash === hash
      ) {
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

  const statements: D1PreparedStatement[] = [];
  let inserted = 0;
  let changed = 0;
  for (const item of work) {
    const p = item.posting;
    if (item.kind === 'new') {
      const id = newId();
      inserted++;
      statements.push(
        db
          .prepare(
            `INSERT INTO jobs (id, canonical_key, url, company, title, location, workplace_type, salary_min, salary_max,
                               salary_currency, posted_at, jd_text, source_type, source_id, triage_status, content_hash,
                               first_seen_at, last_seen_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovery', ?, 'pending_triage', ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            item.key,
            p.url.toString(),
            p.company,
            p.title,
            p.location,
            p.workplaceType,
            p.salaryMin,
            p.salaryMax,
            p.salaryCurrency,
            p.postedAt,
            p.description,
            gate.sourceId,
            item.hash,
            now,
            now,
            now,
            now,
          ),
        db
          .prepare(
            `INSERT INTO job_events (id, job_id, kind, from_value, to_value) VALUES (?, ?, 'created', NULL, 'pending_triage')`,
          )
          .bind(newId(), id),
      );
    } else {
      changed++;
      statements.push(
        db
          .prepare(
            `UPDATE jobs SET title = ?, location = ?, workplace_type = ?, posted_at = ?, jd_text = COALESCE(?, jd_text),
                             content_hash = ?, last_seen_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(
            p.title,
            p.location,
            p.workplaceType,
            p.postedAt,
            p.description,
            item.hash,
            now,
            now,
            item.jobId,
          ),
      );
    }
  }

  const status: TaskOutcome['status'] = remaining ? 'requeued' : 'done';
  statements.push(
    usageSql(db, day, {
      requests: fetches,
      [`fetch.${provider}`]: fetches,
      rows_written: inserted + changed,
    }),
    db
      .prepare(
        `UPDATE sync_runs SET status = 'succeeded', items_fetched = ?, items_ingested = ?, items_filtered = ?, items_errored = 0,
                              error_message = NULL, finished_at = ? WHERE id = ?`,
      )
      .bind(postings.length, inserted + changed, filtered, now, runId),
  );
  if (remaining) {
    statements.push(finishSql(db, task.id, 'queued', later(now, CONTINUE_DELAY_MS), runId, now));
  } else {
    statements.push(
      db
        .prepare('UPDATE sources SET last_scanned_at = ?, last_error = NULL WHERE id = ?')
        .bind(now, gate.sourceId),
      finishSql(db, task.id, 'done', null, runId, now),
    );
  }

  try {
    await db.batch(statements);
  } catch {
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
      status,
    }),
  );
  return { status, fetched: postings.length, inserted, changed, filtered, errored: 0, fetches };
}
