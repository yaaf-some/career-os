import type { AppType } from '@worker/app';
import { hc } from 'hono/client';
import { clientFetch } from './request';

/**
 * The typed client for the Worker's `/api` (ADR-039): each call's input and response come from the
 * Worker's own routes, so a changed route is a type error here instead of a wrong guess at runtime.
 * `AppType` is a type-only import from declarations (`pnpm --filter @career-os/worker types`), so
 * no Worker code reaches the bundle. It goes through `clientFetch`, so it sends the client header
 * and fails with `ApiError` like every other call.
 */
export const rpc = hc<AppType>('/api', { fetch: clientFetch });

/** The parsed body of a typed call. `clientFetch` has already thrown on any failure. */
export async function json<T>(call: Promise<{ json(): Promise<T> }>): Promise<T> {
  return (await call).json();
}
