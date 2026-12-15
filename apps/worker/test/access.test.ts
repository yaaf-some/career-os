import { describe, expect, it } from 'vitest';
import { roleAllows, verifyAccess } from '../src/access';
import { AUD, EMAIL, makeIssuer, TEAM } from './helpers';

const config = { teamDomain: TEAM, audience: AUD, allowedEmail: EMAIL };

describe('verifyAccess', () => {
  it('accepts a valid assertion for the allowed email (case-insensitive)', async () => {
    const { getKey, sign } = await makeIssuer();
    const res = await verifyAccess(await sign({ email: 'You@Example.com' }), config, getKey);
    expect(res).toEqual({ ok: true, user: 'you@example.com', role: 'owner' });
  });

  it('accepts either of two owner addresses in a JSON array (ADR-045)', async () => {
    const { getKey, sign } = await makeIssuer();
    const cfg = { ...config, allowedEmail: JSON.stringify(['you@example.com', 'Second@Example.com']) };
    expect(await verifyAccess(await sign({ email: 'You@Example.com' }), cfg, getKey)).toEqual({
      ok: true,
      user: 'you@example.com',
      role: 'owner',
    });
    expect(await verifyAccess(await sign({ email: 'second@example.com' }), cfg, getKey)).toEqual({
      ok: true,
      user: 'second@example.com',
      role: 'owner',
    });
    expect(await verifyAccess(await sign({ email: 'third@example.com' }), cfg, getKey)).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it.each([
    ['empty array', '[]'],
    ['more than two addresses', JSON.stringify(['a@example.com', 'b@example.com', 'c@example.com'])],
    ['malformed JSON', '["you@example.com"'],
    ['non-string item', '[123]'],
    ['blank item', '["you@example.com", " "]'],
    ['string without @', 'not-an-email'],
  ])('fails closed with 503 when allowedEmail is %s', async (_name, allowedEmail) => {
    const { getKey, sign } = await makeIssuer();
    expect(await verifyAccess(await sign(), { ...config, allowedEmail }, getKey)).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  describe('service tokens', () => {
    const clients = JSON.stringify({ 'widget-id.access': 'widget', 'operator-id.access': 'operator' });
    const service = (commonName: string) => ({ email: undefined, common_name: commonName });

    it('lets a named token in with its role', async () => {
      const { getKey, sign } = await makeIssuer();
      const cfg = { ...config, serviceClients: clients };
      expect(await verifyAccess(await sign(service('widget-id.access')), cfg, getKey)).toEqual({
        ok: true,
        user: 'service:widget',
        role: 'widget',
      });
      expect(await verifyAccess(await sign(service('operator-id.access')), cfg, getKey)).toMatchObject({
        ok: true,
        role: 'operator',
      });
    });

    it.each([
      ['an unknown client id', clients, 'someone-else.access'],
      ['no map configured', undefined, 'widget-id.access'],
      ['an empty map', '{}', 'widget-id.access'],
      ['a malformed map', '{not json', 'widget-id.access'],
      [
        'a map naming a role that does not exist',
        JSON.stringify({ 'widget-id.access': 'owner' }),
        'widget-id.access',
      ],
      ['an array instead of a map', JSON.stringify(['widget-id.access']), 'widget-id.access'],
    ])('403 for %s', async (_name, map, cn) => {
      const { getKey, sign } = await makeIssuer();
      expect(
        await verifyAccess(await sign(service(cn)), { ...config, serviceClients: map }, getKey),
      ).toMatchObject({ ok: false, status: 403 });
    });

    it('a token cannot borrow a role while also carrying a wrong email', async () => {
      const { getKey, sign } = await makeIssuer();
      const res = await verifyAccess(
        await sign({ email: 'other@example.com', common_name: 'widget-id.access' }),
        { ...config, serviceClients: clients },
        getKey,
      );
      expect(res).toMatchObject({ ok: false, status: 403 });
    });
  });

  describe('the release check app (ADR-035)', () => {
    const RELEASE = 'release-aud-tag';
    const clients = JSON.stringify({ 'health-id.access': 'health', 'operator-id.access': 'operator' });
    const cfg = { ...config, releaseAudience: RELEASE, serviceClients: clients };
    const service = (commonName: string) => ({ email: undefined, common_name: commonName });

    it("lets Deploy's health token in through the release app", async () => {
      const { getKey, sign } = await makeIssuer();
      const res = await verifyAccess(await sign(service('health-id.access'), { aud: RELEASE }), cfg, getKey);
      expect(res).toEqual({ ok: true, user: 'service:health', role: 'health' });
    });

    it('turns away every other identity that only the release app signed for', async () => {
      const { getKey, sign } = await makeIssuer();
      expect(
        await verifyAccess(await sign(service('operator-id.access'), { aud: RELEASE }), cfg, getKey),
      ).toMatchObject({ ok: false, status: 403 });
      expect(await verifyAccess(await sign({}, { aud: RELEASE }), cfg, getKey)).toMatchObject({
        ok: false,
        status: 403,
      });
    });

    it('leaves the real app as it was', async () => {
      const { getKey, sign } = await makeIssuer();
      expect(await verifyAccess(await sign(), cfg, getKey)).toMatchObject({ ok: true, role: 'owner' });
      expect(await verifyAccess(await sign(service('operator-id.access')), cfg, getKey)).toMatchObject({
        ok: true,
        role: 'operator',
      });
    });

    it('accepts no release assertion when no release audience is set', async () => {
      const { getKey, sign } = await makeIssuer();
      const res = await verifyAccess(
        await sign(service('health-id.access'), { aud: RELEASE }),
        { ...config, serviceClients: clients },
        getKey,
      );
      expect(res).toMatchObject({ ok: false, status: 401 });
    });
  });

  describe('roleAllows', () => {
    it.each([
      ['owner', 'POST', '/api/jobs', true],
      ['widget', 'GET', '/api/today', true],
      ['widget', 'GET', '/api/jobs', false],
      ['widget', 'POST', '/api/today', false],
      ['widget', 'GET', '/', false],
      ['operator', 'GET', '/api/jobs', true],
      ['operator', 'POST', '/api/extract/run', false],
      ['operator', 'POST', '/api/operator/requirements', true],
      ['operator', 'PUT', '/api/operator/requirements', false],
      ['widget', 'POST', '/api/operator/requirements', false],
      ['operator', 'GET', '/assets/index.js', false],
    ] as const)('%s %s %s -> %s', (role, method, path, allowed) => {
      expect(roleAllows(role, method, path)).toBe(allowed);
    });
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
    expect(await verifyAccess(await sign({}, opts), config, getKey)).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('401 for a token signed by an unknown key', async () => {
    const trusted = await makeIssuer();
    const attacker = await makeIssuer();
    expect(await verifyAccess(await attacker.sign(), config, trusted.getKey)).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('401 for garbage', async () => {
    const { getKey } = await makeIssuer();
    expect(await verifyAccess('not.a.jwt', config, getKey)).toMatchObject({ ok: false, status: 401 });
  });
});
