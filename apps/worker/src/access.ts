import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

export interface AccessConfig {
  teamDomain: string;
  audience: string;
  /**
   * Audience tag of the release check's Access app (ADR-035), the one in front of the new version's
   * own preview address. An assertion made for it admits Deploy's health token and nothing else.
   */
  releaseAudience?: string;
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
  | { ok: true; user: string; role: Role }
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
 * Parses `ALLOWED_EMAIL`: either one email string or a JSON array of 1 to 2 non-empty email
 * addresses (ADR-045). Returns an empty set when missing or malformed so callers fail closed (503).
 */
export function parseAllowedEmails(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  const trimmed = raw.trim();
  if (!trimmed) return new Set();

  const isEmail = (s: unknown): s is string =>
    typeof s === 'string' && s.trim().length > 0 && !/\s/.test(s.trim()) && s.includes('@');

  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 2) return new Set();
      if (!parsed.every(isEmail)) return new Set();
      return new Set(parsed.map((s) => s.trim().toLowerCase()));
    } catch {
      return new Set();
    }
  }

  return isEmail(trimmed) ? new Set([trimmed.toLowerCase()]) : new Set();
}

/**
 * Defense in depth behind Cloudflare Access: re-verify the signed assertion
 * (signature, issuer, audience, expiry) and require one of the owner's allowed
 * addresses (at most two, ADR-045), or the client ID of a named service token.
 * Fails closed: missing or malformed configuration is a 503, never an open door.
 */
export async function verifyAccess(
  token: string | null | undefined,
  config: Partial<AccessConfig>,
  getKey?: JWTVerifyGetKey,
): Promise<AccessResult> {
  const { teamDomain, audience, allowedEmail } = config;
  const allowedEmails = parseAllowedEmails(allowedEmail);
  if (!teamDomain || !audience || allowedEmails.size === 0) {
    return { ok: false, status: 503, reason: 'access not configured' };
  }
  if (!token) return { ok: false, status: 401, reason: 'missing access assertion' };

  const releaseAudience =
    config.releaseAudience && config.releaseAudience !== audience ? config.releaseAudience : '';
  try {
    const { payload } = await jwtVerify(token, getKey ?? accessJwks(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience: releaseAudience ? [audience, releaseAudience] : audience,
      algorithms: ['RS256'],
    });
    // An assertion made only for the release check's app reaches the health check and nothing else,
    // whoever it names: that app sits in front of a preview address, not the real site (ADR-035).
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    const releaseOnly = !auds.includes(audience);
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    if (email && allowedEmails.has(email) && !releaseOnly) return { ok: true, user: email, role: 'owner' };
    // A service-token assertion carries no email; its common_name is the token's client ID.
    const clientId = !email && typeof payload.common_name === 'string' ? payload.common_name : '';
    const role = serviceRole(config.serviceClients, clientId);
    if (role && (!releaseOnly || role === 'health')) return { ok: true, user: `service:${role}`, role };
    return { ok: false, status: 403, reason: 'identity not allowed' };
  } catch {
    return { ok: false, status: 401, reason: 'invalid access assertion' };
  }
}
