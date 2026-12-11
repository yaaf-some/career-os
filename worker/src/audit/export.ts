import type { Env } from '../env';

/**
 * The daily audit export (2026-12-11). Each closed UTC day of `audit_log` is written once to a
 * locked R2 bucket as `audit/<day>.jsonl`. The first line of each file names the previous file's
 * SHA-256, so the files form a chain: an edit to an old row, or a missing day, breaks every hash
 * after it. The bucket's lock (infra/audit.tf) refuses overwrites and deletes for 400 days, so not
 * even this Worker, or anyone holding its deploy token, can rewrite the past quietly.
 *
 * It runs on its own Cron, just after midnight UTC, so it never shares the discovery tick's
 * subrequest budget. A day with no rows still gets a file, so the chain has no gaps.
 */
export const AUDIT_CRON = '30 0 * * *';
export const AUDIT_PREFIX = 'audit/';
export const AUDIT_FORMAT = 'career-os-audit/1';
/** At most this many days per run (each is two R2 calls), so a long gap is caught up over a few nights. */
export const MAX_DAYS_PER_RUN = 7;

export type AuditExportStop = 'no_bucket' | 'chain_mismatch' | null;

export interface AuditExportResult {
  exported: string[];
  stoppedFor: AuditExportStop;
}

interface AuditRow {
  id: string;
  actor: string;
  action: string;
  target: string | null;
  detail_json: string | null;
  created_at: string;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The UTC day after `day`. */
export function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export const objectKey = (day: string) => `${AUDIT_PREFIX}${day}.jsonl`;

/** One day's file: a header line with the previous hash, then one JSON line per row, oldest first. */
export function renderDay(day: string, prev: string | null, rows: AuditRow[]): string {
  const header = JSON.stringify({ format: AUDIT_FORMAT, day, prev, rows: rows.length });
  return [header, ...rows.map((r) => JSON.stringify(r))].join('\n') + '\n';
}

async function rowsOf(db: D1Database, day: string): Promise<AuditRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, actor, action, target, detail_json, created_at FROM audit_log
       WHERE created_at >= ? AND created_at < ? ORDER BY created_at, id`,
    )
    .bind(`${day}T00:00:00.000Z`, `${nextDay(day)}T00:00:00.000Z`)
    .all<AuditRow>();
  return results;
}

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event, ...extra }));

/**
 * Exports every closed day not yet exported, up to MAX_DAYS_PER_RUN. Before adding to the chain it
 * re-reads the last file and checks its hash, so a chain that no longer matches stops here and is
 * logged instead of being extended.
 */
export async function runAuditExport(env: Env, now: Date): Promise<AuditExportResult> {
  const bucket = env.AUDIT_ARCHIVE;
  if (!bucket) return { exported: [], stoppedFor: 'no_bucket' };
  const db = env.DB;
  const today = now.toISOString().slice(0, 10);

  const last = await db
    .prepare('SELECT day, object_key AS key, sha256 FROM audit_exports ORDER BY day DESC LIMIT 1')
    .first<{ day: string; key: string; sha256: string }>();

  let prev: string | null = null;
  let day: string;
  if (last) {
    const object = await bucket.get(last.key);
    if (!object || (await sha256Hex(await object.text())) !== last.sha256) {
      log('audit_chain_mismatch', { day: last.day });
      return { exported: [], stoppedFor: 'chain_mismatch' };
    }
    prev = last.sha256;
    day = nextDay(last.day);
  } else {
    const first = await db.prepare('SELECT substr(min(created_at), 1, 10) AS day FROM audit_log').first<{ day: string | null }>();
    if (!first?.day) return { exported: [], stoppedFor: null };
    day = first.day;
  }

  const exported: string[] = [];
  while (day < today && exported.length < MAX_DAYS_PER_RUN) {
    const rows = await rowsOf(db, day);
    const content = renderDay(day, prev, rows);
    const hash = await sha256Hex(content);
    const key = objectKey(day);

    // A file can already be there if an earlier run wrote it and failed before recording it. The
    // lock refuses a second write, so the same content is recorded; different content is a stop.
    const existing = await bucket.head(key);
    if (existing) {
      if (existing.customMetadata?.sha256 !== hash) {
        log('audit_chain_mismatch', { day });
        return { exported, stoppedFor: 'chain_mismatch' };
      }
    } else {
      await bucket.put(key, content, {
        httpMetadata: { contentType: 'application/x-ndjson' },
        customMetadata: { sha256: hash, prev: prev ?? '' },
      });
    }
    await db
      .prepare('INSERT INTO audit_exports (day, object_key, rows, sha256, prev_sha256) VALUES (?, ?, ?, ?, ?)')
      .bind(day, key, rows.length, hash, prev)
      .run();
    exported.push(day);
    prev = hash;
    day = nextDay(day);
  }
  if (exported.length > 0) log('audit_exported', { days: exported.length });
  return { exported, stoppedFor: null };
}

export interface ChainCheck {
  checked: number;
  ok: boolean;
  /** The first day whose file is missing, changed, or names the wrong previous hash. */
  brokenAt: string | null;
}

/**
 * Re-reads the last `days` files and checks each one's hash and its link to the one before. Read
 * only. Kept short because each file is one R2 read.
 */
export async function verifyAuditChain(env: Env, days = 7): Promise<ChainCheck> {
  const bucket = env.AUDIT_ARCHIVE;
  if (!bucket) return { checked: 0, ok: false, brokenAt: null };
  const { results } = await env.DB.prepare(
    'SELECT day, object_key AS key, sha256, prev_sha256 AS prev FROM audit_exports ORDER BY day DESC LIMIT ?',
  )
    .bind(days + 1)
    .all<{ day: string; key: string; sha256: string; prev: string | null }>();
  const chain = results.reverse();
  // The oldest row read is only there to check the next one's link.
  const start = chain.length > days ? 1 : 0;
  for (let i = start; i < chain.length; i++) {
    const link = chain[i]!;
    const object = await env.AUDIT_ARCHIVE!.get(link.key);
    const text = object ? await object.text() : null;
    const header = text ? (JSON.parse(text.slice(0, text.indexOf('\n'))) as { prev: string | null }) : null;
    const before = i > 0 ? chain[i - 1]!.sha256 : link.prev;
    if (!text || (await sha256Hex(text)) !== link.sha256 || header?.prev !== before || link.prev !== before) {
      return { checked: i - start + 1, ok: false, brokenAt: link.day };
    }
  }
  return { checked: chain.length - start, ok: true, brokenAt: null };
}
