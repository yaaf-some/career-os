import { invalidatePostingEvidence } from '../extract/invalidate';
/**
 * One way in for a job that did not come from a scan: the owner's Add a job, and the operator
 * lane's feed (for example a daily Indeed search). Each comes through the same steps:
 *
 * 1. Clean the link (tracking off; a LinkedIn or Indeed share reduced to its posting).
 * 2. Is it already in the search? (intake/match.ts). A certain match is never saved twice.
 *    A close one is put to the owner; a feed skips it.
 * 3. Is it on a job board the scanners read? (intake/boards.ts). If so, the employer's own
 *    link and full text are saved, and the link it came in by is kept as a note.
 * 4. Save it, tagged with where it came from (`via:linkedin`, `via:indeed`, …).
 *
 * Reading and scoring follow: the caller starts them for this one job.
 */

import type { Fetcher } from '../discovery/client';
import { arrivalMark, loadTitleConfig } from '../extract/prefilter';
import { auditStatement } from '../lib/audit';
import { canonicalKey, hostLabel, parsePostingUrl } from '../lib/canonical';
import { newId, nowIso } from '../lib/http';
import { isExcludedLocation } from '../lib/visibility';
import { type BoardFind, lookOnBoards } from './boards';
import { type Candidate, findSameJob, isCertain, type SameJob } from './match';
import { cleanJobUrl, viaFromUrl } from './normalize';

export interface IntakeInput {
  url?: string;
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  /** Where it was found, as a short word (`linkedin`, `indeed`); taken from the link when missing. */
  via?: string;
  /** The owner saw the close match and says this is a different job. */
  addAnyway?: boolean;
}

export interface IntakeOptions {
  /** `manual` for the owner (never hidden), `discovery` for a feed (the usual rules apply). */
  sourceType: 'manual' | 'discovery';
  actor: string;
  fetcher: Fetcher;
  /** Look on the job boards (off for a dry check that must not use requests). */
  lookOnBoards?: boolean;
}

export type IntakeResult =
  | { status: 'invalid'; reason: 'url' | 'empty' }
  /** Already in the search; a missing posting text was filled in. */
  | {
      status: 'duplicate';
      jobId: string;
      match: SameJob;
      descriptionResult: 'saved' | 'kept_existing' | null;
    }
  /** Close to a job already there: not saved. The owner can add it anyway. */
  | { status: 'possible_duplicate'; jobId: string; match: SameJob }
  /** A feed's posting clearly outside the owner's area: not saved (lib/visibility.ts). */
  | { status: 'filtered'; reason: 'location' }
  | { status: 'added'; jobId: string; foundOn: FoundOn | null; descriptionResult: 'saved' | null };

export interface FoundOn {
  provider: string;
  company: string;
  url: string;
  /** True when the board's text was saved. */
  text: boolean;
}

const VIA = /^[a-z][a-z0-9-]{1,30}$/;

/** The link, cleaned, or null when there is none; `undefined` when one was given but is not a web link. */
export function intakeUrl(raw: string | undefined): URL | null | undefined {
  if (raw === undefined || raw.trim() === '') return null;
  const url = parsePostingUrl(raw);
  return url ? cleanJobUrl(url) : undefined;
}

