import { createApp } from '../src/app';
import type { AiBinding } from '../src/extract/ai';
import type { Env } from '../src/env';
import { FakeD1 } from './d1';
import { AUD, EMAIL, TEAM, makeIssuer } from './helpers';

/** An authenticated client for the whole app over a fresh, migrated in-memory database. */
export async function makeClient(options: { ai?: AiBinding } = {}) {
  const { getKey, sign } = await makeIssuer();
  const app = createApp({ getKey });
  const d1 = new FakeD1();
  const env: Env = {
    ENVIRONMENT: 'test',
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ALLOWED_EMAIL: EMAIL,
    DB: d1.asD1(),
    ASSETS: { fetch: async () => new Response('spa') } as unknown as Fetcher,
    ...(options.ai ? { AI: options.ai } : {}),
  };

  async function call(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; json: any }> {
    const res = await app.request(
      path,
      {
        method,
        headers: {
          'cf-access-jwt-assertion': await sign(),
          'x-careeros-client': 'web',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      },
      env,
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
  };
}

export type Client = Awaited<ReturnType<typeof makeClient>>;
