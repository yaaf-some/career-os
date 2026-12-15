import { describe, expect, it } from 'vitest';
import { makeClient } from './api-helpers';

async function shortlisted(c: Awaited<ReturnType<typeof makeClient>>) {
  const { job } = (
    await c.post('/api/jobs', { url: 'https://acme.example/jobs/1', title: 'SRE', company: 'Acme' })
  ).json;
  await c.post(`/api/triage/${job.id}`, { action: 'shortlist' });
  return job.id as string;
}

describe('tracker', () => {
  it('lists shortlisted jobs as entries', async () => {
    const c = await makeClient();
    const id = await shortlisted(c);
    const { json } = await c.get('/api/tracker');
    expect(json.entries).toHaveLength(1);
    expect(json.entries[0]).toMatchObject({ jobId: id, company: 'Acme', stage: 'shortlisted', notes: '' });
    expect(json.entries[0]).not.toHaveProperty('threadCount');
  });

  it('undoing a send (back to shortlisted, follow-up cleared) leaves the application as it was', async () => {
    const c = await makeClient();
    const id = await shortlisted(c);
    const before = c.db.sqlite
      .prepare('SELECT stage, applied_at, next_followup_at, notes FROM applications')
      .get();
    await c.patch('/api/tracker', { jobId: id, stage: 'applied', nextFollowUpAt: '2026-12-16T09:00:00Z' });
    await c.patch('/api/tracker', { jobId: id, stage: 'shortlisted', nextFollowUpAt: null });
    expect(
      c.db.sqlite.prepare('SELECT stage, applied_at, next_followup_at, notes FROM applications').get(),
    ).toEqual(before);
    // So undoing the Pursue that came before it still removes the untouched application.
    await c.post(`/api/triage/${id}`, { action: 'restore' });
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM applications').get()).toEqual({ n: 0 });
  });

  it('moves stage, stamps applied_at once, and records the transition', async () => {
    const c = await makeClient();
    const id = await shortlisted(c);
    await c.patch('/api/tracker', { jobId: id, stage: 'applied' });
    const first = c.db.sqlite.prepare('SELECT applied_at FROM applications').get() as { applied_at: string };
    expect(first.applied_at).toBeTruthy();
    await c.patch('/api/tracker', { jobId: id, stage: 'interviewing' });
    const second = c.db.sqlite.prepare('SELECT applied_at, stage FROM applications').get() as {
      applied_at: string;
      stage: string;
    };
    expect(second).toEqual({ applied_at: first.applied_at, stage: 'interviewing' });
    expect(
      c.db.sqlite.prepare("SELECT to_value FROM job_events WHERE kind = 'stage' ORDER BY rowid").all(),
    ).toEqual([{ to_value: 'applied' }, { to_value: 'interviewing' }]);
  });

  it('updates follow-up and notes, and validates input', async () => {
    const c = await makeClient();
    const id = await shortlisted(c);
    const res = await c.patch('/api/tracker', {
      jobId: id,
      nextFollowUpAt: '2027-01-05T09:00:00Z',
      notes: 'ping recruiter',
    });
    expect(res.json.entries[0]).toMatchObject({
      nextFollowUpAt: '2027-01-05T09:00:00Z',
      notes: 'ping recruiter',
    });
    expect((await c.patch('/api/tracker', { jobId: id, stage: 'bogus' })).status).toBe(400);
    expect((await c.patch('/api/tracker', { jobId: id, nextFollowUpAt: 'tomorrow' })).status).toBe(400);
    expect((await c.patch('/api/tracker', { jobId: 'missing', notes: 'x' })).status).toBe(404);
  });

  it('shows due follow-ups on Today, flagging overdue ones', async () => {
    const c = await makeClient();
    const id = await shortlisted(c);
    await c.patch('/api/tracker', { jobId: id, nextFollowUpAt: '2020-01-01T00:00:00Z' });
    const { json } = await c.get('/api/today');
    expect(json.followUpsDue).toEqual([
      expect.objectContaining({ jobId: id, company: 'Acme', title: 'SRE', overdue: true }),
    ]);
    // Only what the app reads: no placeholders for mail or calendar.
    expect(Object.keys(json).sort()).toEqual([
      'credentials',
      'date',
      'followUpsDue',
      'openings',
      'openingsTotal',
    ]);
    expect(json.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('lists openings waiting for a decision, best match first', async () => {
    const c = await makeClient();
    await c.post('/api/jobs', {
      url: 'https://acme.example/jobs/1',
      title: 'Platform Engineer',
      company: 'Acme',
    });
    const { json } = await c.get('/api/today');
    expect(json.openings).toEqual([
      expect.objectContaining({ title: 'Platform Engineer', company: 'Acme', matchScore: null }),
    ]);
    expect(Object.keys(json.openings[0]).sort()).toEqual([
      'company',
      'createdAt',
      'id',
      'location',
      'matchScore',
      'title',
      'url',
    ]);
    expect(json.openingsTotal).toBe(1);
  });

  it('shows the best five openings but counts them all', async () => {
    const c = await makeClient();
    for (let i = 1; i <= 7; i++) {
      await c.post('/api/jobs', {
        url: `https://acme.example/jobs/${i}`,
        title: `Role ${i}`,
        company: 'Acme',
      });
    }
    const { json } = await c.get('/api/today');
    expect(json.openings).toHaveLength(5);
    expect(json.openingsTotal).toBe(7);
  });
});

describe('sources', () => {
  const body = {
    company: 'Acme',
    provider: 'greenhouse',
    careers_url: 'https://boards.greenhouse.io/acme',
    enabled: true,
  };

  it('creates, lists with a matched count, and toggles', async () => {
    const c = await makeClient();
    const created = await c.post('/api/sources', body);
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      company: 'Acme',
      provider: 'greenhouse',
      enabled: true,
      matched_count: 0,
    });
    const toggled = await c.patch(`/api/sources/${created.json.id}`, { enabled: false });
    expect(toggled.json.enabled).toBe(false);
    const list = await c.get('/api/sources');
    expect(list.json.sources.filter((s: { provider: string }) => s.provider === 'greenhouse')).toHaveLength(
      1,
    );
    expect(list.json.filtered_audit).toEqual([]);
  });

  it('only accepts https careers links and known providers', async () => {
    const c = await makeClient();
    expect(
      (await c.post('/api/sources', { ...body, careers_url: 'http://boards.greenhouse.io/acme' })).status,
    ).toBe(400);
    expect((await c.post('/api/sources', { ...body, careers_url: 'https://u:p@evil.example/' })).status).toBe(
      400,
    );
    expect((await c.post('/api/sources', { ...body, provider: 'workday' })).status).toBe(400);
  });

  it('404s a missing source without writing an audit row', async () => {
    const c = await makeClient();
    expect((await c.patch('/api/sources/missing', { enabled: true })).status).toBe(404);
    expect(c.db.sqlite.prepare('SELECT count(*) AS n FROM audit_log').get()).toEqual({ n: 0 });
  });

  it('Scan now queues nothing while every provider is unclear (ADR-025 policy gate)', async () => {
    const c = await makeClient();
    await c.post('/api/sources', { ...body, enabled: true });
    const scan = await c.post('/api/sources/scan');
    expect(scan.status).toBe(202);
    expect(scan.json).toEqual({ queued: 0, status: 'queued' });
    expect(
      c.db.sqlite.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'source.scan'").get(),
    ).toEqual({ n: 1 });
  });
});

describe('settings', () => {
  it('stores whitelisted settings and reads them back in the web shape', async () => {
    const c = await makeClient();
    await c.put('/api/settings/home_location_area', { value: '  Austin, TX ' });
    await c.put('/api/settings/travel_mode', { value: 'transit' });
    const { json } = await c.get('/api/settings');
    expect(json.settings).toEqual([
      expect.objectContaining({ key: 'home_location_area', value_json: '"Austin, TX"' }),
      expect.objectContaining({ key: 'travel_mode', value_json: '"transit"' }),
    ]);
  });

  it('keeps the hints already shown as one short list, without repeats, and reads it back', async () => {
    const c = await makeClient();
    const put = await c.put('/api/settings/hints_shown', { value: ['swipe', 'note', 'swipe'] });
    expect(put.status).toBe(200);
    const { json } = await c.get('/api/settings');
    expect(json.settings).toEqual([
      expect.objectContaining({ key: 'hints_shown', value_json: '["swipe","note"]' }),
    ]);
    // Saving again replaces the whole list.
    await c.put('/api/settings/hints_shown', { value: ['note'] });
    expect((await c.get('/api/settings')).json.settings[0].value_json).toBe('["note"]');
  });

  it('refuses a hints list that is not short slugs', async () => {
    const c = await makeClient();
    for (const value of [
      'swipe',
      [1],
      ['Has Spaces'],
      ['x'.repeat(33)],
      Array.from({ length: 17 }, (_, i) => `h${i}`),
    ]) {
      expect((await c.put('/api/settings/hints_shown', { value })).status).toBe(400);
    }
    expect((await c.get('/api/settings')).json.settings).toEqual([]);
  });

  it('rejects unknown keys and invalid values', async () => {
    const c = await makeClient();
    expect((await c.put('/api/settings/anything_else', { value: 'x' })).status).toBe(404);
    expect((await c.put('/api/settings/travel_mode', { value: 'teleport' })).status).toBe(400);
    expect((await c.put('/api/settings/home_location_area', { value: 42 })).status).toBe(400);
  });
});

describe('csrf and misc', () => {
  it('refuses writes without the client header, but allows reads', async () => {
    const c = await makeClient();
    const res = await c.call(
      'POST',
      '/api/jobs',
      { url: 'https://acme.example/j' },
      { 'x-careeros-client': 'other' },
    );
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('CSRF_REJECTED');
    expect((await c.get('/api/jobs')).status).toBe(200);
  });

  it('lists sync runs (empty at first) and returns JSON 404s with a code', async () => {
    const c = await makeClient();
    expect((await c.get('/api/sync-runs')).json).toEqual({ runs: [] });
    expect((await c.get('/api/nope')).json).toEqual({ error: 'not found', code: 'NOT_FOUND' });
  });
});
