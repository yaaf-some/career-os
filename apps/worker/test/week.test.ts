import { describe, expect, it } from 'vitest';
import { makeClient } from './api-helpers';

const DAY = 24 * 60 * 60 * 1000;
const since = (daysAgo = 1) => encodeURIComponent(new Date(Date.now() - daysAgo * DAY).toISOString());

async function addJob(c: Awaited<ReturnType<typeof makeClient>>, n: number) {
  const { json } = await c.post('/api/jobs', {
    url: `https://jobs.example/${n}`,
    title: `Role ${n}`,
    company: `Company ${n}`,
  });
  return json.job.id as string;
}

describe('GET /api/week', () => {
  it('lists decisions and sends since the given time, with an undo cancelling its decision', async () => {
    const c = await makeClient();
    const a = await addJob(c, 1);
    const b = await addJob(c, 2);
    const d = await addJob(c, 3);
    await c.post(`/api/triage/${a}`, { action: 'shortlist' });
    await c.post(`/api/triage/${b}`, { action: 'skip' });
    await c.post(`/api/triage/${d}`, { action: 'skip' });
    await c.post(`/api/triage/${d}`, { action: 'restore' });
    await c.patch('/api/tracker', { jobId: a, stage: 'applied' });

    const { status, json } = await c.get(`/api/week?since=${since()}`);
    expect(status).toBe(200);
    expect(json.decided.map((x: { jobId: string }) => x.jobId).sort()).toEqual([a, b].sort());
    expect(json.sent).toEqual([{ jobId: a, at: expect.any(String), title: 'Role 1', company: 'Company 1' }]);
  });

  it('drops a send that was undone', async () => {
    const c = await makeClient();
    const a = await addJob(c, 1);
    await c.post(`/api/triage/${a}`, { action: 'shortlist' });
    await c.patch('/api/tracker', { jobId: a, stage: 'applied' });
    await c.patch('/api/tracker', { jobId: a, stage: 'shortlisted' });
    expect((await c.get(`/api/week?since=${since()}`)).json.sent).toEqual([]);
  });

  it('leaves out what happened before the window', async () => {
    const c = await makeClient();
    const a = await addJob(c, 1);
    await c.post(`/api/triage/${a}`, { action: 'skip' });
    c.db.sqlite.exec(`UPDATE audit_log SET created_at = '2020-01-01T00:00:00.000Z'`);
    expect((await c.get(`/api/week?since=${since()}`)).json.decided).toEqual([]);
  });

  it('refuses a missing, future or too-old start', async () => {
    const c = await makeClient();
    expect((await c.get('/api/week')).status).toBe(400);
    expect((await c.get('/api/week?since=nonsense')).status).toBe(400);
    expect((await c.get(`/api/week?since=${since(-1)}`)).status).toBe(400);
    expect((await c.get(`/api/week?since=${since(30)}`)).status).toBe(400);
  });
});
