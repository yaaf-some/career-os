import { createApp } from '../src/app';
import type { Env } from '../src/env';
import type { AiBinding } from '../src/extract/ai';
import { FakeD1 } from './d1';
import { AUD, EMAIL, makeIssuer, TEAM } from './helpers';

/** An authenticated client for the whole app over a fresh, migrated in-memory database. */
export async function makeClient(
  options: { ai?: AiBinding; serviceClients?: string; ctx?: ExecutionContext; database?: D1Database } = {},
) {
  const { getKey, sign } = await makeIssuer();
  const app = createApp({ getKey });
  const d1 = new FakeD1();
  const env: Env = {
    ENVIRONMENT: 'test',
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ALLOWED_EMAIL: EMAIL,
    DB: options.database ?? d1.asD1(),
    ASSETS: { fetch: async () => new Response('spa') } as unknown as Fetcher,
    ...(options.ai ? { AI: options.ai } : {}),
    ...(options.serviceClients ? { SERVICE_CLIENTS: options.serviceClients } : {}),
  };

  /** `assertion` is the Access JWT to send; the owner's by default. */
  async function call(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    assertion?: string,
  ): Promise<{ status: number; json: any }> {
    const res = await app.request(
      path,
      {
        method,
        headers: {
          'cf-access-jwt-assertion': assertion ?? (await sign()),
          'x-careeros-client': 'web',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      },
      env,
      options.ctx,
    );
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  return {
    db: d1,
    get: (path: string) => call('GET', path),
    post: (path: string, body?: unknown) => call('POST', path, body ?? {}),
    put: (path: string, body: unknown) => call('PUT', path, body),
    patch: (path: string, body: unknown) => call('PATCH', path, body),
    call,
    /** A request as a named service token (Access common_name = its client ID), not as the owner. */
    asService: async (clientId: string, method: string, path: string, body?: unknown) =>
      call(method, path, body, {}, await sign({ email: undefined, common_name: clientId })),
  };
}

export type Client = Awaited<ReturnType<typeof makeClient>>;
