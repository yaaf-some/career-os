import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import type { Env } from '../../src/env';
import { REQUIREMENTS_TASK } from '../../src/extract/requirements';
import { FakeD1 } from '../d1';
import { AUD, EMAIL, makeIssuer, TEAM } from '../helpers';
import { CUSTOMER_POSTING, INJECTED_POSTING, PLATFORM_POSTING } from './fixtures';

const OPERATOR = 'operator-id.access';

/** The app as the operator's service token sees it, over a fresh migrated database. */
async function operatorClient() {
  const { getKey, sign } = await makeIssuer();
  const app = createApp({ getKey });
  const d1 = new FakeD1();
  const env: Env = {
    ENVIRONMENT: 'test',
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ALLOWED_EMAIL: EMAIL,
    SERVICE_CLIENTS: JSON.stringify({ [OPERATOR]: 'operator', 'widget-id.access': 'widget' }),
    DB: d1.asD1(),
    ASSETS: { fetch: async () => new Response('spa') } as unknown as Fetcher,
  };
  const call = async (method: string, path: string, body?: unknown, cn = OPERATOR) => {
    const res = await app.request(
      path,
      {
        method,
        headers: {
          'cf-access-jwt-assertion': await sign({ email: undefined, common_name: cn }),
          'x-careeros-client': 'web',
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { d1, call };
}

async function insertJob(
  d1: FakeD1,
  id: string,
  text: string | null,
  createdAt = '2026-12-01T00:00:00.000Z',
) {
  await d1
    .prepare(
      `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, created_at, updated_at)
       VALUES (?, ?, ?, 'Example Cloud', 'Platform Engineer', 'manual', 'pending_triage', ?, ?, ?)`,
    )
    .bind(id, `k-${id}`, `https://career.example.com/jobs/${id}`, text, createdAt, createdAt)
    .run();
}

const rows = async (d1: FakeD1, sql: string, ...params: unknown[]) =>
  (
    await d1
      .prepare(sql)
      .bind(...params)
      .all()
  ).results;

const GOOD = [
  {
    level: 'must',
    skill: 'Kubernetes',
    years: 4,
    quote: '4+ years of experience operating Kubernetes in production',
  },
  { level: 'nice', skill: 'Terraform', years: null, quote: 'Nice to have: Terraform or OpenTofu' },
  { level: 'must', skill: 'Rust', years: null, quote: 'Expert in Rust' }, // not in the posting
  { level: 'sometimes', skill: 'x', years: null, quote: 'whatever' }, // malformed
];

describe('operator queue', () => {
  it('hands out unread postings oldest first (the Cron reads newest first), never a guarded one, with the count left', async () => {
    const { d1, call } = await operatorClient();
    await insertJob(d1, 'old', PLATFORM_POSTING, '2026-12-01T00:00:00.000Z');
    await insertJob(d1, 'new', CUSTOMER_POSTING, '2026-12-03T00:00:00.000Z');
    await insertJob(d1, 'bad', INJECTED_POSTING, '2026-12-04T00:00:00.000Z');
    await insertJob(d1, 'empty', null);
    const res = await call('GET', '/api/operator/queue?limit=10');
    expect(res.status).toBe(200);
    expect(res.json.jobs.map((j: { id: string }) => j.id)).toEqual(['old', 'new']);
    expect(res.json).toMatchObject({ task: REQUIREMENTS_TASK, remaining: 3, guardedSkipped: 1 });
    expect(res.json.jobs[0].text).toContain('operating Kubernetes');
    expect((await call('GET', '/api/operator/queue?limit=1')).json.jobs).toHaveLength(1);
  });
});

describe('operator requirements', () => {
  it('a dry run reports what would be kept and writes nothing', async () => {
    const { d1, call } = await operatorClient();
    await insertJob(d1, 'p1', PLATFORM_POSTING);
    const res = await call('POST', '/api/operator/requirements?dryRun=1', {
      jobId: 'p1',
      model: 'claude-haiku-5-5',
      requirements: GOOD,
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ dryRun: true, droppedMalformed: 1, droppedUnsupported: 1 });
    expect(res.json.kept.map((k: { skill: string }) => k.skill)).toEqual(['Kubernetes', 'Terraform']);
    expect(await rows(d1, 'SELECT * FROM extraction_runs')).toEqual([]);
    expect(await rows(d1, 'SELECT * FROM job_requirements')).toEqual([]);
    expect(await rows(d1, 'SELECT * FROM audit_log')).toEqual([]);
  });

  it('keeps only verbatim quotes, completes the run, audits it and leaves the queue', async () => {
    const { d1, call } = await operatorClient();
    await insertJob(d1, 'p1', PLATFORM_POSTING);
    const res = await call('POST', '/api/operator/requirements', {
      jobId: 'p1',
      model: 'claude-haiku-5-5',
      requirements: GOOD,
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ kept: 2, droppedMalformed: 1, droppedUnsupported: 1 });
    expect(
      await rows(
        d1,
        'SELECT status, model, requirements_kept AS kept FROM extraction_runs WHERE job_id = ?',
        'p1',
      ),
    ).toEqual([{ status: 'complete', model: 'operator:claude-haiku-5-5', kept: 2 }]);
    const reqs = await rows(
      d1,
      'SELECT skill, quote, char_offset AS o FROM job_requirements WHERE job_id = ? ORDER BY o',
      'p1',
    );
    for (const r of reqs as { quote: string; o: number }[])
      expect(PLATFORM_POSTING.slice(r.o, r.o + r.quote.length)).toBe(r.quote);
    expect((await rows(d1, 'SELECT count(*) AS n FROM job_signals WHERE job_id = ?', 'p1'))[0]).not.toEqual({
      n: 0,
    });
    expect(await rows(d1, "SELECT tier, model, ok FROM ai_audit WHERE tier = 'claude-operator'")).toEqual([
      { tier: 'claude-operator', model: 'claude-haiku-5-5', ok: 1 },
    ]);
    const audit = (await rows(
      d1,
      "SELECT actor, target, detail_json FROM audit_log WHERE action = 'extract.operator'",
    )) as {
      actor: string;
      target: string;
      detail_json: string;
    }[];
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor: 'service:operator', target: 'p1' });
    expect(audit[0]?.detail_json).not.toContain('Kubernetes');
    expect((await call('GET', '/api/operator/queue')).json.jobs).toEqual([]);
  });

  it('refuses a guarded posting, even when the operator asks for it by id', async () => {
    const { d1, call } = await operatorClient();
    await insertJob(d1, 'bad', INJECTED_POSTING);
    const body = {
      jobId: 'bad',
      model: 'claude-haiku-5-5',
      requirements: [
        { level: 'must', skill: 'Linux', years: null, quote: 'Operate Linux servers day to day' },
      ],
    };
    expect(await call('POST', '/api/operator/requirements?dryRun=1', body)).toMatchObject({
      status: 409,
      json: { code: 'GUARDED' },
    });
    expect(await call('POST', '/api/operator/requirements', body)).toMatchObject({
      status: 409,
      json: { code: 'GUARDED' },
    });
    expect(await rows(d1, 'SELECT status FROM extraction_runs WHERE job_id = ?', 'bad')).toEqual([
      { status: 'guarded' },
    ]);
    expect(await rows(d1, 'SELECT * FROM job_requirements')).toEqual([]);
  });

  it('refuses bad input: unknown job, no text, bad model label, not a list', async () => {
    const { d1, call } = await operatorClient();
    await insertJob(d1, 'p1', PLATFORM_POSTING);
    await insertJob(d1, 'empty', null);
    expect(
      (await call('POST', '/api/operator/requirements', { jobId: 'nope', model: 'm', requirements: [] }))
        .status,
    ).toBe(404);
    expect(
      (await call('POST', '/api/operator/requirements', { jobId: 'empty', model: 'm', requirements: [] }))
        .status,
    ).toBe(409);
    expect(
      (
        await call('POST', '/api/operator/requirements', {
          jobId: 'p1',
          model: 'has space',
          requirements: [],
        })
      ).status,
    ).toBe(400);
    expect(
      (await call('POST', '/api/operator/requirements', { jobId: 'p1', model: 'm', requirements: 'x' }))
        .status,
    ).toBe(400);
    expect(
      (
        await call('POST', '/api/operator/requirements', {
          jobId: 'p1',
          model: 'm',
          requirements: Array(41).fill({}),
        })
      ).status,
    ).toBe(400);
  });

  it("is the operator token's only write; the widget cannot reach the lane at all", async () => {
    const { d1, call } = await operatorClient();
    await insertJob(d1, 'p1', PLATFORM_POSTING);
    expect((await call('POST', '/api/extract/run', {})).status).toBe(403);
    expect((await call('POST', '/api/jobs/p1/triage', { action: 'shortlist' })).status).toBe(403);
    expect((await call('GET', '/api/operator/queue', undefined, 'widget-id.access')).status).toBe(403);
    expect(
      (
        await call(
          'POST',
          '/api/operator/requirements',
          { jobId: 'p1', model: 'm', requirements: [] },
          'widget-id.access',
        )
      ).status,
    ).toBe(403);
  });
});

it('requires a fresh queue fingerprint after an edited posting, even when all old quotes survive', async () => {
  const { d1, call } = await operatorClient();
  await insertJob(d1, 'edited', PLATFORM_POSTING);
  const old = (await call('GET', '/api/operator/queue')).json.jobs[0];
  const { invalidatePostingEvidence } = await import('../../src/extract/invalidate');
  const changed = PLATFORM_POSTING + ' Must manage new Go services.';
  const db = d1.asD1();
  await db.batch([
    ...invalidatePostingEvidence(db, 'edited', changed),
    db.prepare('UPDATE jobs SET jd_text=? WHERE id=?').bind(changed, 'edited'),
  ]);
  const body = { jobId: 'edited', model: 'fixture', requirements: GOOD };
  expect(
    await call('POST', '/api/operator/requirements', { ...body, inputHash: old.inputHash }),
  ).toMatchObject({ status: 409, json: { code: 'POSTING_CHANGED' } });
  expect(await call('POST', '/api/operator/requirements', body)).toMatchObject({
    status: 409,
    json: { code: 'POSTING_CHANGED' },
  });
  const fresh = (await call('GET', '/api/operator/queue')).json.jobs[0];
  expect(fresh.inputHash).not.toBe(old.inputHash);
  expect(
    (
      await call('POST', '/api/operator/requirements', {
        ...body,
        inputHash: fresh.inputHash,
        requirements: [
          ...GOOD,
          { level: 'must', skill: 'Go', years: null, quote: 'Must manage new Go services' },
        ],
      })
    ).status,
  ).toBe(200);
  expect(
    await rows(d1, 'SELECT skill FROM job_requirements WHERE job_id=? AND skill=?', 'edited', 'Go'),
  ).toHaveLength(1);
});
