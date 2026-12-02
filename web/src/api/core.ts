/**
 * The one way to call the API. Feature folders put their own calls in a local
 * `api.ts` built on `request`, so features never edit a shared client.
 */

/** Error from the API's `{error, code}` body. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  const text = await res.text();
  try {
    const body = JSON.parse(text) as { error?: unknown; code?: unknown };
    if (typeof body.error === 'string') {
      return new ApiError(body.error, res.status, typeof body.code === 'string' ? body.code : null);
    }
  } catch {
    // not JSON
  }
  return new ApiError(text || `API request failed (${res.status})`, res.status, null);
}

/** JSON request to the API. Failures, including network ones, throw `ApiError`. */
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        // EVO-2: the server refuses writes without it (a cross-site form can't send it).
        'X-CareerOS-Client': 'web',
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(
      'Cannot reach Career OS. Check your connection and Tailscale.',
      0,
      'NETWORK_ERROR',
    );
  }
  if (!res.ok) throw await toApiError(res);
  // A 204 (a delete) has no body.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** A key for one confirm dialog: make it when the dialog opens. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * JOB-16: a write to Google (Docs, Gmail drafts, Calendar events, folders).
 * Call it only from a confirm action. The server refuses these writes without
 * the confirm header, and refuses a repeat of the same key, so pass the key
 * made when the dialog opened: a double-fired confirm then makes nothing new.
 */
export function confirmedWrite(
  init: RequestInit = {},
  key: string = newIdempotencyKey(),
): RequestInit {
  return {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      'X-CareerOS-Confirm': 'true',
      'Idempotency-Key': key,
    },
  };
}
