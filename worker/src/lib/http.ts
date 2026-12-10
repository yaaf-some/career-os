import type { Context } from 'hono';
import type { ZodType } from 'zod';

/** An error that maps straight to a JSON response: `{error, code}` (what the web client reads). */
export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 501 | 503,
    message: string,
    readonly code: string,
    /** Extra fields for the JSON body (e.g. which fact a refusal names). Never overrides error or code. */
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Largest JSON body the API reads. Pasted postings are capped lower by their schema. */
export const MAX_BODY_BYTES = 64 * 1024;

/** Reads and validates a JSON body. Throws a 400 `HttpError` on bad input. */
export async function parseBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  const text = await c.req.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new HttpError(413, 'request body too large', 'BODY_TOO_LARGE');
  }
  let raw: unknown;
  try {
    raw = text.length === 0 ? {} : JSON.parse(text);
  } catch {
    throw new HttpError(400, 'body is not valid JSON', 'BAD_JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first && first.path.length > 0 ? `${first.path.join('.')}: ` : '';
    throw new HttpError(400, `${where}${first?.message ?? 'invalid request'}`, 'INVALID_REQUEST');
  }
  return parsed.data;
}

/** A clamped integer query parameter. */
export function intParam(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = value === undefined ? Number.NaN : Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export const newId = (): string => crypto.randomUUID();

export const nowIso = (): string => new Date().toISOString();
