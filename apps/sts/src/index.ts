import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import {
  cleanupExpiredStsTokens,
  mintEphemeralToken,
  mintR2TempCredentials,
  revokeEphemeralToken,
} from './cloudflare';
import type { Env } from './env';
import { extractBearerToken, type R2Mode, rolePolicy, type StsRole, verifyGithubOidc } from './policy';

const TokenRequestSchema = z.object({
  role: z.enum(['infra-plan', 'infra-apply', 'deploy']),
  r2_mode: z.enum(['read-write', 'read-only', 'none']).optional(),
});

const RevokeRequestSchema = z.object({
  token_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{8,64}$/),
});

export interface StsDeps {
  fetcher?: typeof fetch;
  getKey?: JWTVerifyGetKey;
  now?: () => Date;
}

function isBaseConfigured(env: Partial<Env>): env is Env {
  return Boolean(
    env.GITHUB_REPO && env.STS_AUDIENCE && env.CF_MASTER_TOKEN && env.CF_ACCOUNT_ID && env.CF_ZONE_ID,
  );
}

export function createStsApp(deps: StsDeps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowFn = deps.now ?? (() => new Date());

  const app = new Hono<{ Bindings: Env }>();

  app.get('/healthz', (c) => c.json({ ok: true }));

  app.post('/token', async (c) => {
    if (!isBaseConfigured(c.env)) {
      return c.json({ error: 'sts not configured' }, 503);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'invalid JSON body' }, 400);
    }

    const parsed = TokenRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'invalid token request' }, 400);
    }

    const role: StsRole = parsed.data.role;
    const policy = rolePolicy(role, c.env.GITHUB_REPO);
    const r2Mode: R2Mode = parsed.data.r2_mode ?? policy.defaultR2Mode;

    if (r2Mode === 'read-write' && !policy.allowR2Write) {
      return c.json({ error: 'role cannot request read-write R2 credentials' }, 403);
    }
    if (r2Mode !== 'none' && policy.defaultR2Mode === 'none') {
      return c.json({ error: 'role cannot request R2 credentials' }, 403);
    }

    const auth = await verifyGithubOidc(extractBearerToken(c.req.header('authorization')), {
      repo: c.env.GITHUB_REPO,
      audience: c.env.STS_AUDIENCE,
      role,
      getKey: deps.getKey,
      now: nowFn(),
    });
    if (!auth.ok) {
      return c.json({ error: auth.reason }, auth.status);
    }

    // Fail closed if role-specific secrets are absent on the Worker.
    if (!c.env.ALLOWED_EMAIL) {
      return c.json({ error: 'ALLOWED_EMAIL not configured' }, 503);
    }
    if (r2Mode !== 'none' && !c.env.R2_PARENT_ACCESS_KEY_ID) {
      return c.json({ error: 'R2_PARENT_ACCESS_KEY_ID not configured' }, 503);
    }
    if (policy.needsPassphrase && r2Mode !== 'none' && !c.env.TOFU_STATE_PASSPHRASE) {
      return c.json({ error: 'TOFU_STATE_PASSPHRASE not configured' }, 503);
    }

    try {
      const minted = await mintEphemeralToken({
        fetcher,
        masterToken: c.env.CF_MASTER_TOKEN,
        accountId: c.env.CF_ACCOUNT_ID,
        zoneId: c.env.CF_ZONE_ID,
        role,
        runId: auth.claims.runId,
        policy,
        now: nowFn(),
      });

      const r2 =
        r2Mode !== 'none' && c.env.R2_PARENT_ACCESS_KEY_ID
          ? await mintR2TempCredentials({
              fetcher,
              masterToken: c.env.CF_MASTER_TOKEN,
              accountId: c.env.CF_ACCOUNT_ID,
              parentAccessKeyId: c.env.R2_PARENT_ACCESS_KEY_ID,
              mode: r2Mode,
            })
          : undefined;

      console.log(
        JSON.stringify({
          event: 'sts_token_minted',
          role,
          r2Mode,
          runId: auth.claims.runId,
          expiresOn: minted.expiresOn,
        }),
      );

      return c.json({
        token_id: minted.id,
        api_token: minted.value,
        expires_on: minted.expiresOn,
        account_id: c.env.CF_ACCOUNT_ID,
        zone_id: c.env.CF_ZONE_ID,
        allowed_email: c.env.ALLOWED_EMAIL,
        ...(r2 ? { r2 } : {}),
        ...(policy.needsPassphrase && r2Mode !== 'none' && c.env.TOFU_STATE_PASSPHRASE
          ? { passphrase: c.env.TOFU_STATE_PASSPHRASE }
          : {}),
        ...(policy.includeHealthCheck && c.env.HEALTH_CHECK_CLIENT_ID && c.env.HEALTH_CHECK_CLIENT_SECRET
          ? {
              health_check_client_id: c.env.HEALTH_CHECK_CLIENT_ID,
              health_check_client_secret: c.env.HEALTH_CHECK_CLIENT_SECRET,
            }
          : {}),
      });
    } catch (err) {
      console.error('STS mint failed:', err instanceof Error ? err.message : 'unknown');
      return c.json({ error: 'upstream token issuance failed' }, 502);
    }
  });

  app.post('/revoke', async (c) => {
    if (!isBaseConfigured(c.env)) {
      return c.json({ error: 'sts not configured' }, 503);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'invalid JSON body' }, 400);
    }

    const parsed = RevokeRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'invalid revoke request' }, 400);
    }

    const auth = await verifyGithubOidc(extractBearerToken(c.req.header('authorization')), {
      repo: c.env.GITHUB_REPO,
      audience: c.env.STS_AUDIENCE,
      getKey: deps.getKey,
      now: nowFn(),
    });
    if (!auth.ok) {
      return c.json({ error: auth.reason }, auth.status);
    }

    try {
      const result = await revokeEphemeralToken({
        fetcher,
        masterToken: c.env.CF_MASTER_TOKEN,
        accountId: c.env.CF_ACCOUNT_ID,
        tokenId: parsed.data.token_id,
      });
      if (!result.revoked) {
        return c.json({ error: result.reason ?? 'revoke refused' }, 403);
      }
      console.log(JSON.stringify({ event: 'sts_token_revoked', runId: auth.claims.runId }));
      return c.json({ ok: true });
    } catch (err) {
      console.error('STS revoke failed:', err instanceof Error ? err.message : 'unknown');
      return c.json({ error: 'upstream token revocation failed' }, 502);
    }
  });

  return app;
}

const app = createStsApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!isBaseConfigured(env)) return;
    ctx.waitUntil(
      cleanupExpiredStsTokens({
        fetcher: fetch,
        masterToken: env.CF_MASTER_TOKEN,
        accountId: env.CF_ACCOUNT_ID,
      }).then((r) => {
        console.log(JSON.stringify({ event: 'sts_cleanup', deleted: r.deleted }));
      }),
    );
  },
};
