/**
 * Adding a job that did not come from a scan (intake/intake.ts): the owner's Add a job, and
 * the operator lane's feed. Both check the search and the job boards first, so a job is never
 * saved twice; the dry check (`…/match`) only reads.
 */
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import type { Fetcher } from '../discovery/client';
import type { AppBindings, Env } from '../env';
import { runExtraction } from '../extract/run';
import { type FoundOn, type IntakeResult, intakeJob, intakeUrl } from '../intake/intake';
import { findSameJob, type SameJob } from '../intake/match';
import { canonicalKey } from '../lib/canonical';
import { HttpError, jsonBody, parseBody } from '../lib/http';
import { runScoring } from '../scoring/run';
import { getJobRecord, type JobRecord, restoreStatements } from './jobs';

const MAX_DESCRIPTION = 20_000;

const field = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v === '' ? undefined : v));

const addSchema = z.object({
  url: z.string().max(2048).optional(),
  title: field(300),
  company: field(200),
  location: field(200),
  description: z.string().max(MAX_DESCRIPTION).optional(),
  via: z.string().max(31).optional(),
  addAnyway: z.boolean().optional(),
});

const feedSchema = addSchema.omit({ addAnyway: true }).extend({
  /** Where the feed found it: `indeed`, say. Required, so every feed's jobs can be told apart. */
  via: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
});

const matchSchema = addSchema.pick({ url: true, title: true, company: true, location: true });

/**
 * What `POST /jobs` answers: the new job (201), the one already there (`duplicate`, with the match
 * that found it), or, when a job close to it is there, no job and the `similar` match to ask about.
 * One declared shape, so the web's typed client reads the three answers as one (ADR-039).
 */
export type AddedJobBody = {
  job: JobRecord | null;
  duplicate: boolean;
  /** A removed job the owner added by hand came back. */
  restored?: boolean;
  descriptionResult: 'saved' | 'kept_existing' | null;
  match?: { how: SameJob['how']; score?: number; job: JobRecord | null };
  /** It was on a job board the scanners read, and saved from there. */
  foundOn?: FoundOn | null;
  /** Its reading and match started at once. */
  reading?: boolean;
};

/** Pins a `POST /jobs` answer to `AddedJobBody` without changing it. */
const answer = (body: AddedJobBody): AddedJobBody => body;

/** Test seam: the fetch the board lookup uses. */
let boardFetcher: Fetcher = (url, init) => fetch(url, init);
export function setBoardFetcher(f: Fetcher | null): void {
  boardFetcher = f ?? ((url, init) => fetch(url, init));
}

/**
 * Read and score one job the owner just added, after the answer is sent: the match shows up in
 * a minute instead of waiting for the Cron. Within the same daily budget as every reading.
 */
function readSoon(c: Context<AppBindings>, jobId: string): boolean {
  let ctx: { waitUntil(p: Promise<unknown>): void };
  try {
    ctx = c.executionCtx;
  } catch {
    // No execution context (a test calling the app bare): the Cron reads it instead.
    return false;
  }
  ctx.waitUntil(
    readAndScore(c.env, jobId).catch((err) => {
      console.error(JSON.stringify({ event: 'intake_read_failed', message: String(err) }));
    }),
  );
  return true;
}

async function readAndScore(env: Env, jobId: string): Promise<void> {
  await runExtraction(env, { jobIds: [jobId], limit: 1 });
  await runScoring(env, { jobIds: [jobId] });
}

async function matchJson(db: D1Database, match: SameJob) {
  return {
    how: match.how,
    ...(match.score !== undefined ? { score: match.score } : {}),
    job: await getJobRecord(db, match.jobId),
  };
}

function refuse(result: Extract<IntakeResult, { status: 'invalid' }>): never {
  if (result.reason === 'url') throw new HttpError(400, 'url must be a plain http(s) link', 'INVALID_URL');
  throw new HttpError(400, 'give the posting’s link, its text, or its role and company', 'INVALID_EMPTY');
}

