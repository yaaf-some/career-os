import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey, SignJWT } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanupExpiredStsTokens, type PermissionGroup, resolvePermissionIds } from '../src/cloudflare';
import type { Env } from '../src/env';
import { createStsApp } from '../src/index';
import { GITHUB_OIDC_ISSUER } from '../src/policy';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const REPO = 'yaaf-some/career-os';
const AUD = 'career-os-sts';

const BASE_ENV: Env = {
  GITHUB_REPO: REPO,
  STS_AUDIENCE: AUD,
  CF_MASTER_TOKEN: 'cf-master-placeholder',
  CF_ACCOUNT_ID: 'acct-placeholder',
  CF_ZONE_ID: 'zone-placeholder',
  R2_PARENT_ACCESS_KEY_ID: 'r2-parent-placeholder',
  TOFU_STATE_PASSPHRASE: 'passphrase-placeholder',
  ALLOWED_EMAIL: 'you@example.com',
  HEALTH_CHECK_CLIENT_ID: 'health-id-placeholder',
  HEALTH_CHECK_CLIENT_SECRET: 'health-secret-placeholder',
};

const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: 'pg-access-apps-read',
    name: 'Access: Apps and Policies Read',
    scopes: ['com.cloudflare.api.account'],
  },
  {
    id: 'pg-access-apps-write',
    name: 'Access: Apps and Policies Write',
    scopes: ['com.cloudflare.api.account'],
  },
  { id: 'pg-svc-read', name: 'Access: Service Tokens Read', scopes: ['com.cloudflare.api.account'] },
  {
    id: 'pg-org-read',
    name: 'Access: Organizations, Identity Providers, and Groups Read',
    scopes: ['com.cloudflare.api.account'],
  },
  { id: 'pg-d1-read', name: 'D1 Read', scopes: ['com.cloudflare.api.account'] },
  { id: 'pg-d1-edit', name: 'D1 Edit', scopes: ['com.cloudflare.api.account'] },
  { id: 'pg-aigw-read', name: 'AI Gateway Read', scopes: ['com.cloudflare.api.account'] },
  { id: 'pg-aigw-edit', name: 'AI Gateway Edit', scopes: ['com.cloudflare.api.account'] },
  { id: 'pg-workers-read', name: 'Workers Scripts Read', scopes: ['com.cloudflare.api.account'] },
  { id: 'pg-workers-edit', name: 'Workers Scripts Edit', scopes: ['com.cloudflare.api.account'] },
  { id: 'pg-billing-read', name: 'Billing Read', scopes: ['com.cloudflare.api.account'] },
  { id: 'pg-zone-read', name: 'Zone Read', scopes: ['com.cloudflare.api.account.zone'] },
  { id: 'pg-zset-read', name: 'Zone Settings Read', scopes: ['com.cloudflare.api.account.zone'] },
  { id: 'pg-zset-edit', name: 'Zone Settings Edit', scopes: ['com.cloudflare.api.account.zone'] },
  { id: 'pg-dns-read', name: 'DNS Read', scopes: ['com.cloudflare.api.account.zone'] },
  { id: 'pg-dns-write', name: 'DNS Write', scopes: ['com.cloudflare.api.account.zone'] },
  { id: 'pg-waf-read', name: 'Zone WAF Read', scopes: ['com.cloudflare.api.account.zone'] },
  { id: 'pg-waf-edit', name: 'Zone WAF Edit', scopes: ['com.cloudflare.api.account.zone'] },
  { id: 'pg-routes-edit', name: 'Workers Routes Edit', scopes: ['com.cloudflare.api.account.zone'] },
];

let privateKey: CryptoKey;
let getKey: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const publicJwk = await exportJWK(pair.publicKey);
  publicJwk.kid = 'gh-key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  getKey = createLocalJWKSet({ keys: [publicJwk] });
});

