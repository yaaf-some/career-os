import { describe, expect, it } from 'vitest';
import { makeClient } from './api-helpers';

const today = () => new Date().toISOString().slice(0, 10);

describe('GET /api/sources/policy', () => {
  it('lists each provider with only its switch and terms, shipped off and unclear', async () => {
    const c = await makeClient();
    const { status, json } = await c.get('/api/sources/policy');
    expect(status).toBe(200);
    const providers = [
      'adzuna',
      'ashby',
      'greenhouse',
      'hn_hiring',
      'lever',
      'recruitee',
      'remoteok',
      'remotive',
      'smartrecruiters',
      'usajobs',
      'weworkremotely',
      'workable',
    ];
    expect(json.policies).toEqual(
      providers.map((provider) => ({ provider, enabled: false, terms_status: 'unclear' })),
    );
  });

  it('reads the owner-set switch and terms as they are in the database', async () => {
    const c = await makeClient();
    c.db.sqlite.exec(
      "UPDATE source_policy SET enabled = 1, terms_status = 'read' WHERE provider = 'lever' AND board = ''",
    );
    const { json } = await c.get('/api/sources/policy');
    expect(json.policies.find((p: { provider: string }) => p.provider === 'lever')).toEqual({
      provider: 'lever',
      enabled: true,
      terms_status: 'read',
    });
  });

  it('has no write: a PATCH on it is a 404 and the policy does not change', async () => {
    const c = await makeClient();
    const before = c.db.sqlite
      .prepare('SELECT enabled, terms_status FROM source_policy ORDER BY provider')
      .all();
    expect((await c.patch('/api/sources/policy', { enabled: true })).status).toBe(404);
    expect((await c.call('PUT', '/api/sources/policy', { enabled: true })).status).toBe(404);
    expect(
      c.db.sqlite.prepare('SELECT enabled, terms_status FROM source_policy ORDER BY provider').all(),
    ).toEqual(before);
  });

  it('a Scan now with every provider off queues nothing', async () => {
    const c = await makeClient();
    await c.post('/api/sources', {
      company: 'Example Cloud',
      provider: 'greenhouse',
      careers_url: 'https://boards.greenhouse.io/example-co',
      enabled: true,
    });
    const scan = await c.post('/api/sources/scan');
    expect(scan.status).toBe(202);
    expect(scan.json).toEqual({ queued: 0, status: 'queued' });
  });
});

