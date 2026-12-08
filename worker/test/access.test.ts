import { describe, expect, it } from 'vitest';
import { verifyAccess } from '../src/access';
import { AUD, EMAIL, TEAM, makeIssuer } from './helpers';

const config = { teamDomain: TEAM, audience: AUD, allowedEmail: EMAIL };

describe('verifyAccess', () => {
  it('accepts a valid assertion for the allowed email (case-insensitive)', async () => {
    const { getKey, sign } = await makeIssuer();
    const res = await verifyAccess(await sign({ email: 'You@Example.com' }), config, getKey);
    expect(res).toEqual({ ok: true, email: 'you@example.com' });
  });

  it('fails closed with 503 when configuration is missing', async () => {
    const { getKey, sign } = await makeIssuer();
    const res = await verifyAccess(await sign(), { ...config, audience: undefined }, getKey);
    expect(res).toMatchObject({ ok: false, status: 503 });
  });

  it('401 when the assertion is missing', async () => {
    const { getKey } = await makeIssuer();
    expect(await verifyAccess(null, config, getKey)).toMatchObject({ ok: false, status: 401 });
  });

  it('403 for a different identity', async () => {
    const { getKey, sign } = await makeIssuer();
    const res = await verifyAccess(await sign({ email: 'other@example.com' }), config, getKey);
    expect(res).toMatchObject({ ok: false, status: 403 });
  });

  it.each([
    ['wrong audience', { aud: 'other-aud' }],
    ['wrong issuer', { iss: 'https://evil.cloudflareaccess.com' }],
    ['expired', { exp: Math.floor(Date.now() / 1000) - 60 }],
  ])('401 for %s', async (_name, opts) => {
    const { getKey, sign } = await makeIssuer();
    expect(await verifyAccess(await sign({}, opts), config, getKey)).toMatchObject({ ok: false, status: 401 });
  });

  it('401 for a token signed by an unknown key', async () => {
    const trusted = await makeIssuer();
    const attacker = await makeIssuer();
    expect(await verifyAccess(await attacker.sign(), config, trusted.getKey)).toMatchObject({ ok: false, status: 401 });
  });

  it('401 for garbage', async () => {
    const { getKey } = await makeIssuer();
    expect(await verifyAccess('not.a.jwt', config, getKey)).toMatchObject({ ok: false, status: 401 });
  });
});
