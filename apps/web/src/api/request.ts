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
 * A JSON call to the Worker. Every call sends `X-CareerOS-Client: web`, which the Worker requires on
 * writes (a cross-site form cannot set it). Any failure, the network included, throws `ApiError`.
 */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-CareerOS-Client': 'web', ...init.headers },
    });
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
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
