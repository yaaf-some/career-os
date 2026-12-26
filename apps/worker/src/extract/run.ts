/**
 * The extraction run: the one entry point (`runExtraction`). Each invocation picks a small batch
 * of postings that have text and no extraction at the current engine version, stores their
 * deterministic signals (cheap, always), then asks the model for requirements while the daily
 * budget and the per-run call limit allow. Anything the model step did not reach stays at
 * `signals` and is picked again later. Each posting is screened by the posting guard first
 * (docs/trust.md section 2): a high-severity flag keeps it at signals-only (status `guarded`).
 * The Worker's `scheduled` export calls this on the frequent Cron (worker/src/index.ts).
 */
import type { Env } from '../env';
import { screenPosting } from '../guard/screen';
import { newId, nowIso } from '../lib/http';
import { type ProfileConfig, titlePrefilter } from '../scoring/adapter';
import { loadProfile } from '../scoring/run';
import {
  type AiBinding,
  ALLOWANCE_USED_UP,
  EXTRACT_MODEL,
  EXTRACT_REASONING_EFFORT,
  estimateTokens,
  runJsonTask,
} from './ai';
import { reserveNeurons, settleStatements } from './allowance';
import {
  FACT_SIGNAL_PREFIX,
  factSignalKind,
  type KeptFact,
  NO_FACTS,
  type StatedFacts,
  verifyFacts,
} from './facts';
import { POSTING_CHANGED } from './invalidate';
import { paddedTitleSql, technicalRankSql } from './order';
import { arrivalMark, PREFILTER_PREFIX } from './prefilter';
import { type IndexedText, indexText, verifyQuote } from './quotes';
import {
  buildPrompt,
  MAX_REPLY_TOKENS,
  type ParsedReply,
  parseReply,
  REQUIREMENTS_TASK,
  type RequirementItem,
} from './requirements';
import { classifyRoleFamily, EXTRACT_ENGINE_VERSION, extractSignals } from './signals';

/** Backstop daily token ceiling, for a reply that reports no Neurons. The Neuron cap below governs. */
export const DAILY_TOKEN_CAP = 250_000;
export { DAILY_NEURON_CAP, NEURON_RESERVE_PER_CALL } from './allowance';
/** The model step stops at this fraction of the cap, so the day never runs out mid-batch. */
export const STOP_FRACTION = 0.8;
/** Model calls in one invocation. Each is a subrequest with wall time, so the number stays small. */
export const MAX_AI_CALLS_PER_RUN = 4;
/** Postings per invocation (ADR-025 5c). */
export const MAX_JOBS_PER_RUN = 20;
/**
 * The queue's order (grill round 9, issue #438): technical titles before others, newest before
 * oldest within each, so the day's allowance goes to the postings most worth reading. Others are
 * read only once no technical posting is waiting. Built once; `t` is the padded title in the query.
 */
export const QUEUE_ORDER_SQL = `${technicalRankSql('t')} DESC, created_at DESC, id DESC`;

/**
 * Unread postings the title sweep checks in one run (`sweepGatedTitles`). Code only: one read and
 * one batch of marks, no model call and no budget.
 */
export const GATE_SWEEP_PER_RUN = 50;

/** One retry on malformed or truncated output, then fail (docs/trust.md section 3). */
export const MAX_ATTEMPTS = 2;

/**
 * After a call Cloudflare refused because the account's free allowance is used up (code 4006), the
 * run asks again at most once in this many minutes. Hourly, not at midnight: on 2026-12-11 the
 * refusals went on past 00:00 UTC, so the reset time is not something to rely on.
 */
export const ALLOWANCE_RETRY_MINUTES = 60;
/** After this many calls in a row with no answer (any other refusal or outage), the run waits… */
export const BACKOFF_AFTER_REFUSALS = 2;
/** …this many minutes before asking again. */
export const BACKOFF_MINUTES = 30;

/**
 * `model_unavailable`: no call got an answer (an outage, a retired model).
 * `allowance_used_up`: Cloudflare refused with 4006; the next try waits ALLOWANCE_RETRY_MINUTES.
 * `backoff`: the latest calls got no answer, so this run did not ask (BACKOFF_MINUTES).
 */
