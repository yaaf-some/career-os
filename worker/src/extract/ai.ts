/**
 * Thin adapter over the Workers AI binding (docs/architecture.md, rule 8: portability).
 * The rest of the extraction code sees only `runJsonTask`. Nothing here parses postings,
 * and the model gets no tools: the reply is text that the caller checks against a schema.
 *
 * Model choice (recorded in the PR): `@cf/meta/llama-3.1-8b-instruct`. It is one of the
 * models Cloudflare's JSON Mode page lists as supporting `response_format`, and it is an
 * 8B instruct model, the smallest of that list. The catalogue page for it returned 404 when
 * checked, so the owner should confirm its neuron rate before relying on the daily cap.
 */

/** The subset of the Workers AI binding this module uses. */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export const EXTRACT_MODEL = '@cf/meta/llama-3.1-8b-instruct';

export interface JsonTaskInput {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
}

export type JsonTaskResult =
  | { ok: true; value: unknown; inputTokens: number; outputTokens: number; latencyMs: number }
  | { ok: false; reason: 'call_failed' | 'truncated' | 'empty'; inputTokens: number; outputTokens: number; latencyMs: number };

/** A rough token count (about four characters a token). Used only when the binding reports no usage. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export async function runJsonTask(ai: AiBinding, task: JsonTaskInput): Promise<JsonTaskResult> {
  const started = Date.now();
  const estimatedIn = estimateTokens(task.system) + estimateTokens(task.user);
  let raw: unknown;
  try {
    raw = await ai.run(task.model, {
      messages: [
        { role: 'system', content: task.system },
        { role: 'user', content: task.user },
      ],
      max_tokens: task.maxTokens,
      response_format: { type: 'json_object' },
    });
  } catch {
    // The message can echo the request, so it is not logged or stored.
    return { ok: false, reason: 'call_failed', inputTokens: estimatedIn, outputTokens: 0, latencyMs: Date.now() - started };
  }
  const latencyMs = Date.now() - started;
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const usage = (obj.usage && typeof obj.usage === 'object' ? obj.usage : {}) as Record<string, unknown>;
  const inputTokens = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : estimatedIn;
  const outputTokens =
    typeof usage.completion_tokens === 'number' ? usage.completion_tokens : estimateTokens(String(obj.response ?? ''));

  // A reply that stopped at the token limit is truncated. Never accepted (docs/trust.md section 3).
  if (obj.finish_reason === 'length' || obj.truncated === true) {
    return { ok: false, reason: 'truncated', inputTokens, outputTokens, latencyMs };
  }
  if (obj.response === undefined || obj.response === null || obj.response === '') {
    return { ok: false, reason: 'empty', inputTokens, outputTokens, latencyMs };
  }
  // JSON mode may hand back an already-parsed object, or the JSON as a string.
  let value: unknown = obj.response;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      // Not JSON: the caller treats a non-object value as a failed attempt.
      value = null;
    }
  }
  return { ok: true, value, inputTokens, outputTokens, latencyMs };
}
