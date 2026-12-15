/**
 * Records a model run over the extraction golden set (docs/runbooks/golden-set.md).
 *
 * Usage (from worker/):
 *   pnpm --filter @career-os/worker golden:record --[--dry-run] [--only g01-…,g02-…] [--model @cf/…] [--effort low]
 *                            [--max-neurons 2500] [--out test/extract/golden/recordings/<name>.json]
 *
 * Each posting goes the way the Cron sends it: the posting guard first (a high flag means no
 * call), then `buildPrompt` on the guard's cleaned text, then `runJsonTask` with the
 * extraction model's settings, retried once on a malformed or truncated reply. The call goes to
 * the Workers AI REST API instead of the binding. Only the parsed reply and the usage counts are
 * written; `pnpm test` scores them (test/extract/golden.test.ts).
 *
 * Credentials: `CLOUDFLARE_ACCOUNT_ID` names the account. The `Authorization` header comes from
 * the cloud environment's network secret on api.cloudflare.com (a Workers AI Read token), which
 * the proxy adds; or set `CLOUDFLARE_API_TOKEN` to send one yourself. Nothing is printed but counts.
 *
 * Budget: every call draws on the account's 10,000 free Neurons a day, shared with the
 * extraction Cron. A full run is about 20 calls. The run stops at --max-neurons, or at the
 * first answer saying the day's allocation is used up, and keeps what it has.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { type AiBinding, EXTRACT_MODEL, EXTRACT_REASONING_EFFORT, runJsonTask } from '../../src/extract/ai';
import { buildPrompt, MAX_REPLY_TOKENS, parseReply, REQUIREMENTS_TASK } from '../../src/extract/requirements';
import { MAX_ATTEMPTS } from '../../src/extract/run';
import { screenPosting } from '../../src/guard/screen';
import { GOLDEN_POSTINGS } from '../../test/extract/golden/postings';
import type { RecordedReply, RecordingFile } from '../../test/extract/golden/types';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dryRun = process.argv.includes('--dry-run');
const model = arg('model') ?? EXTRACT_MODEL;
const effort = (arg('effort') ?? EXTRACT_REASONING_EFFORT) as 'low' | 'medium' | 'high';
const maxNeurons = Number(arg('max-neurons') ?? 2500);
const only = arg('only')?.split(',').filter(Boolean);
const slug = `${model.replace(/^@cf\//, '').replace(/[^a-z0-9.-]+/gi, '-')}.${REQUIREMENTS_TASK.replace(/[^a-z0-9.-]+/gi, '-')}`;
const out = arg('out') ?? `test/extract/golden/recordings/${slug}.json`;

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!dryRun && !/^[0-9a-f]{32}$/.test(account ?? '')) {
  // An Access client ID (it ends in `.access`) here is the usual mix-up. The value is never printed.
  console.error(
    'CLOUDFLARE_ACCOUNT_ID is missing or is not a 32-character account ID (docs/runbooks/cloud-sessions.md).',
  );
  process.exit(2);
}

/** An answer that every later call would get too: no token, a refused token, or the day's allocation used up. */
class StopRun extends Error {}

/** The binding's `run`, over REST. The envelope's `result` is what the binding would return. */
const rest: AiBinding = {
  async run(m, input) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.CLOUDFLARE_API_TOKEN)
      headers.Authorization = `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`;
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${m}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => ({}))) as {
      result?: unknown;
      errors?: { code?: number; message?: string }[];
    };
    if (!res.ok) {
      const codes = (body.errors ?? []).map((e) => e.code);
      // 4006: the day's free allocation is used up; 401 and 403: no token, or one without Workers AI.
      // Only the status and codes are shown, never the message.
      if ([401, 403, 429].includes(res.status) || codes.includes(4006))
        throw new StopRun(`HTTP ${res.status} ${codes.join(',')}`);
      throw new Error(`HTTP ${res.status} ${codes.join(',')}`);
    }
    return body.result;
  },
};

