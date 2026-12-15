import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

export interface AccessConfig {
  teamDomain: string;
  audience: string;
  /**
   * Audience tag of the release check's Access app (ADR-035), the one in front of the new version's
   * own preview address. An assertion made for it admits Deploy's health token and nothing else.
   */
  releaseAudience?: string;
  /**
   * Audience tag of the passkey step-up Access app (ADR-029 part 2), the one scoped to the paths
   * that ask for a fresh passkey. Its assertion admits the owner and nobody else, and marks the
   * request as stepped up. Unset, nothing is stepped up and nothing else changes.
   */
  stepUpAudience?: string;
  allowedEmail: string;
  /**
   * JSON map of Access service-token client IDs to what they are:
   * {"<client id>": "widget" | "operator" | "health"}. Unset, empty or malformed lets no token in.
   */
  serviceClients?: string;
}

/** Who is calling: the owner through a login, or a named service token. */
export type Role = 'owner' | 'widget' | 'operator' | 'health';

export type AccessResult =
  | { ok: true; user: string; role: Role; stepUp?: boolean }
  | { ok: false; status: 401 | 403 | 503; reason: string };

const SERVICE_ROLES = new Set<Role>(['widget', 'operator', 'health']);

function serviceRole(map: string | undefined, clientId: string): Role | null {
  if (!map || !clientId) return null;
  try {
    const parsed: unknown = JSON.parse(map);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const role = (parsed as Record<string, unknown>)[clientId];
    return typeof role === 'string' && SERVICE_ROLES.has(role as Role) ? (role as Role) : null;
  } catch {
    return null;
  }
}

/**
 * Owner-only reads that sit under /api: tailoring (ADR-026) is the owner's own writing, so the
 * operator's blanket read of /api does not reach it.
 */
const OWNER_ONLY_PATHS: readonly RegExp[] = [
  /^\/api\/tailor(\/|$)/,
  /^\/api\/jobs\/[^/]+\/draft(\/|$)/,
  /^\/api\/jobs\/[^/]+\/cv(\/|$)/,
  /^\/api\/jobs\/[^/]+\/prep(\/|$)/,
  /^\/api\/step-up(\/|$)/,
];

/**
 * What a service token may reach. The owner reaches everything. The widget reads
 * the briefing only. Deploy's health check (career-os-deploy-token) reads /healthz only. The operator (a Claude cloud session) reads the API except the
 * owner-only paths above; its writes are listed here one by one as they are built.
 */
export function roleAllows(role: Role, method: string, path: string): boolean {
  if (role === 'owner') return true;
  const read = method === 'GET' || method === 'HEAD';
  if (role === 'widget') return read && (path === '/api/today' || path === '/healthz');
  if (role === 'health') return read && path === '/healthz';
  if (role === 'operator') {
    if (read)
      return (
        (path.startsWith('/api/') && !OWNER_ONLY_PATHS.some((re) => re.test(path))) || path === '/healthz'
      );
    // Its writes, each checked by the Worker: hand back a posting's requirements (routes/operator.ts),
    // and hand over jobs a feed found, with the dry check first (routes/intake.ts).
    return (
      method === 'POST' &&
      (path === '/api/operator/requirements' ||
        path === '/api/operator/jobs' ||
        path === '/api/operator/match')
    );
  }
  return false;
}

/** Header Cloudflare Access adds after it authenticates the request. */
export const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';

const jwksCache = new Map<string, JWTVerifyGetKey>();

/** Cached per isolate; jose handles key rotation and refetching. */
export function accessJwks(teamDomain: string): JWTVerifyGetKey {
  let jwks = jwksCache.get(teamDomain);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    jwksCache.set(teamDomain, jwks);
  }
  return jwks;
}

/**
 * Defense in depth behind Cloudflare Access: re-verify the signed assertion
 * (signature, issuer, audience, expiry) and require the single allowed email,
 * or the client ID of a named service token (the widget, the operator).
 * Fails closed: missing configuration is a 503, never an open door.
 */
export async function verifyAccess(
  token: string | null | undefined,
  config: Partial<AccessConfig>,
  getKey?: JWTVerifyGetKey,
): Promise<AccessResult> {
  const { teamDomain, audience, allowedEmail } = config;
  if (!teamDomain || !audience || !allowedEmail) {
    return { ok: false, status: 503, reason: 'access not configured' };
  }
  if (!token) return { ok: false, status: 401, reason: 'missing access assertion' };

  const releaseAudience =
    config.releaseAudience && config.releaseAudience !== audience ? config.releaseAudience : '';
  const stepUpAudience =
    config.stepUpAudience && config.stepUpAudience !== audience && config.stepUpAudience !== releaseAudience
      ? config.stepUpAudience
      : '';
  const accepted = [audience, releaseAudience, stepUpAudience].filter(Boolean);
  try {
    const { payload } = await jwtVerify(token, getKey ?? accessJwks(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience: accepted.length > 1 ? accepted : audience,
      algorithms: ['RS256'],
    });
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    const main = auds.includes(audience);
    // The step-up app asks for a fresh passkey (ADR-029 part 2); only the owner can pass it.
    const stepUp = stepUpAudience !== '' && auds.includes(stepUpAudience);
    // An assertion made only for the release check's app reaches the health check and nothing else,
    // whoever it names: that app sits in front of a preview address, not the real site (ADR-035).
    const release = releaseAudience !== '' && auds.includes(releaseAudience);
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    if (email && email === allowedEmail.toLowerCase() && (main || stepUp))
      return stepUp
        ? { ok: true, user: email, role: 'owner', stepUp: true }
        : { ok: true, user: email, role: 'owner' };
    // A service-token assertion carries no email; its common_name is the token's client ID.
    const clientId = !email && typeof payload.common_name === 'string' ? payload.common_name : '';
    const role = serviceRole(config.serviceClients, clientId);
    if (role && (main || (role === 'health' && release))) return { ok: true, user: `service:${role}`, role };
    return { ok: false, status: 403, reason: 'identity not allowed' };
  } catch {
    return { ok: false, status: 401, reason: 'invalid access assertion' };
  }
}
