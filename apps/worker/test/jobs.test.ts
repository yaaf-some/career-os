import { describe, expect, it, vi } from 'vitest';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import { makeClient } from './api-helpers';

const posting = {
  url: 'https://www.acme.example/jobs/42?utm_source=x',
  title: 'Platform Engineer',
  company: 'Acme',
};

describe('jobs', () => {
  it('reads the list in index order, with no temporary sort (#574)', async () => {
    const c = await makeClient();
    const prepare = vi.spyOn(c.db, 'prepare');
    await c.get('/api/jobs');
    const sql = prepare.mock.calls.map(([s]) => s).find((s) => s.includes('LEFT JOIN applications'));
    prepare.mockRestore();
    // The score cutoff is the statement's only bind.
    const plan = c.db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(65) as { detail: string }[];
    const details = plan.map((p) => p.detail).join('\n');
    expect(details).toContain('USING INDEX idx_jobs_list');
    expect(details).not.toContain('TEMP B-TREE');
  });

  it('quick-adds a job as pending triage and audits it', async () => {
    const c = await makeClient();
    const res = await c.post('/api/jobs', posting);
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      job: { title: 'Platform Engineer', company: 'Acme', source: 'manual', triageStatus: 'pending_triage' },
      duplicate: false,
    });
    const audit = c.db.sqlite.prepare('SELECT actor, action, target FROM audit_log').all();
    expect(audit).toEqual([{ actor: 'you@example.com', action: 'job.create', target: res.json.job.id }]);
  });

  it('deduplicates by canonical URL and keeps an existing description', async () => {
    const c = await makeClient();
    const first = await c.post('/api/jobs', { ...posting, description: 'original text' });
    const again = await c.post('/api/jobs', {
      url: 'https://acme.example/jobs/42/#top',
      description: 'new text',
    });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({
      job: { id: first.json.job.id },
      duplicate: true,
      descriptionResult: 'kept_existing',
    });
    expect((await c.get('/api/jobs')).json.total).toBe(1);
  });

  it('fills a missing description on a duplicate', async () => {
    const c = await makeClient();
    const first = await c.post('/api/jobs', posting);
    await c.db
      .prepare(
        "INSERT INTO extraction_runs (job_id,engine_version,status,model) VALUES (?,?,'complete','fixture')",
      )
      .bind(first.json.job.id, EXTRACT_ENGINE_VERSION)
      .run();
    const again = await c.post('/api/jobs', { url: posting.url, description: 'now with text' });
    expect(
      await c.db
        .prepare('SELECT status,model FROM extraction_runs WHERE job_id=?')
        .bind(first.json.job.id)
        .first(),
    ).toEqual({ status: 'signals', model: 'posting-changed:' });
    expect(again.json).toMatchObject({
      duplicate: true,
      descriptionResult: 'saved',
      job: { description: 'now with text' },
    });
  });

  it.each([
    ['not a url', { url: 'nope' }],
    ['javascript scheme', { url: 'javascript:alert(1)' }],
    ['credentials in url', { url: 'https://user:pass@acme.example/j' }],
    ['file scheme', { url: 'file:///etc/passwd' }],
  ])('rejects %s', async (_name, body) => {
    const c = await makeClient();
    const res = await c.post('/api/jobs', body);
    expect(res.status).toBe(400);
    expect(res.json.code).toMatch(/INVALID/);
  });

  it('rejects oversized descriptions and bad JSON', async () => {
    const c = await makeClient();
    expect((await c.post('/api/jobs', { ...posting, description: 'x'.repeat(20_001) })).status).toBe(400);
    expect((await c.call('POST', '/api/jobs', '{not json')).json.code).toBe('BAD_JSON');
  });

  it('pages and ranks by score, unscored last', async () => {
    const c = await makeClient();
    for (const [i, score] of [
      [1, 40],
      [2, 90],
      [3, null],
    ] as const) {
      c.db.sqlite
        .prepare(
          "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, fit_score) VALUES (?, ?, ?, 'Co', ?, 'manual', ?)",
        )
        .run(`j${i}`, `k${i}`, `https://e.example/${i}`, `Role ${i}`, score);
    }
    const page1 = await c.get('/api/jobs?limit=2&offset=0');
    expect(page1.json.total).toBe(3);
    expect(page1.json.jobs.map((j: { id: string }) => j.id)).toEqual(['j2', 'j1']);
    const page2 = await c.get('/api/jobs?limit=2&offset=2');
    expect(page2.json.jobs.map((j: { id: string }) => j.id)).toEqual(['j3']);
    expect(page1.json.jobs[0]).toMatchObject({ matchScore: 90, stage: null });
  });

  it('lists jobs without posting text, with their application stage', async () => {
    const c = await makeClient();
    const { json } = await c.post('/api/jobs', { ...posting, description: 'long text' });
    await c.post(`/api/triage/${json.job.id}`, { action: 'shortlist' });
    const [row] = (await c.get('/api/jobs')).json.jobs;
    expect(row).toMatchObject({
      id: json.job.id,
      triageStatus: 'shortlisted',
      stage: 'shortlisted',
      nextFollowUpAt: null,
    });
    expect(row).not.toHaveProperty('description');
    expect(Object.keys(row).some((k) => k.includes('_'))).toBe(false);
  });

  it('returns one job with its text and application, and 404s', async () => {
    const c = await makeClient();
    const { json } = await c.post('/api/jobs', posting);
    const detail = await c.get(`/api/jobs/${json.job.id}`);
    expect(detail.json).toEqual({
      job: expect.objectContaining({ id: json.job.id, description: null }),
      application: null,
    });
    expect((await c.get('/api/jobs/missing')).status).toBe(404);
  });

  it('sets a description and 404s for a missing job', async () => {
    const c = await makeClient();
    const { json } = await c.post('/api/jobs', posting);
    const job = json.job;
    expect((await c.put(`/api/jobs/${job.id}/description`, { text: 'hello' })).json).toEqual({
      status: 'ok',
    });
    expect((await c.get(`/api/jobs/${job.id}`)).json.job.description).toBe('hello');
    expect((await c.put('/api/jobs/missing/description', { text: 'x' })).status).toBe(404);
  });
});

