/**
 * Runs one model over golden-set postings through the Worker's own `AI` binding
 * (docs/runbooks/golden-set.md, issue #440). The owner's route `POST /api/golden/run` calls it;
 * no session, branch or PR holds a Cloudflare token for this (ADR-046).
 *
 * Each posting goes the way the Cron sends it: the posting guard first (a high flag means no call),
 * then `buildPrompt` on the guard's cleaned text, then `runJsonTask`, retried once on a malformed or
 * truncated reply. Only the parsed reply and the usage counts come back; `pnpm test` scores them
 * against the set's expected answers (test/extract/golden.test.ts).
 *
 * Budget: the calls draw on the same 10,000 free Neurons a day as the extraction Cron. They are
 * counted in `usage_daily` as `ai_neurons` (so the Cron sees them) and as `golden_neurons`, which
 * stops golden runs at GOLDEN_DAILY_NEURONS a day.
 */

import { screenPosting } from '../guard/screen';
import { newId, nowIso } from '../lib/http';
import { type AiBinding, ALLOWANCE_USED_UP, runJsonTask } from './ai';
import { buildPrompt, MAX_REPLY_TOKENS, parseReply } from './requirements';
import { DAILY_NEURON_CAP, MAX_ATTEMPTS, NEURON_RESERVE_PER_CALL } from './run';

/** The readers the comparison may run (issue #440). All are on the free plan; nothing else is allowed. */
export const GOLDEN_MODELS = [
  '@cf/openai/gpt-oss-120b',
  '@cf/openai/gpt-oss-20b',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/zai-org/glm-4.7-flash',
] as const;
export type GoldenModel = (typeof GOLDEN_MODELS)[number];

/** Golden runs stop at this many Neurons a day: a quarter of the free allowance, the rest is the Cron's. */
export const GOLDEN_DAILY_NEURONS = 2_500;
/** Postings per request. Each is up to two model calls, so a request stays well under a minute or two. */
export const GOLDEN_MAX_POSTINGS = 5;
/** Recorded as the ai_audit task, so golden calls never feed the extraction Cron's backoff. */
export const GOLDEN_TASK = 'golden-run';

/** One recorded model answer for one posting. */
export interface RecordedReply {
  id: string;
  /** The posting guard held it back: no call was made. */
  guarded?: true;
  /** The reply value as `runJsonTask` returned it (parsed JSON), or null when the call failed. */
  value?: unknown;
  /** Why the call gave no usable value: `call_failed`, `truncated`, `empty` or `malformed`. */
  failure?: string;
  inputTokens?: number;
  outputTokens?: number;
  neurons?: number | null;
}

export interface GoldenRunResult {
  replies: RecordedReply[];
  neurons: number;
  /** Why the run stopped before the last posting: `budget` or `allowance_used_up`. */
  stopped: 'budget' | 'allowance_used_up' | null;
  /** The codes of refused calls, never their messages (docs/trust.md section 3). */
  errorCodes: string[];
}

const bump = (db: D1Database, day: string, metric: string, n: number) =>
  db
    .prepare(
      'INSERT INTO usage_daily (day, metric, value) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value',
    )
    .bind(day, metric, n);

async function todaysNeurons(db: D1Database, day: string): Promise<{ all: number; golden: number }> {
  const { results } = await db
    .prepare(
      "SELECT metric, value FROM usage_daily WHERE day = ? AND metric IN ('ai_neurons', 'golden_neurons')",
    )
    .bind(day)
    .all<{ metric: string; value: number }>();
  const get = (m: string) => results.find((r) => r.metric === m)?.value ?? 0;
  return { all: get('ai_neurons'), golden: get('golden_neurons') };
}

export async function runGolden(
  db: D1Database,
  ai: AiBinding,
  postings: { id: string; text: string }[],
  options: { model: GoldenModel; effort?: 'low' | 'medium' | 'high' },
): Promise<GoldenRunResult> {
  const day = nowIso().slice(0, 10);
  const spent = await todaysNeurons(db, day);
  const result: GoldenRunResult = { replies: [], neurons: 0, stopped: null, errorCodes: [] };

  for (const p of postings) {
    const guard = screenPosting(p.text);
    if (guard.flags.some((f) => f.severity === 'high')) {
      result.replies.push({ id: p.id, guarded: true });
      continue;
    }
    const reply: RecordedReply = { id: p.id, value: null, inputTokens: 0, outputTokens: 0, neurons: null };
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const golden = spent.golden + result.neurons;
      const all = spent.all + result.neurons;
      if (
        golden + NEURON_RESERVE_PER_CALL > GOLDEN_DAILY_NEURONS ||
        all + NEURON_RESERVE_PER_CALL > DAILY_NEURON_CAP
      ) {
        result.stopped = 'budget';
        break;
      }
      const prompt = buildPrompt(guard.text);
      const res = await runJsonTask(ai, {
        model: options.model,
        system: prompt.system,
        user: prompt.user,
        maxTokens: MAX_REPLY_TOKENS,
        ...(options.effort ? { reasoningEffort: options.effort } : {}),
      });
      const neurons = Math.ceil(res.neurons ?? 0);
      reply.inputTokens = (reply.inputTokens ?? 0) + res.inputTokens;
      reply.outputTokens = (reply.outputTokens ?? 0) + res.outputTokens;
      if (res.neurons !== null) reply.neurons = (reply.neurons ?? 0) + neurons;
      result.neurons += neurons;
      const parsed = res.ok ? parseReply(res.value) : null;
      const errorCode = !res.ok && res.reason === 'call_failed' ? (res.errorCode ?? 'unknown') : null;
      // Counts and the refusal's code only: never the prompt, the reply or the error's message.
      await db.batch([
        db
          .prepare(
            `INSERT INTO ai_audit (id, task, tier, model, input_tokens, output_tokens, cache_hit, cost_micro_usd, ok, latency_ms, error_code, neurons, created_at)
             VALUES (?, ?, 'workers-ai', ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`,
          )
          .bind(
            newId(),
            GOLDEN_TASK,
            options.model,
            res.inputTokens,
            res.outputTokens,
            parsed ? 1 : 0,
            res.latencyMs,
            errorCode,
            res.neurons === null ? null : neurons,
            nowIso(),
          ),
        ...(neurons > 0
          ? [bump(db, day, 'ai_neurons', neurons), bump(db, day, 'golden_neurons', neurons)]
          : []),
      ]);
      if (parsed !== null) {
        reply.value = res.ok ? res.value : null;
        delete reply.failure;
        break;
      }
      reply.failure = res.ok ? 'malformed' : res.reason;
      if (errorCode) {
        result.errorCodes.push(errorCode);
        if (errorCode === ALLOWANCE_USED_UP) result.stopped = 'allowance_used_up';
        break;
      }
    }
    // A posting the budget stopped before any call is left out, so a later run can record it.
    if (reply.inputTokens === 0 && reply.failure === undefined && reply.value === null) break;
    result.replies.push(reply);
    if (result.stopped) break;
  }
  return result;
}