async function signOidc(
  overrides: Record<string, unknown> = {},
  issuer = GITHUB_OIDC_ISSUER,
  audience = AUD,
) {
  const claims = {
    repository: REPO,
    ref: 'refs/heads/main',
    ref_type: 'branch',
    environment: 'infra-plan',
    job_workflow_ref: `${REPO}/.github/workflows/infra.yml@refs/heads/main`,
    run_id: '123456789',
    ...overrides,
  };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'gh-key-1' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(Math.floor(NOW.getTime() / 1000) - 10)
    .setExpirationTime(Math.floor(NOW.getTime() / 1000) + 300)
    .sign(privateKey);
}

interface CfCall {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

function fakeCloudflare(opts: { tokenName?: string } = {}) {
  const calls: CfCall[] = [];
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace('/client/v4', '');
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ method, path, body });

    if (method === 'GET' && path.endsWith('/tokens/permission_groups')) {
      return Response.json({ success: true, result: PERMISSION_GROUPS });
    }
    if (method === 'POST' && path.endsWith('/tokens')) {
      return Response.json({
        success: true,
        result: {
          id: 'tok-ephemeral-123',
          value: 'cf-ephemeral-secret',
          expires_on: body?.expires_on,
        },
      });
    }
    if (method === 'POST' && path.endsWith('/r2/temp-access-credentials')) {
      return Response.json({
        success: true,
        result: {
          accessKeyId: 'r2-temp-id',
          secretAccessKey: 'r2-temp-secret',
          sessionToken: 'r2-temp-session',
        },
      });
    }
    if (method === 'GET' && /\/tokens\/[^/]+$/.test(path)) {
      return Response.json({
        success: true,
        result: { id: 'tok-ephemeral-123', name: opts.tokenName ?? 'career-os-sts-infra-plan-123' },
      });
    }
    if (method === 'DELETE' && /\/tokens\/[^/]+$/.test(path)) {
      return Response.json({ success: true, result: { id: 'tok-ephemeral-123' } });
    }
    return Response.json({ success: false, errors: [{ message: 'unexpected call' }] }, { status: 404 });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe('career-os-sts OIDC broker', () => {
  it('answers 200 on /healthz', async () => {
    const app = createStsApp({ getKey, now: () => NOW });
    const res = await app.request('/healthz', {}, BASE_ENV);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('fails closed with 503 when base or role secrets are missing', async () => {
    const app = createStsApp({ getKey, now: () => NOW });
    const jwt = await signOidc();
    const res1 = await app.request(
      '/token',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'infra-plan' }),
      },
      { ...BASE_ENV, CF_MASTER_TOKEN: '' },
    );
    expect(res1.status).toBe(503);

    const res2 = await app.request(
      '/token',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'infra-plan' }),
      },
      { ...BASE_ENV, TOFU_STATE_PASSPHRASE: '' },
    );
    expect(res2.status).toBe(503);
  });

  it('rejects missing, invalid, wrong-issuer, and wrong-audience OIDC tokens with 401', async () => {
    const app = createStsApp({ getKey, now: () => NOW });
    const req = (auth?: string) =>
      app.request(
        '/token',
        {
          method: 'POST',
          headers: {
            ...(auth ? { authorization: auth } : {}),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ role: 'infra-plan' }),
        },
        BASE_ENV,
      );

    expect((await req()).status).toBe(401);
    expect((await req('Bearer not-a-jwt')).status).toBe(401);
    expect((await req(`Bearer ${await signOidc({}, 'https://evil.example', AUD)}`)).status).toBe(401);
    expect((await req(`Bearer ${await signOidc({}, GITHUB_OIDC_ISSUER, 'wrong-aud')}`)).status).toBe(401);
  });

  it('rejects non-main refs, wrong repos, PR refs, and mismatched workflow/environment claims with 403', async () => {
    const app = createStsApp({ getKey, now: () => NOW });
    const send = async (role: string, claims: Record<string, unknown>) => {
      const jwt = await signOidc(claims);
      return app.request(
        '/token',
        {
          method: 'POST',
          headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
          body: JSON.stringify({ role }),
        },
        BASE_ENV,
      );
    };

    expect((await send('infra-plan', { repository: 'other/repo' })).status).toBe(403);
    expect((await send('infra-plan', { ref: 'refs/heads/feature' })).status).toBe(403);
    expect((await send('infra-plan', { ref: 'refs/pull/42/merge', ref_type: 'tag' })).status).toBe(403);
    expect((await send('infra-apply', { environment: 'infra-plan' })).status).toBe(403);
    expect(
      (
        await send('infra-apply', {
          environment: 'infra-apply',
          job_workflow_ref: `${REPO}/.github/workflows/drift.yml@refs/heads/main`,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await send('infra-plan', {
          job_workflow_ref: `${REPO}/.github/workflows/infra.yml@refs/heads/feat`,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await send('deploy', {
          environment: 'production',
          job_workflow_ref: `${REPO}/.github/workflows/ci.yml@refs/heads/main`,
        })
      ).status,
    ).toBe(403);
  });

  it('mints 15-minute infra-plan credentials, R2 temp creds, and passphrase without health secrets', async () => {
    const { fetcher, calls } = fakeCloudflare();
    const app = createStsApp({ fetcher, getKey, now: () => NOW });
    const jwt = await signOidc({
      environment: 'infra-plan',
      job_workflow_ref: `${REPO}/.github/workflows/infra.yml@refs/heads/main`,
    });

    const res = await app.request(
      '/token',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'infra-plan', r2_mode: 'read-write' }),
      },
      BASE_ENV,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.token_id).toBe('tok-ephemeral-123');
    expect(body.api_token).toBe('cf-ephemeral-secret');
    expect(body.expires_on).toBe('2026-12-15T12:15:00.000Z');
    expect(body.passphrase).toBe('passphrase-placeholder');
    expect(body.allowed_email).toBe('you@example.com');
    expect(body.health_check_client_id).toBeUndefined();
    expect(body.health_check_client_secret).toBeUndefined();
    expect(body.r2).toEqual({
      accessKeyId: 'r2-temp-id',
      secretAccessKey: 'r2-temp-secret',
      sessionToken: 'r2-temp-session',
      endpoint: 'https://acct-placeholder.r2.cloudflarestorage.com',
    });

    const createTokenCall = calls.find((c) => c.method === 'POST' && c.path.endsWith('/tokens'));
    expect(String(createTokenCall?.body?.name)).toMatch(/^career-os-sts-infra-plan-123456789-/);
    expect(createTokenCall?.body?.expires_on).toBe('2026-12-15T12:15:00.000Z');
    const r2Call = calls.find((c) => c.method === 'POST' && c.path.endsWith('/r2/temp-access-credentials'));
    expect(r2Call?.body).toMatchObject({
      bucket: 'career-os-tfstate',
      parentAccessKeyId: 'r2-parent-placeholder',
      permission: 'object-read-write',
      ttlSeconds: 900,
    });
  });

  it('supports conformance (r2_mode: none) and drift (r2_mode: read-only) under infra-plan', async () => {
    const { fetcher, calls } = fakeCloudflare();
    const app = createStsApp({ fetcher, getKey, now: () => NOW });

    const confJwt = await signOidc({
      environment: 'infra-plan',
      job_workflow_ref: `${REPO}/.github/workflows/conformance.yml@refs/heads/main`,
    });
    const confRes = await app.request(
      '/token',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${confJwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'infra-plan', r2_mode: 'none' }),
      },
      BASE_ENV,
    );
    expect(confRes.status).toBe(200);
    const confBody = (await confRes.json()) as Record<string, unknown>;
    expect(confBody.r2).toBeUndefined();
    expect(confBody.passphrase).toBeUndefined();
    expect(calls.some((c) => c.path.endsWith('/r2/temp-access-credentials'))).toBe(false);

    const driftJwt = await signOidc({
      environment: 'infra-plan',
      job_workflow_ref: `${REPO}/.github/workflows/drift.yml@refs/heads/main`,
    });
    const driftRes = await app.request(
      '/token',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${driftJwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'infra-plan', r2_mode: 'read-only' }),
      },
      BASE_ENV,
    );
    expect(driftRes.status).toBe(200);
    const r2Call = calls.find((c) => c.path.endsWith('/r2/temp-access-credentials'));
    expect(r2Call?.body?.permission).toBe('object-read-only');
  });

  it('mints deploy credentials with health check secrets and never exposes R2 or passphrase', async () => {
    const { fetcher } = fakeCloudflare();
    const app = createStsApp({ fetcher, getKey, now: () => NOW });
    const jwt = await signOidc({
      environment: 'production',
      job_workflow_ref: `${REPO}/.github/workflows/deploy.yml@refs/heads/main`,
    });

    const denied = await app.request(
      '/token',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'deploy', r2_mode: 'read-only' }),
      },
      BASE_ENV,
    );
    expect(denied.status).toBe(403);

    const res = await app.request(
      '/token',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'deploy' }),
      },
      BASE_ENV,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.passphrase).toBeUndefined();
    expect(body.r2).toBeUndefined();
    expect(body.allowed_email).toBe('you@example.com');
    expect(body.health_check_client_id).toBe('health-id-placeholder');
    expect(body.health_check_client_secret).toBe('health-secret-placeholder');
  });

  it('revokes STS tokens and refuses to revoke non-STS tokens', async () => {
    const jwt = await signOidc({
      environment: 'production',
      job_workflow_ref: `${REPO}/.github/workflows/deploy.yml@refs/heads/main`,
    });

    const goodCf = fakeCloudflare({ tokenName: 'career-os-sts-deploy-change-me' });
    const app1 = createStsApp({ fetcher: goodCf.fetcher, getKey, now: () => NOW });
    const res1 = await app1.request(
      '/revoke',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ token_id: 'token-change-me' }),
      },
      BASE_ENV,
    );
    expect(res1.status).toBe(200);
    expect(goodCf.calls.some((c) => c.method === 'DELETE')).toBe(true);

    const badCf = fakeCloudflare({ tokenName: 'career-os-app-read' });
    const app2 = createStsApp({ fetcher: badCf.fetcher, getKey, now: () => NOW });
    const res2 = await app2.request(
      '/revoke',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ token_id: 'token-change-me-2' }),
      },
      BASE_ENV,
    );
    expect(res2.status).toBe(403);
    expect(badCf.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('cleans up expired and stale STS tokens only', async () => {
    const deleted: string[] = [];
    const fetcher = vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname.replace('/client/v4', '');
      if ((init.method ?? 'GET') === 'GET') {
        return Response.json({
          success: true,
          result: [
            { id: 't1', name: 'career-os-sts-plan-1', expires_on: '2026-12-15T11:50:00Z' },
            {
              id: 't2',
              name: 'career-os-sts-plan-2',
              expires_on: '2026-12-15T12:10:00Z',
              issued_on: '2026-12-15T11:55:00Z',
            },
            { id: 't3', name: 'career-os-sts-plan-3', issued_on: '2026-12-15T08:00:00Z' },
            { id: 't4', name: 'career-os-app-read', expires_on: '2026-12-01T00:00:00Z' },
          ],
        });
      }
      deleted.push(path);
      return Response.json({ success: true, result: {} });
    }) as unknown as typeof fetch;

    const result = await cleanupExpiredStsTokens({
      fetcher,
      masterToken: 'm',
      accountId: 'a',
      now: NOW,
    });
    expect(result).toEqual({ deleted: 2 });
    expect(deleted).toEqual(['/accounts/a/tokens/t1', '/accounts/a/tokens/t3']);
  });

  it('resolves permission aliases and rejects unknown permissions', () => {
    const ids = resolvePermissionIds(
      PERMISSION_GROUPS,
      [['Access: Apps and Policies Edit', 'Access: Apps and Policies Write']],
      'com.cloudflare.api.account',
    );
    expect(ids).toEqual([{ id: 'pg-access-apps-write', name: 'Access: Apps and Policies Write' }]);

    expect(() =>
      resolvePermissionIds(PERMISSION_GROUPS, [['Nonexistent Permission']], 'com.cloudflare.api.account'),
    ).toThrow(/Permission group not found/);
  });
});