export type StopReason =
  'budget' | 'kill_switch' | 'no_ai_binding' | 'model_unavailable' | 'allowance_used_up' | 'backoff';

export interface ExtractionSummary {
  processed: number;
  signalRows: number;
  aiCalls: number;
  requirementsKept: number;
  droppedMalformed: number;
  droppedUnsupported: number;
  failed: number;
  /** Postings with a high-severity guard flag: signals only, no model step (docs/trust.md section 2). */
  guarded: number;
  /**
   * Postings whose title already fails a gate (seniority, excluded fields): no model step. Counts
   * both the run's own batch and the title sweep (`sweepGatedTitles`).
   */
  prefiltered: number;
  stoppedFor: StopReason | null;
}

interface Candidate {
  id: string;
  title: string;
  jd_text: string;
  /** The owner said "the filter was wrong" for this job: no title pre-filter. */
  overridden?: number;
}

export { PREFILTER_PREFIX };

interface RunState {
  used: number;
  aiCalls: number;
  stopped: StopReason | null;
}

type RequirementsOutcome =
  | { kind: 'complete'; kept: number; malformed: number; unsupported: number }
  | { kind: 'failed' }
  | { kind: 'skipped' };

const bump = (db: D1Database, day: string, metric: string, n: number) =>
  db
    .prepare(
      'INSERT INTO usage_daily (day, metric, value) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value',
    )
    .bind(day, metric, n);

/** The latest audit rows of the extraction task, newest first: what `backoffReason` reads. */
const latestCalls = (db: D1Database) =>
  db
    .prepare(
      'SELECT error_code AS code, created_at AS at FROM ai_audit WHERE task = ? ORDER BY created_at DESC LIMIT ?',
    )
    .bind(REQUIREMENTS_TASK, BACKOFF_AFTER_REFUSALS);

/**
 * Whether to skip the model step this run, from those rows: a
 * 4006 refusal less than ALLOWANCE_RETRY_MINUTES ago, or BACKOFF_AFTER_REFUSALS refusals in a row,
 * the latest less than BACKOFF_MINUTES ago. Before this, every 15-minute tick asked twice and was
 * refused twice, all day (2026-12-10: 96 refused calls).
 */
function backoffReason(results: { code: string | null; at: string }[], nowMs: number): StopReason | null {
  const latest = results[0];
  if (!latest || latest.code === null) return null;
  const minutesAgo = (nowMs - Date.parse(latest.at)) / 60_000;
  if (!Number.isFinite(minutesAgo)) return null;
  if (latest.code === ALLOWANCE_USED_UP && minutesAgo < ALLOWANCE_RETRY_MINUTES) return 'allowance_used_up';
  const refusedInARow = results.length >= BACKOFF_AFTER_REFUSALS && results.every((r) => r.code !== null);
  if (refusedInARow && minutesAgo < BACKOFF_MINUTES) return 'backoff';
  return null;
}

