/**
 * "One skill away" (ADR-029): the pure counterfactual and its route. Every posting, fact and
 * number is SYNTHETIC (AGENTS.md rule 1).
 */
import { describe, expect, it } from 'vitest';
import { makeClient } from '../api-helpers';
import type { FakeD1 } from '../d1';
import type { ProfileConfig } from '../../src/scoring/adapter';
import { evaluate } from '../../src/scoring/engine';
import { reach, REACH_FACT_ID, type ReachInput } from '../../src/scoring/reach';
import type { Fact, PostingFacts, Requirement } from '../../src/scoring/types';
import { EXTRACT_ENGINE_VERSION } from '../../src/extract/signals';

const CONFIG: ProfileConfig = {
  version: 'test-reach-1',
  weights: { stack: 35, level: 25, culture: 25, logistics: 15 },
  maxRequiredYears: 3,
  ownerYears: 2,
  baseFloor: 70000,
  seniorTitleTerms: ['staff', 'principal'],
  dropOnRequiredDegree: true,
  dropOnClearance: false,
  cultureUp: [],
  cultureDown: [],
  excludedTitleTerms: ['firmware'],
};

const BANK: Fact[] = [
  { id: 'f1', tags: ['kubernetes'], kind: 'production', status: 'verified', allowedUses: ['scoring'] },
  { id: 'f2', tags: ['terraform'], kind: 'lab', status: 'verified', allowedUses: ['scoring'] },
];

function posting(title: string, requirements: Requirement[]): PostingFacts {
  return {
    title,
    family: 'platform',
    remotePolicy: 'unknown',
    commuteOk: null,
    clearanceRequired: null,
    years: { min: null, hard: false },
    degreeRequired: null,
    comp: { baseMin: null, commissionOnly: false },
    dealbreakerHits: [],
    requirements,
    signals: [],
    travelPercent: null,
  };
}

const input = (id: string, title: string, requirements: Requirement[]): ReachInput => ({
  id,
  facts: posting(title, requirements),
  config: CONFIG,
});

// Level 25.00 (no years asked), culture 12.50 (no signals), logistics 7.50 (unknown place and pay).
// a: kubernetes covered, go and aws missing. Stack 35 * 300/700 = 15.00, total 60.00.
//    With go as project work: 35 * 540/700 = 27.00, total 72.00 (clears 65).
//    With aws as project work: 35 * 380/700 = 19.00, total 64.00 (rises, stays under).
// b: kubernetes covered, terraform a lab only. Stack 35 * 510/600 = 29.75, total 74.75.
//    With terraform as project work: 35 * 540/600 = 31.50, total 76.50.
// c: dropped by the senior-title gate, which no fact can change.
const A = input('a', 'Platform Engineer', [
  { key: 'aws', weight: 1 },
  { key: 'go', weight: 3 },
  { key: 'kubernetes', weight: 3 },
]);
const B = input('b', 'Cloud Engineer', [
  { key: 'kubernetes', weight: 3 },
  { key: 'terraform', weight: 3 },
]);
const C = input('c', 'Staff Platform Engineer', [{ key: 'go', weight: 3 }]);

describe('reach', () => {
  it('scores each uncovered skill with the real engine and ranks by postings opened', () => {
    expect(reach([A, B, C], BANK, 6500)).toEqual([
      { skill: 'go', coverage: 'missing', opens: 1, lifts: 1, hundredths: 1200, moves: [{ id: 'a', from: 6000, to: 7200, must: true }] },
      { skill: 'aws', coverage: 'missing', opens: 0, lifts: 1, hundredths: 400, moves: [{ id: 'a', from: 6000, to: 6400, must: false }] },
      { skill: 'terraform', coverage: 'stretch', opens: 0, lifts: 1, hundredths: 175, moves: [{ id: 'b', from: 7475, to: 7650, must: true }] },
    ]);
  });

  it('agrees with evaluate on the full bank', () => {
    const base = evaluate(A.facts, BANK, CONFIG);
    const withGo = evaluate(A.facts, [...BANK, { id: REACH_FACT_ID, tags: ['go'], kind: 'project', status: 'verified', allowedUses: ['scoring'] }], CONFIG);
    expect(base).toMatchObject({ verdict: 'score', score: 6000 });
    expect(withGo).toMatchObject({ verdict: 'score', score: 7200 });
  });

  it('leaves out covered skills, dropped postings and postings with no requirements', () => {
    const none = input('d', 'Platform Engineer', []);
    const skills = reach([C, none], BANK, 6500).map((e) => e.skill);
    expect(skills).toEqual([]);
    expect(reach([A], BANK, 6500).map((e) => e.skill)).not.toContain('kubernetes');
  });

  it('gives the same answer whatever the order of its inputs', () => {
    expect(reach([C, B, A], [...BANK].reverse(), 6500)).toEqual(reach([A, B, C], BANK, 6500));
  });
});

