import { describe, expect, it } from 'vitest';
import { type Client, makeClient } from './api-helpers';

async function jobs(c: Client, n: number) {
  const ids = [];
  for (let i = 0; i < n; i++) {
    const result = await c.post('/api/jobs', {
      url: `https://example.com/catch-${i}`,
      title: 'Platform Engineer',
      company: `Fixture Harbour ${i}`,
      addAnyway: true,
    });
    expect(result.status).toBe(201);
    const id: string = result.json.job.id;
    await c.db.prepare('UPDATE jobs SET fit_score = 91 WHERE id = ?').bind(id).run();
    ids.push(id);
  }
  return ids;
}
const read = (c: Client) => c.get('/api/catch-box');
const stow = (c: Client, id: string) => c.post(`/api/catch-box/${id}`);
const resolve = (c: Client, id: string, action: 'shortlist' | 'skip') =>
  c.post(`/api/catch-box/${id}/resolve`, { action });

describe('WaterLine pending catch box (not the unbounded Inventory)', () => {
  it('stores exactly four unique IDs, rejects the fifth, and makes duplicate retries idempotent', async () => {
    const c = await makeClient();
    const ids = await jobs(c, 5);
    expect((await read(c)).json).toEqual({ ids: [] });
    // Contending device requests have no shared client state.
    const results = await Promise.all(ids.map((id) => stow(c, id)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(4);
    expect(results.filter((r) => r.status === 409)).toHaveLength(1);
    const held = (await read(c)).json.ids as string[];
    expect(held).toHaveLength(4);
    expect(new Set(held).size).toBe(4);
    const first = held[0];
    if (!first) throw new Error('fixture missing first held job');
    expect((await stow(c, first)).json.ids).toEqual(held);
    expect((await c.get('/api/tracker')).json.entries).toEqual([]);
    expect(
      c.db.sqlite.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'catch.stow'").get(),
    ).toEqual({ n: 4 });
  });

  it('resolves only a held ID, atomically with the existing keep/pass semantics and audit', async () => {
    const c = await makeClient();
    const [picked, passed, unrelated] = await jobs(c, 3);
    if (!picked || !passed || !unrelated) throw new Error('fixture missing jobs');
    await stow(c, picked);
    await stow(c, passed);
    expect((await resolve(c, unrelated, 'shortlist')).status).toBe(409);
    await c.post(`/api/triage/${unrelated}`, { action: 'shortlist' });
    expect((await resolve(c, unrelated, 'shortlist')).status).toBe(409);
    await c.post(`/api/triage/${unrelated}`, { action: 'restore' });
    const outcomes = await Promise.all([resolve(c, picked, 'shortlist'), resolve(c, picked, 'skip')]);
    expect(outcomes.map((r) => r.status).sort()).toEqual([200, 409]);
    const status = (await c.get(`/api/jobs/${picked}`)).json.job.triageStatus;
    const action = status === 'shortlisted' ? 'shortlist' : 'skip';
    expect((await resolve(c, picked, action)).status).toBe(200);
    expect((await read(c)).json.ids).toEqual([passed]);
    expect((await resolve(c, passed, 'skip')).status).toBe(200);
    expect((await read(c)).json.ids).toEqual([]);
    expect((await c.get(`/api/jobs/${passed}`)).json.job.triageStatus).toBe('skipped');
    expect((await c.get(`/api/jobs/${unrelated}`)).json.application).toBeNull();
    const events = c.db.sqlite
      .prepare("SELECT count(*) AS n FROM job_events WHERE job_id = ? AND kind = 'triage'")
      .get(picked);
    expect(events).toEqual({ n: 1 });
  });

  it('retains a held job when any transactional write fails', async () => {
    const c = await makeClient();
    const [id] = await jobs(c, 1);
    if (!id) throw new Error('fixture missing job');
    await stow(c, id);
    c.db.sqlite.exec(`CREATE TRIGGER fixture_fail BEFORE INSERT ON applications
       BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END;`);
    expect((await resolve(c, id, 'shortlist')).status).toBe(500);
    expect((await read(c)).json.ids).toEqual([id]);
    expect((await c.get(`/api/jobs/${id}`)).json).toMatchObject({
      job: { triageStatus: 'pending_triage' },
      application: null,
    });
    expect(
      c.db.sqlite
        .prepare("SELECT count(*) AS n FROM job_events WHERE job_id = ? AND kind = 'triage'")
        .get(id),
    ).toEqual({ n: 0 });
    c.db.sqlite.exec('DROP TRIGGER fixture_fail');
    expect((await resolve(c, id, 'shortlist')).status).toBe(200);
    expect((await read(c)).json.ids).toEqual([]);
  });

  it('prunes stale catches and rejects jobs that are not eligible to be caught', async () => {
    const c = await makeClient();
    const [stale, low, next] = await jobs(c, 3);
    if (!stale || !low || !next) throw new Error('fixture missing jobs');
    await stow(c, stale);
    await c.post(`/api/triage/${stale}`, { action: 'shortlist' });
    expect((await read(c)).json.ids).toEqual([]);
    await c.db.prepare('UPDATE jobs SET fit_score = 64 WHERE id = ?').bind(low).run();
    expect((await stow(c, low)).status).toBe(409);
    expect((await stow(c, 'missing')).status).toBe(404);
    expect((await stow(c, next)).json.ids).toEqual([next]);
    expect((await c.put('/api/settings/waterline_catch_box', { value: [low] })).status).toBe(404);
  });
});