export async function runExtraction(
  env: Env,
  options: {
    limit?: number;
    /** Only these jobs (a job the owner just added). */
    jobIds?: string[];
    /** The scheduled tick's shared read, so it and scoring load the profile once. */
    profile?: () => ReturnType<typeof loadProfile>;
  } = {},
): Promise<ExtractionSummary> {
  const requested = Number.isFinite(options.limit) ? Math.trunc(options.limit as number) : MAX_JOBS_PER_RUN;
  const limit = Math.min(MAX_JOBS_PER_RUN, Math.max(1, requested));
  const only = (options.jobIds ?? []).slice(0, MAX_JOBS_PER_RUN);
  const onlyClause = only.length ? `AND j.id IN (${only.map(() => '?').join(',')})` : '';
  const db = env.DB;
  const day = nowIso().slice(0, 10);
  const version = EXTRACT_ENGINE_VERSION;

  // One round trip for the run's three reads: each D1 call costs scheduled CPU (10 ms budget).
  const [killRes, usedRes, callsRes] = await db.batch([
    db.prepare('SELECT kill_switch FROM budget WHERE day = ?').bind(day),
    db.prepare("SELECT value FROM usage_daily WHERE day = ? AND metric = 'ai_tokens'").bind(day),
    latestCalls(db),
  ]);
  const kill = killRes?.results[0] as { kill_switch: number } | undefined;
  const usedRow = usedRes?.results[0] as { value: number } | undefined;
  // The title gates run before any model call: a posting they drop is not worth reading.
  const { profile } = await (options.profile?.() ?? loadProfile(db));

  const state: RunState = {
    used: usedRow?.value ?? 0,
    aiCalls: 0,
    stopped: env.AI ? null : 'no_ai_binding',
  };
  if (kill?.kill_switch === 1) state.stopped = 'kill_switch';
  if (state.stopped === null) {
    state.stopped = backoffReason(
      (callsRes?.results ?? []) as { code: string | null; at: string }[],
      Date.now(),
    );
  }

  // Before the batch is picked, so a posting the sweep marks is not picked as well.
  const swept = profile && only.length === 0 ? await sweepGatedTitles(db, profile.config) : 0;

  // Technical titles first, newest first within each group (QUEUE_ORDER_SQL, issue #438).
  const { results } = await db
    .prepare(
      `WITH c AS (
         SELECT j.id, j.title, j.jd_text, (o.job_id IS NOT NULL) AS overridden, j.created_at,
                ${paddedTitleSql('j.title')} AS t
         FROM jobs j
         LEFT JOIN extraction_runs r ON r.job_id = j.id AND r.engine_version = ?
         LEFT JOIN fit_overrides o ON o.job_id = j.id
         WHERE j.jd_text IS NOT NULL AND trim(j.jd_text) <> '' AND j.removed_reason IS NULL
           AND (r.job_id IS NULL OR r.status = 'signals'
                -- A failure under a model since replaced gets one more chance with the current one.
                OR (r.status = 'ai_failed' AND (r.model IS NULL OR replace(r.model, '${POSTING_CHANGED}', '') <> ?)))
           ${onlyClause}
       )
       SELECT id, title, jd_text, overridden FROM c
       ORDER BY ${QUEUE_ORDER_SQL}
       LIMIT ?`,
    )
    .bind(version, EXTRACT_MODEL, ...only, limit)
    .all<Candidate>();

  const summary: ExtractionSummary = {
    processed: 0,
    signalRows: 0,
    aiCalls: 0,
    requirementsKept: 0,
    droppedMalformed: 0,
    droppedUnsupported: 0,
    failed: 0,
    guarded: 0,
    prefiltered: swept,
    stoppedFor: null,
  };

  for (const job of results) {
    summary.processed++;
    const { hits, guard, guarded, accepted } = await writeSignals(db, job);
    if (!accepted) continue;
    summary.signalRows += hits.length;

    // A guarded posting never reaches the model, and it does not use a call slot or the budget.
    if (guarded) {
      summary.guarded++;
      continue;
    }
    // Code first: a title the owner's gates drop is marked read with no requirements, and the
    // scoring run drops it with the gate's reason. "The filter was wrong" sends it back here.
    const gate = profile && !job.overridden ? titlePrefilter(job.title, profile.config) : null;
    if (gate) {
      summary.prefiltered++;
      await db.batch(completeStatements(db, job, `${PREFILTER_PREFIX}${gate}`, [], 0, 0));
      continue;
    }
    if (state.stopped !== null || state.aiCalls >= MAX_AI_CALLS_PER_RUN) continue;

    const outcome = await requirementsForJob(env, job, guard.text, day, state);
    if (outcome.kind === 'failed') summary.failed++;
    if (outcome.kind === 'complete') {
      summary.requirementsKept += outcome.kept;
      summary.droppedMalformed += outcome.malformed;
      summary.droppedUnsupported += outcome.unsupported;
    }
  }

  summary.aiCalls = state.aiCalls;
  summary.stoppedFor = state.stopped;
  return summary;
}

/**
 * Marks unread postings whose title the owner's gates drop, as `arrivalMark` does when a posting
 * is saved, and returns how many it marked. Postings saved before titles were gated on arrival
 * (2026-12-15) have no mark, and the run's own batch (two a tick, technical titles first) reaches
 * the other titles last: on 2026-12-15, 908 of the 1,033 unread postings were titles the gates
 * drop, waiting days behind the technical ones while counting as unread on Today and the board.
 * The sweep reads the other end of the queue (other titles first, oldest first) and writes no
 * signals and no requirements, like the arrival mark. It skips the owner's own adds (never hidden
 * on arrival) and any job where the owner said the filter was wrong. A title that passes stays
 * unread for the model; once every unread title passes, each run reads them again and marks none.
 */