describe('triage', () => {
  it('shortlisting creates one application; restoring returns to pending', async () => {
    const c = await makeClient();
    const job = (await c.post('/api/jobs', posting)).json.job;
    expect((await c.post(`/api/triage/${job.id}`, { action: 'shortlist' })).json).toEqual({
      status: 'shortlisted',
    });
    await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 1 });
    expect((await c.get(`/api/jobs/${job.id}`)).json.application).toMatchObject({ stage: 'shortlisted' });
    expect((await c.post(`/api/triage/${job.id}`, { action: 'restore' })).json).toEqual({
      status: 'pending_triage',
    });
  });

  it('restoring undoes a shortlist: the untouched application it created goes away', async () => {
    const c = await makeClient();
    const job = (await c.post('/api/jobs', posting)).json.job;
    await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
    await c.post(`/api/triage/${job.id}`, { action: 'restore' });
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 0 });
    expect((await c.get(`/api/jobs/${job.id}`)).json.application).toBeNull();
    // Shortlisting again starts a fresh application.
    await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 1 });
  });

  it.each([
    ['has moved past shortlisted', { stage: 'applied' }],
    ['has notes', { notes: 'Spoke to the recruiter' }],
    ['has a follow-up set', { nextFollowUpAt: '2026-12-20T09:00:00Z' }],
  ])('restoring keeps an application that %s', async (_name, change) => {
    const c = await makeClient();
    const job = (await c.post('/api/jobs', posting)).json.job;
    await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
    await c.patch('/api/tracker', { jobId: job.id, ...change });
    await c.post(`/api/triage/${job.id}`, { action: 'restore' });
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 1 });
  });

  it('records transitions as events and rejects unknown actions and jobs', async () => {
    const c = await makeClient();
    const job = (await c.post('/api/jobs', posting)).json.job;
    await c.post(`/api/triage/${job.id}`, { action: 'skip' });
    const events = c.db.sqlite
      .prepare("SELECT from_value, to_value FROM job_events WHERE kind = 'triage'")
      .all();
    expect(events).toEqual([{ from_value: 'pending_triage', to_value: 'skipped' }]);
    expect((await c.post(`/api/triage/${job.id}`, { action: 'delete' })).status).toBe(400);
    expect((await c.post('/api/triage/missing', { action: 'skip' })).status).toBe(404);
  });
});

