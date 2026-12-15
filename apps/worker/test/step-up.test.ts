import { describe, expect, it } from 'vitest';
import { verifyAccess } from '../src/access';
import { createApp } from '../src/app';
import type { Env } from '../src/env';
import { FakeD1 } from './d1';
import { AUD, EMAIL, makeIssuer, TEAM } from './helpers';

/** The passkey step-up app (ADR-029 part 2, issue #459): its own Access app, its own audience. */
const STEP_UP = 'step-up-aud-tag';
const RELEASE = 'release-aud-tag';
const clients = JSON.stringify({ 'operator-id.access': 'operator', 'health-id.access': 'health' });
const config = {
  teamDomain: TEAM,
  audience: AUD,
  allowedEmail: EMAIL,
  stepUpAudience: STEP_UP,
  releaseAudience: RELEASE,
  serviceClients: clients,
};
const service = (commonName: string) => ({ email: undefined, common_name: commonName });

describe('verifyAccess with the step-up app', () => {
  it('passes: the owner through the step-up app is stepped up', async () => {
    const { getKey, sign } = await makeIssuer();
    expect(await verifyAccess(await sign({}, { aud: STEP_UP }), config, getKey)).toEqual({
      ok: true,
      user: EMAIL,
      role: 'owner',
      stepUp: true,
    });
  });

  it('the owner through the main app is let in, but not stepped up', async () => {
    const { getKey, sign } = await makeIssuer();
    expect(await verifyAccess(await sign(), config, getKey)).toEqual({
      ok: true,
      user: EMAIL,
      role: 'owner',
    });
  });

  it('fails: no service token gets in on a step-up assertion, the operator included', async () => {
    const { getKey, sign } = await makeIssuer();
    for (const cn of ['operator-id.access', 'health-id.access']) {
      expect(await verifyAccess(await sign(service(cn), { aud: STEP_UP }), config, getKey)).toMatchObject({
        ok: false,
        status: 403,
      });
    }
  });

  it('fails: another identity is refused on a step-up assertion', async () => {
    const { getKey, sign } = await makeIssuer();
    expect(
      await verifyAccess(await sign({ email: 'other@example.com' }, { aud: STEP_UP }), config, getKey),
    ).toMatchObject({ ok: false, status: 403 });
  });

  it('expired: a lapsed step-up assertion is refused, not downgraded', async () => {
    const { getKey, sign } = await makeIssuer();
    const lapsed = await sign({}, { aud: STEP_UP, exp: Math.floor(Date.now() / 1000) - 60 });
    expect(await verifyAccess(lapsed, config, getKey)).toMatchObject({ ok: false, status: 401 });
  });

  it('with no step-up audience set, a step-up assertion is refused (fails closed)', async () => {
    const { getKey, sign } = await makeIssuer();
    const { stepUpAudience: _unused, ...withoutStepUp } = config;
    expect(await verifyAccess(await sign({}, { aud: STEP_UP }), withoutStepUp, getKey)).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('the release app still admits only the health token', async () => {
    const { getKey, sign } = await makeIssuer();
    expect(
      await verifyAccess(await sign(service('health-id.access'), { aud: RELEASE }), config, getKey),
    ).toMatchObject({ ok: true, role: 'health' });
    expect(await verifyAccess(await sign({}, { aud: RELEASE }), config, getKey)).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});

describe('GET /api/step-up/check', () => {
  async function setup(stepUpAudience?: string) {
    const { getKey, sign } = await makeIssuer();
    const env: Env = {
      ENVIRONMENT: 'test',
      ACCESS_TEAM_DOMAIN: TEAM,
      ACCESS_AUD: AUD,
      ALLOWED_EMAIL: EMAIL,
      SERVICE_CLIENTS: clients,
      ...(stepUpAudience ? { ACCESS_AUD_STEPUP: stepUpAudience } : {}),
      DB: new FakeD1().asD1(),
      ASSETS: { fetch: async () => new Response('spa') } as unknown as Fetcher,
    };
    const app = createApp({ getKey });
    const get = async (assertion: string) =>
      app.request('/api/step-up/check', { headers: { 'cf-access-jwt-assertion': assertion } }, env);
    return { get, sign };
  }

  it('sends the app back with "passed" after the step-up app let the owner through', async () => {
    const { get, sign } = await setup(STEP_UP);
    const res = await get(await sign({}, { aud: STEP_UP }));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/?step-up=passed');
  });

  it('says "not-asked" when the request came through the main app only', async () => {
    const { get, sign } = await setup(STEP_UP);
    const res = await get(await sign());
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/?step-up=not-asked');
  });

  it('is the owner only: the operator is refused', async () => {
    const { get, sign } = await setup(STEP_UP);
    const res = await get(await sign(service('operator-id.access')));
    expect(res.status).toBe(403);
  });
});