export async function sweepGatedTitles(
  db: D1Database,
  config: ProfileConfig,
  limit = GATE_SWEEP_PER_RUN,
): Promise<number> {
  const { results } = await db
    .prepare(
      `WITH c AS (
         SELECT j.id, j.title, j.created_at, ${paddedTitleSql('j.title')} AS t
         FROM jobs j
         LEFT JOIN extraction_runs r ON r.job_id = j.id AND r.engine_version = ?
         LEFT JOIN fit_overrides o ON o.job_id = j.id
         WHERE r.job_id IS NULL AND o.job_id IS NULL AND j.source_type <> 'manual'
           AND j.jd_text IS NOT NULL AND trim(j.jd_text) <> '' AND j.removed_reason IS NULL
       )
       SELECT id, title FROM c
       ORDER BY ${technicalRankSql('t')}, created_at, id
       LIMIT ?`,
    )
    .bind(EXTRACT_ENGINE_VERSION, limit)
    .all<{ id: string; title: string }>();
  const now = nowIso();
  const marks = results.flatMap((job) => arrivalMark(db, job, config, now));
  if (marks.length > 0) await db.batch(marks);
  return marks.length;
}

/**
 * Tier 1 for one posting: signals, role family and the posting guard, written with the run row
 * at status `signals` (or `guarded`). Signals run on the raw posting, whatever the guard finds:
 * they are deterministic and cheap. Shared by the Cron run and the operator route.
 */
export async function writeSignals(db: D1Database, job: { id: string; title: string; jd_text: string }) {
  const version = EXTRACT_ENGINE_VERSION;
  const hits = extractSignals(job.jd_text);
  const guard = screenPosting(job.jd_text);
  const guarded = guard.flags.some((f) => f.severity === 'high');
  const flagKinds = JSON.stringify([...new Set(guard.flags.map((f) => f.kind))].sort());
  const now = nowIso();
  const matches = `EXISTS (SELECT 1 FROM jobs WHERE id = ? AND jd_text IS ? AND title IS ?)`;
  const snapshot = [job.id, job.jd_text, job.title];
  const results = await db.batch([
    db
      .prepare(`DELETE FROM job_signals WHERE job_id = ? AND engine_version = ? AND ${matches}`)
      .bind(job.id, version, ...snapshot),
    ...hits.map((h) =>
      db
        .prepare(
          `INSERT INTO job_signals (job_id, kind, phrase, char_offset, engine_version) SELECT ?, ?, ?, ?, ? WHERE ${matches}`,
        )
        .bind(job.id, h.kind, h.phrase, h.charOffset, version, ...snapshot),
    ),
    db
      .prepare('UPDATE jobs SET role_family = ? WHERE id = ? AND jd_text IS ? AND title IS ?')
      .bind(classifyRoleFamily(job.title), ...snapshot),
    db
      .prepare(
        `INSERT INTO extraction_runs (job_id, engine_version, status, signals_count, guard_flags, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${matches}
         ON CONFLICT (job_id, engine_version) DO UPDATE
           SET status = excluded.status, signals_count = excluded.signals_count,
               guard_flags = excluded.guard_flags, updated_at = excluded.updated_at`,
      )
      .bind(job.id, version, guarded ? 'guarded' : 'signals', hits.length, flagKinds, now, now, ...snapshot),
  ]);
  return { hits, guard, guarded, accepted: (results.at(-1)?.meta.changes ?? 0) > 0 };
}

/** A requirement whose quote was found verbatim in the posting, with its offset there. */
export interface KeptRequirement {
  level: 'must' | 'nice';
  skill: string;
  years: number | null;
  quote: string;
  charOffset: number;
}

/**
 * ADR-022: keep only the items and stated facts whose quote occurs verbatim in the ORIGINAL
 * posting. `unsupported` counts both.
 */
