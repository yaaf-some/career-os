import { describe, expect, it } from 'vitest';
import { CHEST_STATES } from '../src/routes/chest';
import { makeClient } from './api-helpers';

async function addJob(c: Awaited<ReturnType<typeof makeClient>>, idx: number) {
  const { json } = await c.post('/api/jobs', {
    url: `https://acme.example/jobs/chest-${idx}`,
    title: `Role ${idx}`,
    company: 'Acme',
  });
  return json.job.id as string;
}

describe('sea chest storage (/api/chest)', () => {
  it('starts empty', async () => {
    const c = await makeClient();
    const res = await c.get('/api/chest');
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ finds: [] });
  });

  it('saves and reads back all five states across clients sharing D1', async () => {
    const c = await makeClient();
    const ids: string[] = [];
    for (let i = 0; i < CHEST_STATES.length; i++) {
      ids.push(await addJob(c, i));
    }

    for (let i = 0; i < CHEST_STATES.length; i++) {
      const state = CHEST_STATES[i];
      const put = await c.put(`/api/chest/${ids[i]}`, { state });
      expect(put.status).toBe(200);
      expect(put.json.find).toMatchObject({ jobId: ids[i], state });
      expect(put.json.find.createdAt).toBeTruthy();
      expect(put.json.find.updatedAt).toBeTruthy();
    }

    // A fresh read against the same D1 (reload or second device) returns every saved find.
    const listed = await c.get('/api/chest');
    expect(listed.status).toBe(200);
    expect(listed.json.finds).toHaveLength(CHEST_STATES.length);
    const byId = new Map(listed.json.finds.map((f: { jobId: string; state: string }) => [f.jobId, f.state]));
    for (let i = 0; i < CHEST_STATES.length; i++) {
      expect(byId.get(ids[i])).toBe(CHEST_STATES[i]);
    }
  });

  it('updates one find without clobbering another and preserves createdAt', async () => {
    const c = await makeClient();
    const a = await addJob(c, 1);
    const b = await addJob(c, 2);

    const firstA = (await c.put(`/api/chest/${a}`, { state: 'sealed' })).json.find;
    await c.put(`/api/chest/${b}`, { state: 'kept' });
    const nextA = (await c.put(`/api/chest/${a}`, { state: 'chased' })).json.find;

    expect(nextA.createdAt).toBe(firstA.createdAt);
    expect(nextA.state).toBe('chased');

    const listed = (await c.get('/api/chest')).json.finds as { jobId: string; state: string }[];
    expect(listed.find((f) => f.jobId === a)?.state).toBe('chased');
    expect(listed.find((f) => f.jobId === b)?.state).toBe('kept');

    const audits = c.db.sqlite
      .prepare("SELECT target, detail_json FROM audit_log WHERE action = 'chest.state' ORDER BY rowid")
      .all() as { target: string; detail_json: string }[];
    expect(audits).toEqual([
      { target: a, detail_json: '{"state":"sealed"}' },
      { target: b, detail_json: '{"state":"kept"}' },
      { target: a, detail_json: '{"state":"chased"}' },
    ]);
  });

  it('never blocks a new find because the chest is full', async () => {
    const c = await makeClient();
    const total = 30;
    for (let i = 0; i < total; i++) {
      const id = await addJob(c, i);
      const state = CHEST_STATES[i % CHEST_STATES.length];
      const put = await c.put(`/api/chest/${id}`, { state });
      expect(put.status).toBe(200);
      expect(put.json.find.state).toBe(state);
    }
    const listed = await c.get('/api/chest');
    expect(listed.status).toBe(200);
    expect(listed.json.finds).toHaveLength(total);
  });

  it('rejects invalid states and unknown jobs', async () => {
    const c = await makeClient();
    const id = await addJob(c, 99);
    expect((await c.put(`/api/chest/${id}`, { state: 'lost_at_sea' })).status).toBe(400);
    expect((await c.put('/api/chest/missing-job', { state: 'kept' })).status).toBe(404);
    expect((await c.get('/api/chest')).json).toEqual({ finds: [] });
  });
});