/** Is this job already in the search? Reads only (no board requests, no writes). */
async function matchOnly(c: Context<AppBindings>) {
  const body = await parseBody(c, matchSchema);
  const url = intakeUrl(body.url);
  if (url === undefined) throw new HttpError(400, 'url must be a plain http(s) link', 'INVALID_URL');
  const same = await findSameJob(c.env.DB, {
    url,
    key: url ? canonicalKey(url) : null,
    company: body.company ?? null,
    title: body.title ?? null,
    location: body.location ?? null,
  });
  return c.json({ match: same ? await matchJson(c.env.DB, same) : null });
}

/**
 * The owner's Add a job. Answers 201 with the new job, or 200 with the job already there
 * (`duplicate`), or 200 with `job: null` and the close match to confirm (`match.how = 'similar'`):
 * send again with `addAnyway: true` to save it as a different job.
 */
export const intake = new Hono<AppBindings>()
  .post('/jobs', jsonBody(addSchema), async (c) => {
    const body = await parseBody(c, addSchema);
    const db = c.env.DB;
    const result = await intakeJob(db, body, {
      sourceType: 'manual',
      actor: c.get('user'),
      fetcher: boardFetcher,
    });
    switch (result.status) {
      case 'invalid':
        return refuse(result);
      case 'duplicate': {
        // Adding a removed job by hand means the owner wants it back (a feed never brings one back).
        const removed = await db
          .prepare('SELECT removed_reason FROM jobs WHERE id = ?')
          .bind(result.jobId)
          .first<{ removed_reason: string | null }>();
        if (removed?.removed_reason)
          await db.batch(restoreStatements(db, c.get('user'), result.jobId, removed.removed_reason, 'add'));
        return c.json(
          answer({
            job: await getJobRecord(db, result.jobId),
            duplicate: true,
            restored: Boolean(removed?.removed_reason),
            descriptionResult: result.descriptionResult,
            match: await matchJson(db, result.match),
          }),
        );
      }
      case 'possible_duplicate':
        return c.json(
          answer({
            job: null,
            duplicate: false,
            descriptionResult: null,
            match: await matchJson(db, result.match),
          }),
        );
      case 'filtered':
        // The owner's own adds are never filtered; this is for feeds.
        throw new HttpError(422, 'outside your area', 'FILTERED');
      case 'added': {
        const job = await getJobRecord(db, result.jobId);
        const reading = result.descriptionResult === 'saved' && readSoon(c, result.jobId);
        return c.json(
          answer({
            job,
            duplicate: false,
            descriptionResult: result.descriptionResult,
            foundOn: result.foundOn,
            reading,
          }),
          201,
        );
      }
    }
  })

  .post('/jobs/match', matchOnly)

  /**
   * The operator lane's way in (docs/runbooks/operator.md): a feed, such as a daily Indeed search
   * run by a Claude session, hands over what it found. The Worker does every check: a job already
   * in the search, or close to one, is not added; one on a scanned board is saved from the board;
   * one clearly outside the owner's area is not saved. Added jobs wait for the Cron to read them.
   */
  .post('/operator/jobs', async (c) => {
    const body = await parseBody(c, feedSchema);
    const db = c.env.DB;
    const result = await intakeJob(db, body, {
      sourceType: 'discovery',
      actor: c.get('user'),
      fetcher: boardFetcher,
    });
    switch (result.status) {
      case 'invalid':
        return refuse(result);
      case 'added':
        return c.json({ status: 'added', jobId: result.jobId, foundOn: result.foundOn }, 201);
      case 'filtered':
        return c.json({ status: 'filtered', reason: result.reason });
      case 'duplicate':
      case 'possible_duplicate':
        return c.json({ status: result.status, jobId: result.jobId, how: result.match.how });
    }
  })

  .post('/operator/match', matchOnly);