export function verifyItems(
  jdText: string,
  items: RequirementItem[],
  statedFacts: StatedFacts = NO_FACTS,
): { kept: KeptRequirement[]; facts: KeptFact[]; unsupported: number } {
  const indexed: IndexedText = indexText(jdText);
  const kept: KeptRequirement[] = [];
  const checkedFacts = verifyFacts(indexed, statedFacts);
  let unsupported = checkedFacts.unsupported;
  for (const item of items) {
    const verified = verifyQuote(indexed, item.quote);
    if (!verified) {
      unsupported++;
      continue;
    }
    kept.push({
      level: item.level,
      skill: item.skill,
      years: item.years,
      quote: verified.quote,
      charOffset: verified.charOffset,
    });
  }
  return { kept, facts: checkedFacts.kept, unsupported };
}

/**
 * Replace a posting's requirements and stated facts, and mark its run complete, recording who
 * read it. The facts are `job_signals` rows of their own kinds (./facts.ts); the code-found
 * signals around them stay as they are.
 */
export function completeStatements(
  db: D1Database,
  job: { id: string; jd_text: string; title: string },
  model: string,
  kept: KeptRequirement[],
  malformed: number,
  unsupported: number,
  facts: KeptFact[] = [],
): D1PreparedStatement[] {
  const now = nowIso();
  const jobId = job.id;
  const matches = `EXISTS (SELECT 1 FROM jobs WHERE id = ? AND jd_text IS ? AND title IS ?)`;
  const snapshot = [job.id, job.jd_text, job.title];
  return [
    db
      .prepare(`DELETE FROM job_requirements WHERE job_id = ? AND engine_version = ? AND ${matches}`)
      .bind(jobId, EXTRACT_ENGINE_VERSION, ...snapshot),
    db
      .prepare(
        `DELETE FROM job_signals WHERE job_id = ? AND engine_version = ? AND substr(kind, 1, ${FACT_SIGNAL_PREFIX.length}) = ? AND ${matches}`,
      )
      .bind(jobId, EXTRACT_ENGINE_VERSION, FACT_SIGNAL_PREFIX, ...snapshot),
    ...facts.map((f) =>
      db
        .prepare(
          `INSERT INTO job_signals (job_id, kind, phrase, char_offset, engine_version) SELECT ?, ?, ?, ?, ? WHERE ${matches}`,
        )
        .bind(
          jobId,
          factSignalKind(f.name, f.level),
          f.quote,
          f.charOffset,
          EXTRACT_ENGINE_VERSION,
          ...snapshot,
        ),
    ),
    ...kept.map((k) =>
      db
        .prepare(
          `INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset)
           SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${matches}`,
        )
        .bind(
          newId(),
          jobId,
          EXTRACT_ENGINE_VERSION,
          k.level,
          k.skill,
          k.years,
          k.quote,
          k.charOffset,
          ...snapshot,
        ),
    ),
    db
      .prepare(
        `UPDATE extraction_runs
         SET status = 'complete', model = CASE WHEN model LIKE '${POSTING_CHANGED}%' THEN '${POSTING_CHANGED}' || ? ELSE ? END, requirements_kept = ?, dropped_malformed = ?, dropped_unsupported = ?, updated_at = ?
         WHERE job_id = ? AND engine_version = ? AND ${matches}`,
      )
      .bind(
        model,
        model,
        kept.length,
        malformed,
        unsupported,
        now,
        jobId,
        EXTRACT_ENGINE_VERSION,
        ...snapshot,
      ),
  ];
}

/**
 * The model step for one posting: up to MAX_ATTEMPTS calls, each audited and counted against the
 * daily budget before it is made. The model reads the guard's cleaned text. Every quote is then
 * checked against the ORIGINAL posting (ADR-022), so a stored quote and offset always point into
 * `jd_text`. A quote the model copied from the cleaned text is kept only if it also occurs
 * verbatim in the original; otherwise it is dropped and counted.
 */