async function seed(d1: FakeD1) {
  const run = (sql: string, ...p: unknown[]) => d1.prepare(sql).bind(...p).run();
  await run('INSERT INTO config_versions (id, config_hash, body) VALUES (?, ?, ?)', 'c1', 'hash-1', JSON.stringify(CONFIG));
  for (const f of BANK) {
    await run('INSERT INTO facts (id) VALUES (?)', f.id);
    await run(
      `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
       VALUES (?, ?, 1, 'A synthetic fact', ?, ?, ?, ?)`,
      `${f.id}-v1`,
      f.id,
      JSON.stringify(f.tags),
      f.kind,
      f.status,
      JSON.stringify(f.allowedUses),
    );
  }
  const job = async (id: string, title: string, skills: string[], score: number) => {
    await run(
      `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, fit_score, created_at, updated_at)
       VALUES (?, ?, ?, 'Example Cloud', ?, 'discovery', 'pending_triage', 'text', ?, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
      id,
      `k-${id}`,
      `https://career.example.com/jobs/${id}`,
      title,
      score,
    );
    await run(
      `INSERT INTO extraction_runs (job_id, engine_version, status, updated_at) VALUES (?, ?, 'complete', '2026-12-01T00:00:00.000Z')`,
      id,
      EXTRACT_ENGINE_VERSION,
    );
    for (const [i, skill] of skills.entries()) {
      await run(
        `INSERT INTO job_requirements (id, job_id, engine_version, level, skill, quote, char_offset) VALUES (?, ?, ?, 'must', ?, ?, ?)`,
        `r-${id}-${i}`,
        id,
        EXTRACT_ENGINE_VERSION,
        skill,
        skill,
        i,
      );
    }
  };
  // Must-haves only: a 50/50 pair with Kubernetes covered sits at 17.50 + 45.00 = 62.50.
  await job('j1', 'Platform Engineer', ['Kubernetes', 'Golang'], 62.5);
  await job('j2', 'Cloud Engineer', ['Kubernetes', 'Golang'], 62.5);
  // Acted on: shortlisted, so it is not an open posting.
  await job('j3', 'DevOps Engineer', ['Kubernetes', 'Golang'], 62.5);
  await run("UPDATE jobs SET triage_status = 'shortlisted' WHERE id = 'j3'");
  // Not scored yet: left out.
  await job('j4', 'SRE', ['Golang'], 0);
  await run("UPDATE jobs SET fit_score = NULL WHERE id = 'j4'");
}

describe('GET /api/reach', () => {
  it('says plainly when no profile is loaded', async () => {
    const c = await makeClient();
    const res = await c.get('/api/reach');
    expect(res).toMatchObject({ status: 200, json: { profileLoaded: false, floor: 65, considered: 0, skills: [] } });
  });

  it('names the skill that would open the most open postings, and which ones', async () => {
    const c = await makeClient();
    await seed(c.db);
    const res = await c.get('/api/reach');
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ profileLoaded: true, floor: 65, considered: 2 });
    // Golang as project work: stack 35 * 180/200 = 31.50, total 76.50.
    expect(res.json.skills).toEqual([
      {
        skill: 'go',
        coverage: 'missing',
        opens: 2,
        lifts: 2,
        points: 28,
        jobs: [
          { id: 'j1', title: 'Platform Engineer', company: 'Example Cloud', from: 62.5, to: 76.5, must: true },
          { id: 'j2', title: 'Cloud Engineer', company: 'Example Cloud', from: 62.5, to: 76.5, must: true },
        ],
      },
    ]);
  });

  it('is read-only: no row changes', async () => {
    const c = await makeClient();
    await seed(c.db);
    const before = await c.db.prepare('SELECT count(*) AS n FROM fit_results').all();
    await c.get('/api/reach');
    const after = await c.db.prepare('SELECT count(*) AS n FROM fit_results').all();
    expect(after.results).toEqual(before.results);
  });
});
