/**
 * The discovery HTTP client (ADR-025 section 2, docs/trust.md section 2).
 * GET only, a descriptive user agent with no contact details, no redirects followed,
 * a timeout, and a size cap read while streaming. A block or a 429 is a result, not a
 * thing to route around: the caller records it and backs off.
 */

export const USER_AGENT = 'career-os-discovery/1.0';
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_AFTER_SEC = 900;
const MIN_RETRY_AFTER_SEC = 60;
const MAX_RETRY_AFTER_SEC = 3600;

export type Fetcher = typeof fetch;

export type FetchOutcome =
  | { ok: true; body: unknown }
  | { ok: false; kind: 'rate_limited'; retryAfterSec: number }
  | { ok: false; kind: 'blocked'; status: number }
  | { ok: false; kind: 'failed'; status: number | null; reason: string };

/** Reads a response body, failing once it grows past `max` bytes. */
export async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > max) throw new Error('response too large');
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new Error('response too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Retry-After as seconds, clamped to a sane backoff. A missing or odd header gets the default. */
export function parseRetryAfter(header: string | null, nowMs: number = Date.now()): number {
  let seconds = DEFAULT_RETRY_AFTER_SEC;
  if (header !== null) {
    const asNumber = Number(header);
    if (Number.isFinite(asNumber)) {
      seconds = asNumber;
    } else {
      const asDate = Date.parse(header);
      if (Number.isFinite(asDate)) seconds = (asDate - nowMs) / 1000;
    }
  }
  return Math.min(MAX_RETRY_AFTER_SEC, Math.max(MIN_RETRY_AFTER_SEC, Math.ceil(seconds)));
}

export interface GetOptions {
  /** `json` parses the body; `text` returns it as a string (an RSS feed). Default `json`. */
  format?: 'json' | 'text';
  /** Extra request headers (a feed's API key). They replace the defaults of the same name. */
  headers?: Record<string, string>;
}

export function getJson(fetcher: Fetcher, url: string): Promise<FetchOutcome> {
  return getBody(fetcher, url, {});
}

export async function getBody(fetcher: Fetcher, url: string, opts: GetOptions): Promise<FetchOutcome> {
  const format = opts.format ?? 'json';
  let res: Response;
  try {
    res = await fetcher(url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        accept: format === 'json' ? 'application/json' : 'application/rss+xml, application/xml, text/xml',
        'user-agent': USER_AGENT,
        ...opts.headers,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, kind: 'failed', status: null, reason: 'network' };
  }
  if (res.status === 429) {
    return {
      ok: false,
      kind: 'rate_limited',
      retryAfterSec: parseRetryAfter(res.headers.get('retry-after')),
    };
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    return { ok: false, kind: 'blocked', status: res.status };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, kind: 'failed', status: res.status, reason: 'http' };
  }
  try {
    const text = await readCapped(res, MAX_RESPONSE_BYTES);
    return { ok: true, body: format === 'json' ? (JSON.parse(text) as unknown) : text };
  } catch {
    return { ok: false, kind: 'failed', status: res.status, reason: 'bad_body' };
  }
}