export async function intakeJob(
  db: D1Database,
  input: IntakeInput,
  opts: IntakeOptions,
): Promise<IntakeResult> {
  const url = intakeUrl(input.url);
  if (url === undefined) return { status: 'invalid', reason: 'url' };
  const text =
    input.description !== undefined && input.description.trim() !== '' ? input.description : undefined;
  if (!url && !text && !(input.title && input.company)) return { status: 'invalid', reason: 'empty' };

  const cand: Candidate = {
    url,
    key: url ? canonicalKey(url) : null,
    company: input.company ?? null,
    title: input.title ?? null,
    location: input.location ?? null,
  };
  const now = nowIso();

  const same = await findSameJob(db, cand);
  if (same && isCertain(same))
    return {
      status: 'duplicate',
      jobId: same.jobId,
      match: same,
      descriptionResult: await fillText(db, same.jobId, text, now),
    };
  if (same && !(input.addAnyway && opts.sourceType === 'manual'))
    return { status: 'possible_duplicate', jobId: same.jobId, match: same };

  const lookup =
    opts.lookOnBoards === false ? { find: null } : await lookOnBoards(db, cand, opts.fetcher, now);
  const find = lookup.find;
  if (find) {
    // The board's posting may be saved under its own link already.
    const boardKey = canonicalKey(find.posting.url);
    const there = await db
      .prepare('SELECT id FROM jobs WHERE canonical_key = ?')
      .bind(boardKey)
      .first<{ id: string }>();
    if (there) {
      return {
        status: 'duplicate',
        jobId: there.id,
        match: { how: 'ats', jobId: there.id },
        descriptionResult: await fillText(db, there.id, text, now),
      };
    }
  }

  // A discovered posting is checked against the owner's config (home and title gates); the
  // owner's own adds are never filtered or marked, so they skip the read.
  const config = opts.sourceType === 'discovery' ? await loadTitleConfig(db) : null;
  const location = find?.posting.location ?? cand.location;
  if (opts.sourceType === 'discovery' && isExcludedLocation(location, config?.location))
    return { status: 'filtered', reason: 'location' };

  const via = input.via && VIA.test(input.via) ? input.via : viaFromUrl(url);
  const id = newId();
  const saved = savedFields(cand, find, text);
  const key = saved.url
    ? canonicalKey(saved.url)
    : `pasted:${await digest(`${saved.company}\n${saved.title}\n${location ?? ''}`)}`;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO jobs (id, canonical_key, url, company, title, location, workplace_type, posted_at, jd_text,
                           source_type, source_id, triage_status, first_seen_at, last_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_triage', ?, ?, ?, ?)`,
      )
      .bind(
        id,
        key,
        saved.url?.toString() ?? '',
        saved.company,
        saved.title,
        location,
        find?.posting.workplaceType ?? null,
        find?.posting.postedAt ?? null,
        saved.text,
        opts.sourceType,
        find?.sourceId ?? null,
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
    // A discovered posting whose title the owner's gates drop is marked as it is saved
    // (extract/prefilter.ts): the model never reads it, and "the filter was wrong" brings it back.
    // The owner's own adds are never hidden, so they are not marked here.
    ...(opts.sourceType === 'discovery' ? arrivalMark(db, { id, title: saved.title }, config, now) : []),
  ];
  for (const tag of [via ? `via:${via}` : null, find ? `board:${find.provider}` : null]) {
    if (tag)
      statements.push(db.prepare('INSERT OR IGNORE INTO job_tags (job_id, tag) VALUES (?, ?)').bind(id, tag));
  }
  // The link it came in by, when the board's own link was saved instead.
  if (find && url && canonicalKey(url) !== key) {
    statements.push(
      db
        .prepare('INSERT INTO job_notes (id, job_id, body) VALUES (?, ?, ?)')
        .bind(newId(), id, `Also posted at ${url.toString()}`),
    );
  }
  statements.push(
    auditStatement(db, opts.actor, 'job.create', id, {
      source: opts.sourceType,
      via: via ?? null,
      foundOn: find ? find.provider : null,
      addAnyway: same ? true : undefined,
    }),
  );
  try {
    await db.batch(statements);
  } catch (err) {
    // Only the canonical-key constraint identifies this race. A different D1
    // write failure must not be disguised as a successful duplicate.
    if (
      !(err instanceof Error) ||
      !/(?:^|: )UNIQUE constraint failed: jobs\.canonical_key(?:$|:)/.test(err.message)
    )
      throw err;
    // A scan or concurrent Add saved the same link. Treat it like an ordinary
    // certain duplicate: keep existing text, but don't lose newly supplied text.
    const raced = await db
      .prepare('SELECT id FROM jobs WHERE canonical_key = ?')
      .bind(key)
      .first<{ id: string }>();
    if (raced)
      return {
        status: 'duplicate',
        jobId: raced.id,
        match: { how: 'link', jobId: raced.id },
        descriptionResult: await fillText(db, raced.id, text, nowIso()),
      };
    throw err;
  }
  return {
    status: 'added',
    jobId: id,
    foundOn: find
      ? {
          provider: find.provider,
          company: find.company,
          url: find.posting.url.toString(),
          text: saved.fromBoard,
        }
      : null,
    descriptionResult: saved.text !== null ? 'saved' : null,
  };
}

/** What is saved: the board's link, title and text when it has them; otherwise what was given. */
function savedFields(cand: Candidate, find: BoardFind | null, text: string | undefined) {
  const url = find ? find.posting.url : cand.url;
  const boardText = find?.description && find.description.trim() !== '' ? find.description : null;
  return {
    url,
    company: cand.company ?? find?.company ?? (url ? hostLabel(url) : 'Unknown company'),
    title: find?.posting.title ?? cand.title ?? 'Untitled role',
    text: boardText ?? text ?? null,
    fromBoard: boardText !== null,
  };
}

/** A duplicate with no posting text takes the text just given; one with text keeps its own. */
async function fillText(
  db: D1Database,
  jobId: string,
  text: string | undefined,
  now: string,
): Promise<'saved' | 'kept_existing' | null> {
  if (text === undefined) return null;
  const row = await db
    .prepare('SELECT jd_text FROM jobs WHERE id = ?')
    .bind(jobId)
    .first<{ jd_text: string | null }>();
  if (row?.jd_text && row.jd_text.trim() !== '') return 'kept_existing';
  const results = await db.batch([
    ...invalidatePostingEvidence(db, jobId, text, null, true),
    db
      .prepare(
        "UPDATE jobs SET jd_text = ?, updated_at = ? WHERE id = ? AND (jd_text IS NULL OR trim(jd_text) = '')",
      )
      .bind(text, now, jobId),
  ]);
  return (results.at(-1)?.meta.changes ?? 0) > 0 ? 'saved' : 'kept_existing';
}

async function digest(s: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.toLowerCase()));
  return [...new Uint8Array(bytes)]
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
