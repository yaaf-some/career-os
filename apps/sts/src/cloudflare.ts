import type { R2Mode, RolePolicy, StsRole } from './policy';

const CF_API = 'https://api.cloudflare.com/client/v4';

export const STS_TOKEN_PREFIX = 'career-os-sts-';
export const STATE_BUCKET = 'career-os-tfstate';
export const EPHEMERAL_TTL_SECONDS = 900;

export interface PermissionGroup {
  id: string;
  name: string;
  scopes: string[];
  is_selectable?: boolean;
}

export interface MintedToken {
  id: string;
  value: string;
  expiresOn: string;
}

export interface R2TempCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  endpoint: string;
}

interface CfEnvelope<T> {
  success?: boolean;
  result?: T;
  errors?: Array<{ code?: number; message?: string }>;
}

async function cfRequest<T>(
  fetcher: typeof fetch,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${token}`);
  if (init.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetcher(`${CF_API}${path}`, { ...init, headers });
  const body = (await res.json().catch(() => null)) as CfEnvelope<T> | null;
  if (!res.ok || !body?.success || body.result === undefined) {
    const detail = body?.errors?.[0]?.message ?? `HTTP ${res.status}`;
    throw new Error(`Cloudflare API ${path} failed: ${detail}`);
  }
  return body.result;
}

/** Matches an exact name or Edit/Write alias with the expected resource scope. */
export function resolvePermissionIds(
  groups: readonly PermissionGroup[],
  requestedAliases: readonly (readonly string[])[],
  requiredScope: 'com.cloudflare.api.account' | 'com.cloudflare.api.account.zone',
): { id: string; name: string }[] {
  const resolved: { id: string; name: string }[] = [];
  for (const aliases of requestedAliases) {
    const normalizedAliases = aliases.map((a) => a.toLowerCase());
    const found = groups.find(
      (g) =>
        g.is_selectable !== false &&
        Array.isArray(g.scopes) &&
        g.scopes.includes(requiredScope) &&
        normalizedAliases.includes(g.name.toLowerCase()),
    );
    if (!found) {
      throw new Error(`Permission group not found for scope ${requiredScope}: ${aliases.join(' / ')}`);
    }
    resolved.push({ id: found.id, name: found.name });
  }
  return resolved;
}

export async function mintEphemeralToken(opts: {
  fetcher: typeof fetch;
  masterToken: string;
  accountId: string;
  zoneId: string;
  role: StsRole;
  runId: string;
  policy: RolePolicy;
  now?: Date;
}): Promise<MintedToken> {
  const now = opts.now ?? new Date();
  const expiresOn = new Date(now.getTime() + EPHEMERAL_TTL_SECONDS * 1000).toISOString();
  const groups = await cfRequest<PermissionGroup[]>(
    opts.fetcher,
    opts.masterToken,
    `/accounts/${opts.accountId}/tokens/permission_groups`,
  );

  const accountGroups = resolvePermissionIds(
    groups,
    opts.policy.accountPermissions,
    'com.cloudflare.api.account',
  );
  const zoneGroups = resolvePermissionIds(
    groups,
    opts.policy.zonePermissions,
    'com.cloudflare.api.account.zone',
  );

  const policies: Array<{
    effect: 'allow';
    resources: Record<string, string>;
    permission_groups: { id: string }[];
  }> = [];

  if (accountGroups.length > 0) {
    policies.push({
      effect: 'allow',
      resources: { [`com.cloudflare.api.account.${opts.accountId}`]: '*' },
      permission_groups: accountGroups.map((g) => ({ id: g.id })),
    });
  }
  if (zoneGroups.length > 0) {
    policies.push({
      effect: 'allow',
      resources: { [`com.cloudflare.api.account.zone.${opts.zoneId}`]: '*' },
      permission_groups: zoneGroups.map((g) => ({ id: g.id })),
    });
  }

  const suffix = crypto.randomUUID().slice(0, 8);
  const name = `${STS_TOKEN_PREFIX}${opts.role}-${opts.runId}-${suffix}`;

  const created = await cfRequest<{ id?: string; value?: string; expires_on?: string }>(
    opts.fetcher,
    opts.masterToken,
    `/accounts/${opts.accountId}/tokens`,
    {
      method: 'POST',
      body: JSON.stringify({
        name,
        policies,
        expires_on: expiresOn,
      }),
    },
  );

  if (!created.id || !created.value) {
    throw new Error('Cloudflare token create response missing id or value');
  }
  return { id: created.id, value: created.value, expiresOn: created.expires_on ?? expiresOn };
}

export async function mintR2TempCredentials(opts: {
  fetcher: typeof fetch;
  masterToken: string;
  accountId: string;
  parentAccessKeyId: string;
  mode: Exclude<R2Mode, 'none'>;
}): Promise<R2TempCredentials> {
  const permission = opts.mode === 'read-write' ? 'object-read-write' : 'object-read-only';
  const creds = await cfRequest<{
    accessKeyId?: string;
    secretAccessKey?: string;
    sessionToken?: string;
  }>(opts.fetcher, opts.masterToken, `/accounts/${opts.accountId}/r2/temp-access-credentials`, {
    method: 'POST',
    body: JSON.stringify({
      bucket: STATE_BUCKET,
      parentAccessKeyId: opts.parentAccessKeyId,
      permission,
      ttlSeconds: EPHEMERAL_TTL_SECONDS,
    }),
  });

  if (!creds.accessKeyId || !creds.secretAccessKey || !creds.sessionToken) {
    throw new Error('Cloudflare R2 temp credentials response missing fields');
  }
  return {
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    sessionToken: creds.sessionToken,
    endpoint: `https://${opts.accountId}.r2.cloudflarestorage.com`,
  };
}