describe('GET /api/usage', () => {
  it('marks the free-plan limits the Worker does not count as null, and AI neurons as 0', async () => {
    const c = await makeClient();
    const { status, json } = await c.get('/api/usage');
    expect(status).toBe(200);
    expect(json.day).toBe(today());
    expect(json.freePlan).toEqual([
      {
        key: 'worker_requests',
        label: 'Worker requests',
        limit: 100000,
        value: null,
        source: null,
        percent: null,
      },
      {
        key: 'd1_rows_read',
        label: 'Database rows read',
        limit: 5000000,
        value: null,
        source: null,
        percent: null,
      },
      {
        key: 'd1_rows_written',
        label: 'Database rows written',
        limit: 100000,
        value: null,
        source: null,
        percent: null,
      },
      {
        key: 'workers_ai_neurons',
        label: 'AI neurons',
        limit: 10000,
        value: 0,
        source: 'worker',
        percent: 0,
      },
    ]);
    expect(json.pausedFor).toEqual([]);
  });

  it("counts today's AI neurons from what the model step recorded, not earlier days", async () => {
    const c = await makeClient();
    c.db.sqlite.exec(
      `INSERT INTO usage_daily (day, metric, value) VALUES ('${today()}', 'ai_neurons', 4321)`,
    );
    c.db.sqlite.exec(
      "INSERT INTO usage_daily (day, metric, value) VALUES ('2020-01-01', 'ai_neurons', 9999)",
    );
    const { json } = await c.get('/api/usage');
    const neurons = json.freePlan.find((m: { key: string }) => m.key === 'workers_ai_neurons');
    expect(neurons).toEqual({
      key: 'workers_ai_neurons',
      label: 'AI neurons',
      limit: 10000,
      value: 4321,
      source: 'worker',
      percent: 43,
    });
  });

  it("uses the account's totals when the meter has read them, and names what pauses the background work", async () => {
    const c = await makeClient();
    const day = today();
    c.db.sqlite.exec(
      `INSERT INTO usage_daily (day, metric, value) VALUES
         ('${day}', 'ai_neurons', 600), ('${day}', 'account.workers_ai_neurons', 18755),
         ('${day}', 'account.worker_requests', 638), ('${day}', 'account.d1_rows_read', 98667),
         ('${day}', 'account.d1_rows_written', 85000)`,
    );
    const { json } = await c.get('/api/usage');
    expect(json.freePlan).toEqual([
      {
        key: 'worker_requests',
        label: 'Worker requests',
        limit: 100000,
        value: 638,
        source: 'account',
        percent: 0,
      },
      {
        key: 'd1_rows_read',
        label: 'Database rows read',
        limit: 5000000,
        value: 98667,
        source: 'account',
        percent: 1,
      },
      {
        key: 'd1_rows_written',
        label: 'Database rows written',
        limit: 100000,
        value: 85000,
        source: 'account',
        percent: 85,
      },
      {
        key: 'workers_ai_neurons',
        label: 'AI neurons',
        limit: 10000,
        value: 18755,
        source: 'account',
        percent: 187,
      },
    ]);
    // Neurons past the allowance stop the model step, not the rest; rows written past 80% pause the scans.
    expect(json.pausedFor).toEqual(['d1_rows_written']);
    expect(json.pauseAt).toBe(0.8);
  });

  it('counts only today: board requests, scan rows, and model calls and tokens from the audit', async () => {
    const c = await makeClient();
    const day = today();
    c.db.sqlite.exec(
      `INSERT INTO usage_daily (day, metric, value) VALUES ('${day}', 'fetch.greenhouse', 4), ('${day}', 'rows_written', 9)`,
    );
    c.db.sqlite.exec(
      "INSERT INTO usage_daily (day, metric, value) VALUES ('2020-01-01', 'fetch.greenhouse', 99)",
    );
    const insert = c.db.sqlite.prepare(
      `INSERT INTO ai_audit (id, task, tier, model, input_tokens, output_tokens, ok, created_at)
       VALUES (?, 'requirements', 'workers-ai', 'm', ?, ?, 1, ?)`,
    );
    insert.run('a1', 100, 20, `${day}T08:00:00.000Z`);
    insert.run('a2', 30, 10, `${day}T09:00:00.000Z`);
    insert.run('a3', 500, 500, '2020-01-01T00:00:00.000Z');

    const { json } = await c.get('/api/usage');
    expect(json.boards).toEqual([
      { provider: 'adzuna', requests: 0, dailyCap: 25 },
      { provider: 'ashby', requests: 0, dailyCap: 200 },
      { provider: 'greenhouse', requests: 4, dailyCap: 200 },
      { provider: 'hn_hiring', requests: 0, dailyCap: 20 },
      { provider: 'lever', requests: 0, dailyCap: 200 },
      { provider: 'recruitee', requests: 0, dailyCap: 200 },
      { provider: 'remoteok', requests: 0, dailyCap: 24 },
      { provider: 'remotive', requests: 0, dailyCap: 4 },
      { provider: 'smartrecruiters', requests: 0, dailyCap: 200 },
      { provider: 'usajobs', requests: 0, dailyCap: 50 },
      { provider: 'weworkremotely', requests: 0, dailyCap: 24 },
      { provider: 'workable', requests: 0, dailyCap: 200 },
    ]);
    expect(json.scans).toEqual({ rowsWritten: 9 });
    expect(json.ai).toEqual({ calls: 2, tokens: 160, refused: 0 });
  });

  it('answers zeros on an empty day, never a made-up number', async () => {
    const c = await makeClient();
    const { json } = await c.get('/api/usage');
    expect(json.scans).toEqual({ rowsWritten: 0 });
    expect(json.ai).toEqual({ calls: 0, tokens: 0, refused: 0 });
    expect(json.boards.every((b: { requests: number }) => b.requests === 0)).toBe(true);
  });
});
