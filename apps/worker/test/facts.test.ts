/**
 * The facts screen's API: the list (current, unretired, with computed tags), retiring a fact as an
 * appended version, and the scoring run seeing the change. Every fact and posting is SYNTHETIC.
 */
import { describe, expect, it } from 'vitest';
import { EXTRACT_ENGINE_VERSION } from '../src/extract/signals';
import type { ProfileConfig } from '../src/scoring/adapter';
import { runScoring } from '../src/scoring/run';
import { makeClient } from './api-helpers';
import type { FakeD1 } from './d1';

const CONFIG: ProfileConfig = {
  version: 'test-profile-1',
  weights: { stack: 35, level: 25, culture: 25, logistics: 15 },
  maxRequiredYears: 3,
  ownerYears: 2,
  baseFloor: 70000,
  seniorTitleTerms: ['staff', 'principal'],
  dropOnRequiredDegree: true,
  dropOnClearance: false,
  cultureUp: ['runbook'],
  cultureDown: ['quota'],
  excludedTitleTerms: ['firmware'],
};

async function addFact(d1: FakeD1, id: string, statement: string, kind: string, tags: string[] = []) {
  await d1.prepare('INSERT INTO facts (id) VALUES (?)').bind(id).run();
  await d1
    .prepare(
      `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
       VALUES (?, ?, 1, ?, ?, ?, 'verified', '["scoring"]')`,
    )
    .bind(`${id}-v1`, id, statement, JSON.stringify(tags), kind)
    .run();
}

/** Four facts: one production with a stored tag, one lab, one untagged project, one in progress. */
async function seedBank(d1: FakeD1) {
  await addFact(d1, 'f1', 'Ran Kubernetes clusters for Example Cloud', 'production', ['containers']);
  await addFact(d1, 'f2', 'Built a lab with Terraform modules', 'lab');
  await addFact(d1, 'f3', 'Wrote internal guides for the team', 'project');
  await addFact(d1, 'f4', 'Learning Rust for tooling', 'wip');
}

const rows = (d1: FakeD1, sql: string) =>
  d1
    .prepare(sql)
    .all()
    .then((r) => r.results as Record<string, unknown>[]);

describe('GET /api/facts', () => {
  it('lists current, unretired facts with the tags the scorer computes, and the counts', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    const { status, json } = await c.get('/api/facts');
    expect(status).toBe(200);
    const f1 = json.facts.find((f: { id: string }) => f.id === 'f1');
    expect(f1).toEqual({
      id: 'f1',
      statement: 'Ran Kubernetes clusters for Example Cloud',
      kind: 'production',
      status: 'verified',
      sourceRef: null,
      allowedUses: ['scoring'],
      // Stored "containers", plus the vocabulary's "cloud" and "kubernetes", sorted.
      tags: ['cloud', 'containers', 'kubernetes'],
    });
    expect(json.total).toBe(4);
    expect(json.counts).toEqual({ production: 1, project: 1, lab: 1, wip: 1 });
    expect(json.untagged).toBe(1);
    expect(json.facts.find((f: { id: string }) => f.id === 'f3').tags).toEqual([]);
  });

  it('hides a retired fact', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    await c.post('/api/facts/f2/retire', { reason: 'Not a real lab' });
    const { json } = await c.get('/api/facts');
    expect(json.facts.map((f: { id: string }) => f.id)).not.toContain('f2');
    expect(json.total).toBe(3);
    expect(json.counts.lab).toBe(0);
  });
});

