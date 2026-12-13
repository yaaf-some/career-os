import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';

export const TEAM = 'example-team.cloudflareaccess.com';
export const AUD = 'test-aud-tag';
export const EMAIL = 'you@example.com';

export async function makeIssuer() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const getKey = createLocalJWKSet({ keys: [jwk] });
  const sign = (
    claims: Record<string, unknown> = {},
    opts: { iss?: string; aud?: string; exp?: string | number } = {},
  ) =>
    new SignJWT({ email: EMAIL, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(opts.iss ?? `https://${TEAM}`)
      .setAudience(opts.aud ?? AUD)
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? '5m')
      .sign(privateKey);
  return { getKey, sign };
}