async function requirementsForJob(
  env: Env,
  job: Candidate,
  cleanedText: string,
  day: string,
  state: RunState,
): Promise<RequirementsOutcome> {
  const db = env.DB;
  const ai: AiBinding | undefined = env.AI;
  if (!ai) return { kind: 'skipped' };
  const cap = DAILY_TOKEN_CAP * STOP_FRACTION;

  let parsed: ParsedReply | null = null;
  let answered = false;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && parsed === null; attempt++) {
    const prompt = buildPrompt(cleanedText);
    const reserve = estimateTokens(prompt.system) + estimateTokens(prompt.user) + MAX_REPLY_TOKENS;
    // The hold is the Neuron check: shared with every other caller (allowance.ts).
    const hold = state.used + reserve > cap ? null : await reserveNeurons(db, day, 'extract');
    if (!hold) {
      state.stopped = 'budget';
      return { kind: 'skipped' };
    }

    const res = await runJsonTask(ai, {
      model: EXTRACT_MODEL,
      system: prompt.system,
      user: prompt.user,
      maxTokens: MAX_REPLY_TOKENS,
      reasoningEffort: EXTRACT_REASONING_EFFORT,
    });
    const tokens = res.inputTokens + res.outputTokens;
    const neurons = Math.ceil(res.neurons ?? 0);
    state.used += tokens;
    state.aiCalls++;
    if (res.ok || res.reason !== 'call_failed') answered = true;
    const candidate = res.ok ? parseReply(res.value) : null;
    const ok = candidate !== null;
    // Only a refused call has a code; a malformed answer is still an answer.
    const errorCode = !res.ok && res.reason === 'call_failed' ? (res.errorCode ?? 'unknown') : null;
    // Counts, cost and the refusal's code only: never the prompt, the reply or the error's message
    // (docs/trust.md section 3).
    await db.batch([
      db
        .prepare(
          `INSERT INTO ai_audit (id, task, tier, model, input_tokens, output_tokens, cache_hit, cost_micro_usd, ok, latency_ms, error_code, neurons, created_at)
           VALUES (?, ?, 'workers-ai', ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(),
          REQUIREMENTS_TASK,
          EXTRACT_MODEL,
          res.inputTokens,
          res.outputTokens,
          ok ? 1 : 0,
          res.latencyMs,
          errorCode,
          // NULL when the reply reported none, so "not reported" never reads as "free".
          res.neurons === null ? null : neurons,
          nowIso(),
        ),
      bump(db, day, 'ai_calls', 1),
      bump(db, day, 'ai_tokens', tokens),
      ...settleStatements(db, hold, { neurons: res.neurons, errorCode }),
    ]);
    if (candidate) parsed = candidate;
    // The account's allowance is used up: a retry would be refused too, so stop asking now.
    if (errorCode === ALLOWANCE_USED_UP) {
      state.stopped = 'allowance_used_up';
      return { kind: 'skipped' };
    }
  }

  const now = nowIso();
  if (parsed === null && !answered) {
    // Nothing answered: the model is down, retired, or out of today's free allowance. Not the
    // posting's fault, so it stays at `signals` and a later run tries again; this run stops
    // asking. Only a reply that was malformed or truncated twice makes a posting `ai_failed`.
    state.stopped = 'model_unavailable';
    return { kind: 'skipped' };
  }
  if (parsed === null) {
    await db
      .prepare(
        `UPDATE extraction_runs SET status = 'ai_failed', model = CASE WHEN model LIKE '${POSTING_CHANGED}%' THEN '${POSTING_CHANGED}' || ? ELSE ? END, updated_at = ?
         WHERE job_id = ? AND engine_version = ? AND EXISTS (SELECT 1 FROM jobs WHERE id = ? AND jd_text IS ? AND title IS ?)`,
      )
      .bind(EXTRACT_MODEL, EXTRACT_MODEL, now, job.id, EXTRACT_ENGINE_VERSION, job.id, job.jd_text, job.title)
      .run();
    return { kind: 'failed' };
  }

  const { kept, facts, unsupported } = verifyItems(job.jd_text, parsed.items, parsed.facts);
  const results = await db.batch(
    completeStatements(db, job, EXTRACT_MODEL, kept, parsed.malformed, unsupported, facts),
  );
  if ((results.at(-1)?.meta.changes ?? 0) === 0) return { kind: 'skipped' };
  return { kind: 'complete', kept: kept.length, malformed: parsed.malformed, unsupported };
}
