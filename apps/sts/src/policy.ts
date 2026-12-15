import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

export type StsRole = 'infra-plan' | 'infra-apply' | 'deploy';
export type R2Mode = 'read-write' | 'read-only' | 'none';

export interface RolePolicy {
  environment: string;
  workflowPattern: RegExp;
  defaultR2Mode: R2Mode;
  allowR2Write: boolean;
  needsPassphrase: boolean;
  includeHealthCheck: boolean;
  accountPermissions: readonly (readonly string[])[];
  zonePermissions: readonly (readonly string[])[];
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function rolePolicy(role: StsRole, repo: string): RolePolicy {
  const escaped = escapeRegex(repo);
  switch (role) {
    case 'infra-plan':
      return {
        environment: 'infra-plan',
        workflowPattern: new RegExp(
          `^${escaped}/\\.github/workflows/(infra|drift|conformance)\\.yml@refs/heads/main$`,
        ),
        defaultR2Mode: 'read-write',
        allowR2Write: true,
        needsPassphrase: true,
        includeHealthCheck: false,
        accountPermissions: [
          ['Access: Apps and Policies Read'],
          ['Access: Service Tokens Read'],
          ['D1 Read'],
          ['AI Gateway Read'],
          ['Workers Scripts Read'],
          ['Billing Read'],
        ],
        zonePermissions: [['Zone Read'], ['Zone Settings Read'], ['DNS Read'], ['Zone WAF Read']],
      };
    case 'infra-apply':
      return {
        environment: 'infra-apply',
        workflowPattern: new RegExp(`^${escaped}/\\.github/workflows/infra\\.yml@refs/heads/main$`),
        defaultR2Mode: 'read-write',
        allowR2Write: true,
        needsPassphrase: true,
        includeHealthCheck: false,
        accountPermissions: [
          ['Access: Apps and Policies Edit', 'Access: Apps and Policies Write'],
          ['Access: Service Tokens Read'],
          ['D1 Edit', 'D1 Write'],
          ['AI Gateway Edit', 'AI Gateway Write'],
          ['Workers Scripts Read'],
        ],
        zonePermissions: [
          ['Zone Read'],
          ['Zone Settings Edit', 'Zone Settings Write'],
          ['DNS Edit', 'DNS Write'],
          ['Zone WAF Edit', 'Zone WAF Write'],
        ],
      };
    case 'deploy':
      return {
        environment: 'production',
        workflowPattern: new RegExp(`^${escaped}/\\.github/workflows/deploy\\.yml@refs/heads/main$`),
        defaultR2Mode: 'none',
        allowR2Write: false,
        needsPassphrase: false,
        includeHealthCheck: true,
        accountPermissions: [
          ['Workers Scripts Edit', 'Workers Scripts Write'],
          ['D1 Edit', 'D1 Write'],
          ['Access: Apps and Policies Read'],
          ['Access: Organizations Read', 'Access: Organizations, Identity Providers, and Groups Read'],
          ['Access: Service Tokens Read'],
        ],
        zonePermissions: [
          ['Workers Routes Edit', 'Workers Routes Write'],
          ['DNS Edit', 'DNS Write'],
        ],
      };
  }
}

export interface VerifiedGithubClaims {
  repository: string;
  ref: string;
  environment: string;
  jobWorkflowRef: string;
  runId: string;
}

export type OidcResult =
  | { ok: true; claims: VerifiedGithubClaims }
  | { ok: false; status: 401 | 403; reason: string };

export const GITHUB_OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const GITHUB_JWKS_URL = new URL(`${GITHUB_OIDC_ISSUER}/.well-known/jwks`);

let cachedJwks: JWTVerifyGetKey | undefined;
function githubJwks(): JWTVerifyGetKey {
  if (!cachedJwks) {
    cachedJwks = createRemoteJWKSet(GITHUB_JWKS_URL);
  }
  return cachedJwks;
}

export function extractBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

/**
 * Verifies a GitHub Actions OIDC JWT and enforces strict branch (`refs/heads/main`),
 * repository, environment, and workflow-ref rules before any secret or token is minted.
 */
export async function verifyGithubOidc(
  token: string | null | undefined,
  opts: {
    repo: string;
    audience: string;
    role?: StsRole;
    getKey?: JWTVerifyGetKey;
    now?: Date;
  },
): Promise<OidcResult> {
  if (!token) return { ok: false, status: 401, reason: 'missing bearer token' };

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(token, opts.getKey ?? githubJwks(), {
      issuer: GITHUB_OIDC_ISSUER,
      audience: opts.audience,
      algorithms: ['RS256'],
      currentDate: opts.now,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    return { ok: false, status: 401, reason: 'invalid OIDC token' };
  }

  const repository = typeof payload.repository === 'string' ? payload.repository : '';
  const ref = typeof payload.ref === 'string' ? payload.ref : '';
  const refType = typeof payload.ref_type === 'string' ? payload.ref_type : '';
  const environment = typeof payload.environment === 'string' ? payload.environment : '';
  const jobWorkflowRef = typeof payload.job_workflow_ref === 'string' ? payload.job_workflow_ref : '';
  const runId = typeof payload.run_id === 'string' ? payload.run_id : '';

  if (repository.toLowerCase() !== opts.repo.toLowerCase()) {
    return { ok: false, status: 403, reason: 'repository mismatch' };
  }
  if (ref !== 'refs/heads/main' || refType !== 'branch') {
    return { ok: false, status: 403, reason: 'ref must be branch main' };
  }
  if (!runId || !/^[A-Za-z0-9_-]{1,64}$/.test(runId)) {
    return { ok: false, status: 403, reason: 'missing run_id claim' };
  }

  const rolesToCheck: StsRole[] = opts.role ? [opts.role] : ['infra-plan', 'infra-apply', 'deploy'];
  const matched = rolesToCheck.some((r) => {
    const policy = rolePolicy(r, opts.repo);
    return environment === policy.environment && policy.workflowPattern.test(jobWorkflowRef);
  });

  if (!matched) {
    return { ok: false, status: 403, reason: 'environment or workflow not authorized for role' };
  }

  return {
    ok: true,
    claims: { repository, ref, environment, jobWorkflowRef, runId },
  };
}
