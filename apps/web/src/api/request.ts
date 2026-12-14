/** An API failure, from the Worker's `{error, code}` body or from the network. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    /** Extra fields from the Worker's body, e.g. the `factId` a settings refusal names. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * The one fetch every call to the Worker goes through: the typed
 * `hc` client (`rpc.ts`) uses it. It sends `X-CareerOS-Client: web`, which the Worker requires on writes
 * (a cross-site form cannot set it), and returns only a successful response: any failure, the
 * network included, throws `ApiError`.
 */
export async function clientFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  // `init.headers` may be a Headers object (the typed client sends one), so merge, never spread.
  const headers = new Headers({ 'Content-Type': 'application/json' });
  for (const [key, value] of new Headers(init.headers)) headers.set(key, value);
  headers.set('X-CareerOS-Client', 'web');
  let res: Response;
  try {
    res = await fetch(input, { ...init, headers });
  } catch {
    throw new ApiError(
      'Cannot reach Career OS. Check your connection, or sign in again.',
      0,
      'NETWORK_ERROR',
    );
  }
  if (!res.ok) {
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      // Not JSON: fall back to the text or the status.
    }
    const message = typeof body.error === 'string' ? body.error : text || `Request failed (${res.status})`;
    throw new ApiError(message, res.status, typeof body.code === 'string' ? body.code : null, body);
  }
  return res;
}