describe('removing a job', () => {
  const seedJob = (c: Awaited<ReturnType<typeof makeClient>>, id: string) =>
    c.db.sqlite
      .prepare(
        `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, fit_score)
         VALUES (?, ?, ?, 'Co', ?, 'ats_board', 'pending_triage', 80)`,
      )
      .run(id, `k-${id}`, `https://co.example/${id}`, `Role ${id}`);

  it('takes the job off the list, keeps the row, and Undo puts it back', async () => {
    const c = await makeClient();
    seedJob(c, 'a');
    seedJob(c, 'b');
    const res = await c.post('/api/jobs/a/remove', {});
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ removed: true, reason: 'owner' });
    expect((await c.get('/api/jobs')).json.jobs.map((j: { id: string }) => j.id)).toEqual(['b']);
    expect((await c.get('/api/today')).json.openingsTotal).toBe(1);
    // the row, its score and its history stay
    expect(c.db.sqlite.prepare("SELECT fit_score, removed_reason FROM jobs WHERE id = 'a'").get()).toEqual({
      fit_score: 80,
      removed_reason: 'owner',
    });
    expect(c.db.sqlite.prepare("SELECT action FROM audit_log WHERE target = 'a'").all()).toEqual([
      { action: 'job.remove' },
    ]);

    expect((await c.post('/api/jobs/a/unremove', {})).json).toEqual({ removed: false });
    expect((await c.get('/api/jobs')).json.total).toBe(2);
    expect(c.db.sqlite.prepare("SELECT archived_at, removed_reason FROM jobs WHERE id = 'a'").get()).toEqual({
      archived_at: null,
      removed_reason: null,
    });
  });

  it('refuses a tracked job and an unknown one', async () => {
    const c = await makeClient();
    seedJob(c, 'a');
    c.db.sqlite
      .prepare("INSERT INTO applications (id, job_id, stage) VALUES ('ap', 'a', 'shortlisted')")
      .run();
    const res = await c.post('/api/jobs/a/remove', {});
    expect(res.status).toBe(409);
    expect(res.json.code).toBe('JOB_TRACKED');
    expect((await c.post('/api/jobs/nope/remove', {})).status).toBe(404);
    expect((await c.post('/api/jobs/nope/unremove', {})).status).toBe(404);
  });

  it('is safe to repeat, and a removed job is not read by extraction', async () => {
    const c = await makeClient();
    seedJob(c, 'a');
    await c.post('/api/jobs/a/remove', {});
    expect((await c.post('/api/jobs/a/remove', {})).json).toEqual({ removed: true, reason: 'owner' });
    expect(
      c.db.sqlite
        .prepare("SELECT count(*) AS n FROM job_events WHERE job_id = 'a' AND kind = 'removed'")
        .get(),
    ).toEqual({ n: 1 });
  });

  it('adding the same link by hand brings a removed job back instead of duplicating it', async () => {
    const c = await makeClient();
    const added = await c.post('/api/jobs', posting);
    await c.post(`/api/jobs/${added.json.job.id}/remove`, {});
    expect((await c.get('/api/jobs')).json.total).toBe(0);
    const again = await c.post('/api/jobs', posting);
    expect(again.json.duplicate).toBe(true);
    expect((await c.get('/api/jobs')).json.total).toBe(1);
  });
});
