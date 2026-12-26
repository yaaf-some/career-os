import { describe, expect, it, vi } from 'vitest';
import { type Client, makeClient } from './api-helpers';
import { CONFIG } from './home';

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
const stow = async (c: Client, id: string, request = crypto.randomUUID(), generation?: number) => {
  generation ??= (await c.get(`/api/catch-box/${id}/intent`)).json.generation ?? 0;
  return c.post(`/api/catch-box/${id}`, { request, generation });
};
const resolve = (c: Client, id: string, occurrence: string, action: 'shortlist' | 'skip') =>
  c.post(`/api/catch-box/${id}/resolve`, { action, occurrence });
const occurrence = async (c: Client, id: string): Promise<string> => {
  const row = (await read(c)).json.catches.find((r: { jobId: string }) => r.jobId === id);
  if (!row) throw new Error('missing fixture occurrence');
  return row.occurrence;
};

describe('WaterLine pending catch box (not the unbounded Inventory)', () => {
  it('stores exactly four unique IDs, rejects the fifth, and makes duplicate retries idempotent', async () => {
    const c = await makeClient();
    const ids = await jobs(c, 5);
    expect((await read(c)).json).toEqual({ ids: [], catches: [] });
    // Contending device requests have no shared client state.
    const results = await Promise.all(ids.map((id) => stow(c, id)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(4);
    expect(results.filter((r) => r.status === 409)).toHaveLength(1);
    const held = (await read(c)).json.ids as string[];
    expect(held).toHaveLength(4);
    expect(new Set(held).size).toBe(4);
    const first = held[0];
    if (!first) throw new Error('fixture missing first held job');
    const before = (await read(c)).json;
    expect((await stow(c, first)).json).toEqual(before);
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
    const token = await occurrence(c, picked);
    const passedToken = await occurrence(c, passed);
    expect((await resolve(c, unrelated, token, 'shortlist')).status).toBe(409);
    await c.post(`/api/triage/${unrelated}`, { action: 'shortlist' });
    expect((await resolve(c, unrelated, token, 'shortlist')).status).toBe(409);
    await c.post(`/api/triage/${unrelated}`, { action: 'restore' });
    const outcomes = await Promise.all([
      resolve(c, picked, token, 'shortlist'),
      resolve(c, picked, token, 'skip'),
    ]);
    expect(outcomes.map((r) => r.status).sort()).toEqual([200, 409]);
    const status = (await c.get(`/api/jobs/${picked}`)).json.job.triageStatus;
    const action = status === 'shortlisted' ? 'shortlist' : 'skip';
    expect((await resolve(c, picked, token, action)).status).toBe(200);
    expect((await read(c)).json.ids).toEqual([passed]);
    expect((await resolve(c, passed, passedToken, 'skip')).status).toBe(200);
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
    const token = await occurrence(c, id);
    c.db.sqlite.exec(`CREATE TRIGGER fixture_fail BEFORE INSERT ON applications
       BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END;`);
    expect((await resolve(c, id, token, 'shortlist')).status).toBe(500);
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
    expect((await resolve(c, id, token, 'shortlist')).status).toBe(200);
    expect((await read(c)).json.ids).toEqual([]);
  });

  it('old occurrence retries cannot decide or remove a later re-stow of the same job', async () => {
    const c = await makeClient();
    const [id] = await jobs(c, 1);
    if (!id) throw new Error('missing fixture');
    await stow(c, id);
    const old = await occurrence(c, id);
    expect((await resolve(c, id, old, 'shortlist')).status).toBe(200);
    await c.post(`/api/triage/${id}`, { action: 'restore' });
    await stow(c, id);
    const fresh = await occurrence(c, id);
    expect(fresh).not.toBe(old);
    expect((await resolve(c, id, old, 'skip')).status).toBe(409);
    const repeat = await resolve(c, id, old, 'shortlist');
    expect(repeat).toMatchObject({
      status: 200,
      json: { status: 'shortlisted', catches: [{ jobId: id, occurrence: fresh }] },
    });
    expect((await c.get(`/api/jobs/${id}`)).json).toMatchObject({
      job: { triageStatus: 'pending_triage' },
      application: null,
    });
    expect((await read(c)).json.catches).toEqual([{ jobId: id, occurrence: fresh }]);
    expect((await resolve(c, id, fresh, 'skip')).status).toBe(200);
    expect((await read(c)).json.ids).toEqual([]);
    expect((await c.get(`/api/jobs/${id}`)).json.job.triageStatus).toBe('skipped');
    expect((await resolve(c, id, old, 'shortlist')).json.status).toBe('shortlisted');
    expect((await c.get(`/api/jobs/${id}`)).json.job.triageStatus).toBe('skipped');
  });

  it('retries a held occurrence even after its location becomes excluded by the new home', async () => {
    const c = await makeClient();
    const [id] = await jobs(c, 1);
    if (!id) throw new Error('missing fixture');
    await c.db
      .prepare("UPDATE jobs SET source_type = 'discovery', location = 'Boston, MA' WHERE id = ?")
      .bind(id)
      .run();
    const first = await stow(c, id);
    expect(first.status).toBe(200);
    await c.db
      .prepare("INSERT INTO config_versions (id, config_hash, body) VALUES ('home', 'home-hash', ?)")
      .bind(JSON.stringify(CONFIG))
      .run();
    expect(await stow(c, id)).toEqual(first);
  });

  it('refuses admission if the validated config or job changes before the batch', async () => {
    const c = await makeClient();
    const [profileRace, jobRace] = await jobs(c, 2);
    if (!profileRace || !jobRace) throw new Error('missing fixture');
    const original = c.db.batch.bind(c.db);
    await c.db
      .prepare("UPDATE jobs SET source_type = 'discovery', location = 'Boston, MA' WHERE id = ?")
      .bind(profileRace)
      .run();
    let fired = false;
    const spy = vi.spyOn(c.db, 'batch').mockImplementation(async (statements) => {
      if (fired || !statements.some((s) => s.sql.includes('INSERT INTO settings')))
        return original(statements);
      fired = true;
      c.db.sqlite
        .prepare("INSERT INTO config_versions (id, config_hash, body) VALUES ('home', 'home-hash', ?)")
        .run(JSON.stringify(CONFIG));
      return original(statements);
    });
    expect(await stow(c, profileRace)).toMatchObject({
      status: 409,
      json: { code: 'CATCH_SNAPSHOT_CHANGED' },
    });
    spy.mockRestore();
    fired = false;
    const second = vi.spyOn(c.db, 'batch').mockImplementation(async (statements) => {
      if (fired || !statements.some((s) => s.sql.includes('INSERT INTO settings')))
        return original(statements);
      fired = true;
      c.db.sqlite.prepare('UPDATE jobs SET fit_score = 92 WHERE id = ?').run(jobRace);
      return original(statements);
    });
    expect(await stow(c, jobRace)).toMatchObject({ status: 409, json: { code: 'CATCH_SNAPSHOT_CHANGED' } });
    second.mockRestore();
    expect((await read(c)).json.ids).toEqual([]);
    expect(
      c.db.sqlite.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'catch.stow'").get(),
    ).toEqual({ n: 0 });
    expect((await stow(c, jobRace)).status).toBe(200);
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

it('binds lost-response retries and a duplicate-device alias to one immutable occurrence, never re-stows after resolution', async () => {
  const c = await makeClient();
  const [id] = await jobs(c, 1);
  if (!id) throw new Error('fixture missing');
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  expect((await stow(c, id, first)).json.catches).toEqual([{ jobId: id, occurrence: first }]);
  expect((await stow(c, id, second)).json.catches).toEqual([{ jobId: id, occurrence: first }]);
  expect((await stow(c, id, second)).json.catches).toEqual([{ jobId: id, occurrence: first }]);
  expect((await resolve(c, id, first, 'skip')).status).toBe(200);
  expect((await c.post(`/api/triage/${id}`, { action: 'restore' })).status).toBe(200);
  expect((await stow(c, id, first)).status).toBe(409);
  expect((await stow(c, id, second)).status).toBe(409);
  expect((await read(c)).json.ids).toEqual([]);
  const fresh = crypto.randomUUID();
  expect((await stow(c, id, fresh)).json.catches).toEqual([{ jobId: id, occurrence: fresh }]);
  expect((await stow(c, id, first)).status).toBe(409);
  expect((await read(c)).json.catches).toEqual([{ jobId: id, occurrence: fresh }]);
});

it('does not lose a durable hold when score drops, and owner remove/unremove cannot resurrect it', async () => {
  const c = await makeClient();
  const [id] = await jobs(c, 1);
  if (!id) throw new Error('fixture missing');
  const request = crypto.randomUUID();
  await stow(c, id, request);
  await c.db.prepare('UPDATE jobs SET fit_score=42 WHERE id=?').bind(id).run();
  expect((await read(c)).json.catches).toEqual([{ jobId: id, occurrence: request }]);
  expect((await stow(c, id, request)).status).toBe(200);
  expect((await resolve(c, id, request, 'shortlist')).status).toBe(200);
  await c.post(`/api/triage/${id}`, { action: 'restore' });
  await c.db.prepare('UPDATE jobs SET fit_score=91 WHERE id=?').bind(id).run();
  const newRequest = crypto.randomUUID();
  await stow(c, id, newRequest);
  expect((await c.post(`/api/jobs/${id}/remove`)).status).toBe(200);
  expect((await read(c)).json.catches).toEqual([]);
  expect((await c.post(`/api/jobs/${id}/unremove`)).status).toBe(200);
  expect((await read(c)).json.catches).toEqual([]);
  expect((await resolve(c, id, newRequest, 'skip')).status).toBe(409);
  expect((await stow(c, id, newRequest)).status).toBe(409);
});

it('does not acknowledge a different occurrence when an existing hold is replaced before alias commit', async () => {
  const c = await makeClient();
  const [id] = await jobs(c, 1);
  if (!id) throw new Error('fixture missing');
  const old = crypto.randomUUID(),
    alias = crypto.randomUUID(),
    fresh = crypto.randomUUID();
  await stow(c, id, old);
  const original = c.db.batch.bind(c.db);
  let fired = false;
  const spy = vi.spyOn(c.db, 'batch').mockImplementation(async (statements) => {
    if (
      !fired &&
      statements.some((s) => s.sql.includes('catch.stow.alias') && s.sql.includes('INSERT INTO audit_log'))
    ) {
      fired = true;
      expect((await resolve(c, id, old, 'skip')).status).toBe(200);
      await c.post(`/api/triage/${id}`, { action: 'restore' });
      expect((await stow(c, id, fresh)).status).toBe(200);
    }
    return original(statements);
  });
  expect((await stow(c, id, alias)).status).toBe(409);
  spy.mockRestore();
  expect((await read(c)).json.catches).toEqual([{ jobId: id, occurrence: fresh }]);
});

it('a full-box or offline delayed request cannot cross a decision generation, but can retry an unchanged generation', async () => {
  const c = await makeClient();
  const [a, b, d, e, target, unchanged] = await jobs(c, 6);
  if (!a || !b || !d || !e || !target || !unchanged) throw new Error('fixture missing');
  for (const id of [a, b, d, e]) expect((await stow(c, id)).status).toBe(200);
  const g = (await c.get(`/api/catch-box/${target}/intent`)).json.generation;
  const same = (await c.get(`/api/catch-box/${unchanged}/intent`)).json.generation;
  const delayed = crypto.randomUUID(),
    full = crypto.randomUUID(),
    offline = crypto.randomUUID();
  expect(await stow(c, target, delayed, g)).toMatchObject({ status: 409, json: { code: 'CATCH_BOX_FULL' } });
  expect(await stow(c, unchanged, full, same)).toMatchObject({
    status: 409,
    json: { code: 'CATCH_BOX_FULL' },
  });
  await resolve(c, a, await occurrence(c, a), 'skip');
  // A separate client caught, decided, then restored the same exact target.
  expect((await stow(c, target)).status).toBe(200);
  await resolve(c, target, await occurrence(c, target), 'skip');
  await c.post(`/api/triage/${target}`, { action: 'restore' });
  expect(await stow(c, target, delayed, g)).toMatchObject({
    status: 409,
    json: { code: 'CATCH_GENERATION_CHANGED' },
  });
  expect(await stow(c, target, offline, g)).toMatchObject({
    status: 409,
    json: { code: 'CATCH_GENERATION_CHANGED' },
  });
  expect((await stow(c, unchanged, full, same)).status).toBe(200);
  expect((await read(c)).json.ids).toEqual([b, d, e, unchanged]);
});
