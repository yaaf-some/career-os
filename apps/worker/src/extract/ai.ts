/**
 * Thin adapter over the Workers AI binding (docs/architecture.md, rule 8: portability).
 * The rest of the extraction code sees only `runJsonTask`. Nothing here parses postings,
 * and the model gets no tools: the reply is text that the caller checks against a schema.
 *
 * Model choice: `@cf/meta/llama-3.1-8b-instruct-fast`. The first choice,
 * `@cf/meta/llama-3.1-8b-instruct`, was deprecated by Cloudflare on 2026-05-30 and answers
 * 410 Gone (found 2026-12-10, after every call failed). Its "-fast" successor is the same
 * 8B model, answers JSON mode cleanly, and stays in the free allocation. A model can be
 * retired without notice: a run where every call fails is the sign to check the catalogue.
 *
 * 2026-12-10, changed to `@cf/openai/gpt-oss-120b` with reasoning effort low. A pilot on ten
 * real postings, each answer put through the Worker's quote check: the 8B model kept 91
 * requirements, made up 2 and wrote 23 malformed ones (sentence-long labels, half of all
 * requirements marked nice to have); gpt-oss-120b kept 124 and made up none, as well as a
 * Claude reader did, at about 111 Neurons a posting (gpt-oss-20b: 97 kept, 3 made up, ~41).
 * Its reasoning tokens count as output, so the reply budget leaves room for them.
 */

/**
 * The binding's third argument: which AI Gateway the call goes through. Calls through the binding
 * are pre-authenticated, so the gateway needs no key in the Worker (Cloudflare docs, "AI Gateway
 * authentication": "Requests through Workers bindings remain pre-authenticated").
 */
export interface AiRunOptions {
  gateway: { id: string; skipCache: boolean };
  /** Sent as HTTP headers on the binding's request. */
  extraHeaders: Record<string, string>;
}

/** The subset of the Workers AI binding this module uses. */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>, options?: AiRunOptions): Promise<unknown>;
}

/**
 * The AI Gateway every call goes through, for its logs and its rate limit (#460). Caching is
 * off on the gateway and skipped here too, so every posting gets a fresh answer.
 *
 * A gateway log stores the prompt and reply bodies unless a request says otherwise; skipping the
 * cache does not change that (#551). The header below asks for a metadata-only entry (tokens,
 * status, duration). The binding's typed `gateway` options have only `collectLog`, which drops the
 * whole entry, so the header goes through `extraHeaders`. Cloudflare documents the header for HTTP
 * requests, not for the binding: docs/architecture.md says how the owner confirms it.
 */
export const AI_GATEWAY_ID = 'career-os';
const RUN_OPTIONS: AiRunOptions = {
  gateway: { id: AI_GATEWAY_ID, skipCache: true },
  extraHeaders: { 'cf-aig-collect-log-payload': 'false' },
};

export const EXTRACT_MODEL = '@cf/openai/gpt-oss-120b';
/** How long the extraction model thinks before answering. Its thinking is billed as output. */
export const EXTRACT_REASONING_EFFORT = 'low' as const;

export interface JsonTaskInput {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  /** For reasoning models: how much they think before answering. Thinking tokens are billed. */
  reasoningEffort?: 'low' | 'medium' | 'high';
}

/**
 * `neurons`: what Cloudflare billed for the call, when the reply reports it (else null).
 * `errorCode`: on `call_failed` only, the code Cloudflare put on the error (see `errorCodeOf`).
 */
export type JsonTaskResult =
  | {
      ok: true;
      value: unknown;
      inputTokens: number;
      outputTokens: number;
      neurons: number | null;
      latencyMs: number;
    }
  | {
      ok: false;
      reason: 'call_failed' | 'truncated' | 'empty';
      inputTokens: number;
      outputTokens: number;
      neurons: number | null;
      latencyMs: number;
      errorCode?: string;
    };

/** Workers AI's code for "this account's free daily allocation is used up". */
export const ALLOWANCE_USED_UP = '4006';

/**
 * The numeric code of a failed Workers AI call, and nothing else from the error: its message can
 * echo the request (docs/trust.md section 3). The binding's errors start with the code, as in
 * `4006: you have used up your daily free allocation…`, sometimes after the error's name. A
 * `code` property wins when it is there. Anything else is 'unknown'.
 */
export function errorCodeOf(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'number' && Number.isInteger(code) && code > 0) return String(code);
    if (typeof code === 'string' && /^\d{3,5}$/.test(code)) return code;
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') {
      const m = /^\s*(?:[A-Za-z]*Error:\s*)?(\d{3,5})\b/.exec(message);
      if (m?.[1]) return m[1];
    }
  }
  return 'unknown';
}

/** A rough token count (about four characters a token). Used only when the binding reports no usage. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export async function runJsonTask(ai: AiBinding, task: JsonTaskInput): Promise<JsonTaskResult> {
  const started = Date.now();
  const estimatedIn = estimateTokens(task.system) + estimateTokens(task.user);
  let raw: unknown;
  try {
    raw = await ai.run(
      task.model,
      {
        messages: [
          { role: 'system', content: task.system },
          { role: 'user', content: task.user },
        ],
        max_tokens: task.maxTokens,
        response_format: { type: 'json_object' },
        ...(task.reasoningEffort ? { reasoning_effort: task.reasoningEffort } : {}),
      },
      RUN_OPTIONS,
    );
  } catch (err) {
    // The message can echo the request, so only its code is kept. A refused call read nothing and
    // was not billed, so it counts no tokens (they used to be estimated, which filled the daily
    // token ceiling with calls that never ran).
    return {
      ok: false,
      reason: 'call_failed',
      inputTokens: 0,
      outputTokens: 0,
      neurons: null,
      latencyMs: Date.now() - started,
      errorCode: errorCodeOf(err),
    };
  }
  const latencyMs = Date.now() - started;
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  // Two reply shapes: the classic `{ response, usage }`, and the OpenAI-style chat
  // completion (`choices[0].message.content`, `choices[0].finish_reason`) newer models use.
  const choice = (
    Array.isArray(obj.choices) && obj.choices[0] && typeof obj.choices[0] === 'object' ? obj.choices[0] : {}
  ) as Record<string, unknown>;
  const message = (choice.message && typeof choice.message === 'object' ? choice.message : {}) as Record<
    string,
    unknown
  >;
  const response = obj.response ?? message.content;
  const finish = obj.finish_reason ?? choice.finish_reason;
  const usage = (obj.usage && typeof obj.usage === 'object' ? obj.usage : {}) as Record<string, unknown>;
  const inputTokens = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : estimatedIn;
  const outputTokens =
    typeof usage.completion_tokens === 'number'
      ? usage.completion_tokens
      : estimateTokens(String(response ?? ''));
  const neurons = typeof usage.neurons === 'number' && Number.isFinite(usage.neurons) ? usage.neurons : null;

  // A reply that stopped at the token limit is truncated. Never accepted (docs/trust.md section 3).
  if (finish === 'length' || obj.truncated === true) {
    return { ok: false, reason: 'truncated', inputTokens, outputTokens, neurons, latencyMs };
  }
  if (response === undefined || response === null || response === '') {
    return { ok: false, reason: 'empty', inputTokens, outputTokens, neurons, latencyMs };
  }
  // JSON mode may hand back an already-parsed object, or the JSON as a string.
  let value: unknown = response;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      // Not JSON: the caller treats a non-object value as a failed attempt.
      value = null;
    }
  }
  return { ok: true, value, inputTokens, outputTokens, neurons, latencyMs };
}