describe('POST /api/facts/:id/retire', () => {
  it('appends a new version and leaves the old row untouched', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    const res = await c.post('/api/facts/f1/retire', { reason: 'Wrong employer' });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ id: 'f1', version: 2, retired: true });
    const versions = await rows(
      c.db,
      "SELECT version, retired, retired_reason, statement, kind FROM fact_versions WHERE fact_id = 'f1' ORDER BY version",
    );
    expect(versions).toEqual([
      {
        version: 1,
        retired: 0,
        retired_reason: null,
        statement: 'Ran Kubernetes clusters for Example Cloud',
        kind: 'production',
      },
      {
        version: 2,
        retired: 1,
        retired_reason: 'Wrong employer',
        statement: 'Ran Kubernetes clusters for Example Cloud',
        kind: 'production',
      },
    ]);
  });

  it('writes one audit row with ids only, no statement or reason text', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    await c.post('/api/facts/f1/retire', { reason: 'Wrong employer' });
    const audit = await rows(
      c.db,
      "SELECT action, target, detail_json FROM audit_log WHERE action = 'fact.retire'",
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.target).toBe('f1');
    expect(String(audit[0]?.detail_json)).not.toContain('Ran Kubernetes');
    expect(String(audit[0]?.detail_json)).not.toContain('Wrong employer');
  });

  it('is a 404 for an unknown fact', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    const res = await c.post('/api/facts/nope/retire', { reason: 'Gone' });
    expect(res.status).toBe(404);
    expect(res.json.code).toBe('NOT_FOUND');
  });

  it('is a 409 for a fact that is already retired, and appends nothing more', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    expect((await c.post('/api/facts/f1/retire', { reason: 'First' })).status).toBe(200);
    const again = await c.post('/api/facts/f1/retire', { reason: 'Second' });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe('ALREADY_RETIRED');
    const n = await rows(c.db, "SELECT count(*) AS n FROM fact_versions WHERE fact_id = 'f1'");
    expect(n[0]?.n).toBe(2);
  });

  it('refuses a missing, blank or over-long reason with a 400', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    expect((await c.post('/api/facts/f1/retire', {})).status).toBe(400);
    expect((await c.post('/api/facts/f1/retire', { reason: '   ' })).status).toBe(400);
    expect((await c.post('/api/facts/f1/retire', { reason: 'x'.repeat(201) })).status).toBe(400);
    const n = await rows(c.db, "SELECT count(*) AS n FROM fact_versions WHERE fact_id = 'f1'");
    expect(n[0]?.n).toBe(1);
  });

  it('refuses a write without the client header', async () => {
    const c = await makeClient();
    await seedBank(c.db);
    const res = await c.call(
      'POST',
      '/api/facts/f1/retire',
      { reason: 'Wrong employer' },
      { 'x-careeros-client': '' },
    );
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('CSRF_REJECTED');
    const n = await rows(c.db, "SELECT count(*) AS n FROM fact_versions WHERE fact_id = 'f1'");
    expect(n[0]?.n).toBe(1);
  });
});

describe('scoring sees a retired fact', () => {
  it('rescores the postings that depended on the bank once a fact is retired', async () => {
    const c = await makeClient();
    const run = (sql: string, ...p: unknown[]) =>
      c.db
        .prepare(sql)
        .bind(...p)
        .run();
    await run(
      'INSERT INTO config_versions (id, config_hash, body) VALUES (?, ?, ?)',
      'c1',
      'hash-1',
      JSON.stringify(CONFIG),
    );
    await addFact(c.db, 'f1', 'Ran Kubernetes clusters for Example Cloud', 'production', ['kubernetes']);
    await addFact(c.db, 'f2', 'Built a lab with Terraform modules', 'lab', ['terraform']);
    await run(
      `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, created_at, updated_at)
       VALUES ('j1', 'k-j1', 'https://career.example.com/jobs/j1', 'Example Cloud', 'Platform Engineer', 'manual', 'pending_triage', 'text',
               '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    );
    await run(
      `INSERT INTO extraction_runs (job_id, engine_version, status, updated_at) VALUES ('j1', ?, 'complete', '2026-12-01T00:00:00.000Z')`,
      EXTRACT_ENGINE_VERSION,
    );
    await run(
      `INSERT INTO job_requirements (id, job_id, engine_version, level, skill, quote, char_offset) VALUES ('r1', 'j1', ?, 'must', 'Kubernetes', 'Kubernetes', 0)`,
      EXTRACT_ENGINE_VERSION,
    );

    expect(await runScoring({ DB: c.db.asD1() })).toEqual({ scored: 1, dropped: 0, stoppedFor: null });
    expect(await runScoring({ DB: c.db.asD1() })).toEqual({ scored: 0, dropped: 0, stoppedFor: null });
    // One bank hash so far; the retire adds a second, and the rescored result carries it.
    const hashes = () => rows(c.db, 'SELECT DISTINCT facts_hash FROM fit_results');
    expect(await hashes()).toHaveLength(1);

    expect((await c.post('/api/facts/f2/retire', { reason: 'Not a real lab' })).status).toBe(200);
    expect(await runScoring({ DB: c.db.asD1() })).toEqual({ scored: 1, dropped: 0, stoppedFor: null });
    expect(await hashes()).toHaveLength(2);
  });
});