/**
 * Revokes an ephemeral token only after confirming its name carries the `career-os-sts-`
 * prefix, so CI can never use `/revoke` against owner or app tokens.
 */
export async function revokeEphemeralToken(opts: {
  fetcher: typeof fetch;
  masterToken: string;
  accountId: string;
  tokenId: string;
}): Promise<{ revoked: boolean; reason?: string }> {
  const details = await cfRequest<{ id?: string; name?: string }>(
    opts.fetcher,
    opts.masterToken,
    `/accounts/${opts.accountId}/tokens/${opts.tokenId}`,
  );
  if (!details.name || !details.name.startsWith(STS_TOKEN_PREFIX)) {
    return { revoked: false, reason: 'refusing to revoke non-STS token' };
  }
  await cfRequest<unknown>(
    opts.fetcher,
    opts.masterToken,
    `/accounts/${opts.accountId}/tokens/${opts.tokenId}`,
    { method: 'DELETE' },
  );
  return { revoked: true };
}

interface ListedAccountToken {
  id: string;
  name: string;
  expires_on?: string | null;
  issued_on?: string | null;
}

/** Deletes any `career-os-sts-*` token whose expiry has passed (or issued > 2 hours ago). */
export async function cleanupExpiredStsTokens(opts: {
  fetcher: typeof fetch;
  masterToken: string;
  accountId: string;
  now?: Date;
}): Promise<{ deleted: number }> {
  const now = opts.now ?? new Date();
  const staleCutoffMs = now.getTime() - 2 * 3_600_000;
  const tokens = await cfRequest<ListedAccountToken[]>(
    opts.fetcher,
    opts.masterToken,
    `/accounts/${opts.accountId}/tokens?per_page=100`,
  );

  let deleted = 0;
  for (const t of tokens) {
    if (!t.name?.startsWith(STS_TOKEN_PREFIX)) continue;
    const expired = typeof t.expires_on === 'string' && Date.parse(t.expires_on) <= now.getTime();
    const stale = typeof t.issued_on === 'string' && Date.parse(t.issued_on) <= staleCutoffMs;
    if (!expired && !stale) continue;
    await cfRequest<unknown>(opts.fetcher, opts.masterToken, `/accounts/${opts.accountId}/tokens/${t.id}`, {
      method: 'DELETE',
    });
    deleted++;
  }
  return { deleted };
}
