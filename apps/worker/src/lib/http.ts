import { zValidator } from '@hono/zod-validator';
import type { Context, MiddlewareHandler } from 'hono';
import type { ZodType, z } from 'zod';
import type { AppBindings } from '../env';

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
  if (!parsed.success) throw invalidRequest(parsed.error);
  return parsed.data;
}

/** The 400 every bad input gets: `path: message` of the first issue, code `INVALID_REQUEST`. */
function invalidRequest(error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[];
}): HttpError {
  const first = error.issues[0];
  const where = first && first.path.length > 0 ? `${first.path.join('.')}: ` : '';
  return new HttpError(400, `${where}${first?.message ?? 'invalid request'}`, 'INVALID_REQUEST');
}

/**
 * A zod validator for a route's `query`, `param` or `header` input. Same 400 body as `parseBody`,
 * and it types the input for the web's `hc<AppType>` client (ADR-039). JSON bodies still go
 * through `parseBody`, which also caps their size.
 */
export function validate<Target extends 'query' | 'param' | 'header', Schema extends ZodType>(
  target: Target,
  schema: Schema,
) {
  return zValidator(target, schema, (result) => {
    if (!result.success) throw invalidRequest(result.error);
  });
}

/**
 * Types a route's JSON body for the web's `hc<AppType>` client (ADR-039) and does nothing else:
 * the handler still reads it with `parseBody`, which caps its size and keeps the `BAD_JSON` and
 * `INVALID_REQUEST` answers. Pass the same schema to both.
 */
export function jsonBody<Schema extends ZodType>(
  _schema: Schema,
): MiddlewareHandler<AppBindings, string, { in: { json: z.input<Schema> } }> {
  return async (_c, next) => {
    await next();
  };
}

/** A clamped integer query parameter. */
export function intParam(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = value === undefined ? Number.NaN : Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export const newId = (): string => crypto.randomUUID();

export const nowIso = (): string => new Date().toISOString();