const postings = GOLDEN_POSTINGS.filter((p) => !only || only.includes(p.id));
const replies: RecordedReply[] = [];
let neurons = 0;
let stopped = '';
/** The last failed call's HTTP status and error codes (never its message, which can echo the request). */
let lastError = '';

for (const p of postings) {
  const guard = screenPosting(p.text);
  if (guard.flags.some((f) => f.severity === 'high')) {
    replies.push({ id: p.id, guarded: true });
    console.log(`${p.id}: guarded, no call`);
    continue;
  }
  if (dryRun) {
    const prompt = buildPrompt(guard.text);
    console.log(
      `${p.id}: would call ${model}, about ${Math.ceil((prompt.system.length + prompt.user.length) / 4)} input tokens`,
    );
    continue;
  }
  if (neurons >= maxNeurons) {
    stopped = `--max-neurons ${maxNeurons} reached`;
    break;
  }
  const reply: RecordedReply = { id: p.id, value: null, inputTokens: 0, outputTokens: 0, neurons: null };
  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const prompt = buildPrompt(guard.text);
      const res = await runJsonTask(
        {
          // runJsonTask turns a thrown error into call_failed; an answer every later call would get stops the run.
          run: async (m, input) => {
            try {
              return await rest.run(m, input);
            } catch (e) {
              lastError = e instanceof Error ? e.message : 'unknown error';
              if (e instanceof StopRun)
                stopped = `${e.message}: no token, a token without Workers AI Read, or the day's free allocation used up`;
              throw e;
            }
          },
        },
        {
          model,
          system: prompt.system,
          user: prompt.user,
          maxTokens: MAX_REPLY_TOKENS,
          reasoningEffort: effort,
        },
      );
      reply.inputTokens! += res.inputTokens;
      reply.outputTokens! += res.outputTokens;
      if (res.neurons !== null) reply.neurons = (reply.neurons ?? 0) + res.neurons;
      neurons += res.neurons ?? 0;
      if (stopped) throw new StopRun(stopped);
      if (res.ok && parseReply(res.value) !== null) {
        reply.value = res.value;
        delete reply.failure;
        break;
      }
      reply.failure = res.ok ? 'malformed' : res.reason;
      if (!res.ok && res.reason === 'call_failed') break;
    }
  } catch (e) {
    if (e instanceof StopRun) break;
    throw e;
  }
  replies.push(reply);
  const n = reply.value ? ((reply.value as { requirements?: unknown[] }).requirements?.length ?? 0) : 0;
  const why = reply.failure === 'call_failed' ? ` (${lastError})` : '';
  console.log(`${p.id}: ${reply.failure ?? `${n} items`}${why}, ${reply.neurons ?? '?'} Neurons`);
}

if (dryRun) process.exit(0);
if (!replies.some((r) => !r.guarded)) {
  console.error(`No reply recorded${stopped ? `: ${stopped}` : ''}. Nothing written.`);
  process.exit(1);
}

// A partial run (--only, or stopped early) updates those postings in an existing recording of the
// same model, prompt and effort, and keeps the rest.
let kept: RecordedReply[] = [];
if (existsSync(out)) {
  const prev = JSON.parse(readFileSync(out, 'utf8')) as RecordingFile;
  if (prev.model === model && prev.task === REQUIREMENTS_TASK && prev.reasoningEffort === effort) {
    const fresh = new Set(replies.map((r) => r.id));
    kept = prev.replies.filter((r) => !fresh.has(r.id));
  }
}
const order = new Map(GOLDEN_POSTINGS.map((p, i) => [p.id, i]));
const recording: RecordingFile = {
  model,
  task: REQUIREMENTS_TASK,
  reasoningEffort: effort,
  recordedAt: new Date().toISOString().slice(0, 10),
  replies: [...kept, ...replies].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(recording, null, 2)}\n`);
console.log(
  `\n${replies.length}/${postings.length} postings recorded, ${Math.round(neurons)} Neurons, written to ${out}`,
);
if (stopped) {
  console.log(`Stopped early: ${stopped}. Run again with --only for the rest, or tomorrow.`);
  process.exit(1);
}
console.log('Score it: npx vitest run test/extract/golden.test.ts');
