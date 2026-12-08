import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface AccessConfig {
  teamDomain: string;
  audience: string;
  allowedEmail: string;
}

export type AccessResult =
  | { ok: true; email: string }
  | { ok: false; status: 401 | 403 | 503; reason: string };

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
 * (signature, issuer, audience, expiry) and require the single allowed email.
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

  try {
    const { payload } = await jwtVerify(token, getKey ?? accessJwks(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience,
      algorithms: ['RS256'],
    });
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    if (email !== allowedEmail.toLowerCase()) {
      return { ok: false, status: 403, reason: 'identity not allowed' };
    }
    return { ok: true, email };
  } catch {
    return { ok: false, status: 401, reason: 'invalid access assertion' };
  }
}
