/**
 * The scoring wiring: tag vocabulary, the adapter from stored rows, the strip, the
 * run that appends fit results, and the routes. Every posting, fact and number is
 * SYNTHETIC (AGENTS.md rule 1).
 */
import { describe, expect, it, vi } from 'vitest';
import { TECHNICAL_TITLE_TERMS } from '../../src/extract/order';
import { EXTRACT_ENGINE_VERSION } from '../../src/extract/signals';
import {
  type ProfileConfig,
  parseProfileConfig,
  phraseHits,
  requirementTags,
  stripFor,
  titlePrefilter,
  toPostingFacts,
} from '../../src/scoring/adapter';
import { evaluate } from '../../src/scoring/engine';
import { coverageOf, stackPart } from '../../src/scoring/parts';
import { loadProfile, runScoring } from '../../src/scoring/run';
import { ENGINE_VERSION, type Fact } from '../../src/scoring/types';
import { TAGS, tagsFor } from '../../src/scoring/vocab';
import { makeClient } from '../api-helpers';
import { FakeD1 } from '../d1';
import { HOME } from '../home';

const CONFIG: ProfileConfig = {
  version: 'test-profile-1',
  weights: { stack: 60, level: 25, logistics: 15 },
  maxRequiredYears: 3,
  ownerYears: 2,
  baseFloor: 70000,
  seniorTitleTerms: ['staff', 'principal', 'team lead', 'head of'],
  workTitleTerms: ['platform', 'devops', 'cloud', 'firmware', 'sap', 'engineer'],
  clearanceHeld: false,
  degreeHeld: false,
  excludedTitleTerms: ['firmware', 'sap'],
};

const BANK: Fact[] = [
  {
    id: 'f1',
    tags: ['kubernetes', 'containers'],
    kind: 'production',
    status: 'verified',
    allowedUses: ['scoring'],
  },
  { id: 'f2', tags: ['terraform', 'iac'], kind: 'lab', status: 'verified', allowedUses: ['scoring'] },
  { id: 'f3', tags: ['python'], kind: 'production', status: 'tbd', allowedUses: ['scoring'] },
];

const JOB = {
  title: 'Platform Engineer',
  roleFamily: 'platform',
  location: null,
  workplaceType: null,
  salaryMin: null,
  salaryCurrency: null,
};

describe('tag vocabulary', () => {
  it('maps synonyms on both sides to one tag', () => {
    expect(tagsFor('Experience with K8s')).toContain('kubernetes');
    expect(tagsFor('OpenShift (restricted SCC, Routes)')).toEqual(
      expect.arrayContaining(['kubernetes', 'openshift']),
    );
    expect(tagsFor('OpenTofu or Terraform')).toEqual(expect.arrayContaining(['iac', 'terraform']));
    expect(tagsFor('CI/CD pipelines')).toContain('ci-cd');
  });
  it('matches whole words only', () => {
    expect(tagsFor('Kubernetes nodes')).not.toContain('javascript');
    expect(tagsFor('go-to-market motion')).not.toContain('go');
    expect(tagsFor('Go')).toContain('go');
    expect(tagsFor('Go, Python or Java')).toEqual(expect.arrayContaining(['go', 'python', 'java']));
    expect(tagsFor('C# and .NET')).toContain('c-sharp');
    expect(tagsFor('Service mesh')).toContain('service-mesh');
    expect(tagsFor('Policy as code')).toContain('policy-as-code');
    expect(tagsFor('Checkov, Trivy')).toEqual(
      expect.arrayContaining(['policy-as-code', 'supply-chain-security']),
    );
  });
  it('gives no tag to a label it does not know, and sorted tags otherwise', () => {
    expect(tagsFor('Excellent written communication')).toEqual([]);
    const t = tagsFor('Docker, Kubernetes and Helm');
    expect(t).toEqual([...t].sort());
    expect(TAGS).toEqual([...TAGS].sort());
  });
});

describe('adapter', () => {
  it('weights a must 3 and a nice-to-have 1, keeping the higher weight per tag', () => {
    expect(
      requirementTags([
        { level: 'nice', skill: 'Kubernetes', years: null, quote: 'q' },
        { level: 'must', skill: 'k8s', years: null, quote: 'q' },
        { level: 'nice', skill: 'Helm', years: null, quote: 'q' },
        { level: 'must', skill: 'teamwork', years: null, quote: 'q' },
      ]),
    ).toEqual([
      { key: 'helm', weight: 1 },
      { key: 'kubernetes', weight: 3 },
      // Named by no tag: it keeps its own words, so it still weighs in the stack part.
      { key: 'other:teamwork', weight: 3 },
    ]);
  });

  it('reads a config written before engine 5: culture folds into stack, the drop switches go', () => {
    const legacy = {
      version: 'legacy-1',
      weights: { stack: 35, level: 25, culture: 25, logistics: 15 },
      maxRequiredYears: 3,
      ownerYears: 2,
      baseFloor: 70000,
      seniorTitleTerms: [],
      dropOnRequiredDegree: true,
      dropOnClearance: true,
      cultureUp: ['runbook'],
      cultureDown: ['quota'],
      excludedTitleTerms: [],
    };
    const c = parseProfileConfig(JSON.stringify(legacy));
    expect(c).toMatchObject({
      weights: { stack: 60, level: 25, logistics: 15 },
      workTitleTerms: [...TECHNICAL_TITLE_TERMS],
      clearanceHeld: false,
      degreeHeld: false,
    });
    expect(c && 'cultureUp' in c).toBe(false);
    expect(c && 'dropOnClearance' in c).toBe(false);
    expect(c && 'culture' in c.weights).toBe(false);
    expect(
      parseProfileConfig(JSON.stringify({ ...legacy, weights: { ...legacy.weights, culture: 30 } })),
    ).toBeNull();
  });

  it('checks the kind of work first in the title prefilter', () => {
    expect(titlePrefilter('Senior Account Executive', CONFIG)).toBe('kind');
    expect(titlePrefilter('Firmware Engineer', CONFIG)).toBe('dealbreakers');
    expect(titlePrefilter('Staff Platform Engineer', CONFIG)).toBe('level_title');
    expect(titlePrefilter('Platform Engineer', CONFIG)).toBeNull();
    expect(titlePrefilter('Account Executive', { ...CONFIG, workTitleTerms: [] })).toBeNull();
  });

  it('places a posting with the same rule the lists use', () => {
    const home = { ...CONFIG, location: HOME };
    const at = (location: string | null) => toPostingFacts({ ...JOB, location }, [], [], home).place;
    expect(at('Aurora, CO')).toBe('fits');
    expect(at('Remote - US')).toBe('fits');
    expect(at('Austin, TX')).toBe('elsewhere');
    expect(at('Remote - Germany')).toBe('elsewhere');
    expect(at(null)).toBeNull();
    // No home set: never a reason to drop.
    expect(toPostingFacts({ ...JOB, location: 'Austin, TX' }, [], [], CONFIG).place).toBeNull();
  });

  it('leaves what extraction cannot answer as unknown', () => {
    const p = toPostingFacts(JOB, [], [], CONFIG);
    expect(p).toMatchObject({
      remotePolicy: 'unknown',
      place: null,
      clearanceRequired: null,
      degreeRequired: null,
      years: { min: null, hard: false },
      comp: { baseMin: null, commissionOnly: false },
      travelPercent: null,
    });
  });

  it('reads years, travel and the workplace from the signals', () => {
    const p = toPostingFacts(
      JOB,
      [
        { kind: 'years_experience', phrase: '2+ years' },
        { kind: 'years_experience', phrase: '4-6 years of experience' },
        { kind: 'travel', phrase: 'up to 25% travel' },
        { kind: 'workplace', phrase: 'Remote' },
        { kind: 'workplace', phrase: 'remote' },
      ],
      [],
      CONFIG,
    );
    expect(p.years.min).toBe(4);
    expect(p.travelPercent).toBe(25);
    expect(p.remotePolicy).toBe('remote');
    const mixed = toPostingFacts(
      JOB,
      [
        { kind: 'workplace', phrase: 'remote' },
        { kind: 'workplace', phrase: 'hybrid' },
      ],
      [],
      CONFIG,
    );
    expect(mixed.remotePolicy).toBe('unknown');
  });

  it('treats a small or foreign salary as unknown, never as below the floor', () => {
    expect(toPostingFacts({ ...JOB, salaryMin: 55 }, [], [], CONFIG).comp.baseMin).toBeNull();
    expect(
      toPostingFacts({ ...JOB, salaryMin: 90000, salaryCurrency: 'EUR' }, [], [], CONFIG).comp.baseMin,
    ).toBeNull();
    expect(
      toPostingFacts({ ...JOB, salaryMin: 90000, salaryCurrency: 'usd' }, [], [], CONFIG).comp.baseMin,
    ).toBe(90000);
  });

  it('matches title dealbreakers and senior terms as whole word runs', () => {
    expect(phraseHits('SAP Basis Engineer', ['sap'])).toEqual(['sap']);
    expect(phraseHits('Sapphire Platform Engineer', ['sap'])).toEqual([]);
    const lead = evaluate(
      toPostingFacts({ ...JOB, title: 'DevOps Team Lead' }, [], [], CONFIG),
      BANK,
      CONFIG,
    );
    expect(lead).toMatchObject({ verdict: 'drop', primaryRule: 'level_title' });
    const leadership = evaluate(
      toPostingFacts({ ...JOB, title: 'Leadership Platform Engineer' }, [], [], CONFIG),
      BANK,
      CONFIG,
    );
    expect(leadership.verdict).toBe('score');
    const fw = evaluate(toPostingFacts({ ...JOB, title: 'Firmware Engineer' }, [], [], CONFIG), BANK, CONFIG);
    expect(fw).toMatchObject({ verdict: 'drop', primaryRule: 'dealbreakers' });
  });
});

describe('strip', () => {
  const reqs = [
    { level: 'must' as const, skill: 'Kubernetes', years: null, quote: 'run Kubernetes' },
    { level: 'must' as const, skill: 'Terraform', years: null, quote: 'Terraform modules' },
    { level: 'nice' as const, skill: 'Python', years: null, quote: 'some Python' },
    { level: 'nice' as const, skill: 'Clear writing', years: null, quote: 'write clearly' },
  ];

  it('says covered, stretch, missing or unknown per requirement, in posting order', () => {
    expect(stripFor(reqs, BANK).map((s) => [s.skill, s.coverage])).toEqual([
      ['Kubernetes', 'covered'],
      ['Terraform', 'stretch'],
      // A 'tbd' fact never backs a claim.
      ['Python', 'missing'],
      ['Clear writing', 'unknown'],
    ]);
  });

  it('agrees with the score: every missing strip tag is a stack gap and no covered one is', () => {
    const p = toPostingFacts(JOB, [], reqs, CONFIG);
    const { gaps } = stackPart(p, BANK, CONFIG);
    for (const item of stripFor(reqs, BANK)) {
      for (const t of item.tags) {
        expect(gaps.includes(t)).toBe(coverageOf(t, BANK).coverage === 'missing');
      }
    }
  });
});

async function seed(d1: FakeD1, opts: { config?: boolean; facts?: boolean } = {}) {
  const run = (sql: string, ...p: unknown[]) =>
    d1
      .prepare(sql)
      .bind(...p)
      .run();
  if (opts.config !== false) {
    await run(
      'INSERT INTO config_versions (id, config_hash, body) VALUES (?, ?, ?)',
      'c1',
      'hash-1',
      JSON.stringify(CONFIG),
    );
  }
  if (opts.facts !== false) {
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
  }
  const job = async (id: string, title: string, extracted = true) => {
    await run(
      `INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status, jd_text, created_at, updated_at)
       VALUES (?, ?, ?, 'Example Cloud', ?, 'manual', 'pending_triage', 'Kubernetes', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
      id,
      `k-${id}`,
      `https://career.example.com/jobs/${id}`,
      title,
    );
    if (!extracted) return;
    await run(
      `INSERT INTO extraction_runs (job_id, engine_version, status, updated_at) VALUES (?, ?, 'complete', '2026-12-01T00:00:00.000Z')`,
      id,
      EXTRACT_ENGINE_VERSION,
    );
    await run(
      `INSERT INTO job_requirements (id, job_id, engine_version, level, skill, quote, char_offset) VALUES (?, ?, ?, 'must', 'Kubernetes', 'Kubernetes', 0)`,
      `r-${id}`,
      id,
      EXTRACT_ENGINE_VERSION,
    );
  };
  await job('j1', 'Platform Engineer');
  await job('j2', 'Staff Platform Engineer');
  await job('j3', 'Cloud Engineer', false);
}

const rows = (d1: FakeD1, sql: string) =>
  d1
    .prepare(sql)
    .all()
    .then((r) => r.results as Record<string, unknown>[]);

describe('runScoring', () => {
  it('stops plainly when no config or no facts are loaded', async () => {
    const a = new FakeD1();
    await seed(a, { config: false });
    expect(await runScoring({ DB: a.asD1() })).toEqual({ scored: 0, dropped: 0, stoppedFor: 'no_config' });
    const b = new FakeD1();
    await seed(b, { facts: false });
    expect(await runScoring({ DB: b.asD1() })).toEqual({ scored: 0, dropped: 0, stoppedFor: 'no_facts' });
  });

  it('scores extracted postings only, mirrors the score, and does not rescore unchanged inputs', async () => {
    const d1 = new FakeD1();
    await seed(d1);
    expect(await runScoring({ DB: d1.asD1() })).toEqual({ scored: 2, dropped: 1, stoppedFor: null });
    const jobs = await rows(d1, 'SELECT id, fit_score AS s FROM jobs ORDER BY id');
    expect(jobs.find((j) => j.id === 'j2')?.s).toBe(0);
    expect(jobs.find((j) => j.id === 'j3')?.s).toBeNull();
    expect(jobs.find((j) => j.id === 'j1')?.s).toBeGreaterThan(0);
    const fits = await rows(
      d1,
      'SELECT job_id, verdict, primary_rule, engine_version FROM fit_results ORDER BY job_id',
    );
    expect(fits).toEqual([
      { job_id: 'j1', verdict: 'score', primary_rule: null, engine_version: ENGINE_VERSION },
      { job_id: 'j2', verdict: 'drop', primary_rule: 'level_title', engine_version: ENGINE_VERSION },
    ]);
    expect(await runScoring({ DB: d1.asD1() })).toEqual({ scored: 0, dropped: 0, stoppedFor: null });
  });

  it('re-tags fact statements with the current vocabulary, so a new tag needs no re-import', async () => {
    const d1 = new FakeD1();
    await seed(d1);
    await d1.prepare("INSERT INTO facts (id) VALUES ('f9')").run();
    await d1
      .prepare(
        `INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
         VALUES ('f9-v1', 'f9', 1, 'Checkov in CI', '[]', 'project', 'verified', '["scoring"]')`,
      )
      .run();
    const { profile } = await loadProfile(d1.asD1());
    expect(profile?.bank.find((f) => f.id === 'f9')?.tags).toEqual([
      'policy-as-code',
      'supply-chain-security',
    ]);
  });

  it('rescores when the config changes', async () => {
    const d1 = new FakeD1();
    await seed(d1);
    await runScoring({ DB: d1.asD1() });
    await d1
      .prepare(
        "INSERT INTO config_versions (id, config_hash, body, created_at) VALUES ('c2', 'hash-2', ?, '2999-01-01T00:00:00.000Z')",
      )
      .bind(JSON.stringify({ ...CONFIG, version: 'test-profile-2', baseFloor: 0 }))
      .run();
    // Both are scored again under the new config. "Staff" stays dropped: the default senior
    // words apply even when the copy's own list says nothing about it.
    expect(await runScoring({ DB: d1.asD1() })).toEqual({ scored: 2, dropped: 1, stoppedFor: null });
  });
});

describe('ordering by fit', () => {
  it('lists scored postings first, then unscored, then filtered ones, in Today and the job list', async () => {
    const c = await makeClient();
    await seed(c.db);
    await runScoring({ DB: c.db.asD1() });
    // j1 scored, j2 filtered (Staff title), j3 not extracted, so unscored.
    const list = await c.get('/api/jobs?limit=10');
    expect(list.json.jobs.map((j: { id: string }) => j.id)).toEqual(['j1', 'j3', 'j2']);
    const today = await c.get('/api/today');
    expect(today.json.openings.map((j: { id: string }) => j.id)).toEqual(['j1', 'j3', 'j2']);
  });
});

describe('the filter was wrong', () => {
  it('scores a filtered job with its gates off, ranks it as scored, and undo puts the filter back', async () => {
    const c = await makeClient();
    await seed(c.db);
    await c.post('/api/score/run');
    // j2 ("Staff Platform Engineer") was dropped by the senior-title gate.
    const res = await c.post('/api/jobs/j2/unfilter');
    expect(res).toMatchObject({
      status: 200,
      json: { unfiltered: true, rule: 'level_title', scoring: { scored: 1, dropped: 0 } },
    });
    const fit = await c.get('/api/jobs/j2/fit');
    expect(fit.json.overriddenRule).toBe('level_title');
    expect(fit.json.fit).toMatchObject({ verdict: 'score', primaryRule: null });
    expect(fit.json.fit.flags).toContain('gates_overridden');
    const list = await c.get('/api/jobs?limit=10');
    expect(
      list.json.jobs
        .map((j: { id: string }) => j.id)
        .slice(0, 2)
        .sort(),
    ).toEqual(['j1', 'j2']);

    // A later run leaves it alone: the override is part of its inputs.
    expect(await runScoring({ DB: c.db.asD1() })).toMatchObject({ scored: 0 });

    const undo = await c.call('DELETE', '/api/jobs/j2/unfilter');
    expect(undo).toMatchObject({
      status: 200,
      json: { unfiltered: false, scoring: { scored: 1, dropped: 1 } },
    });
    expect((await c.get('/api/jobs/j2/fit')).json).toMatchObject({
      overriddenRule: null,
      fit: { verdict: 'drop', primaryRule: 'level_title' },
    });
    const audit = await rows(
      c.db,
      "SELECT action, target FROM audit_log WHERE action LIKE 'fit.%' ORDER BY created_at, rowid",
    );
    expect(audit).toEqual([
      { action: 'fit.unfilter', target: 'j2' },
      { action: 'fit.refilter', target: 'j2' },
    ]);
  });

  it('refuses a job that was not filtered, an unknown job, and an undo with nothing to undo', async () => {
    const c = await makeClient();
    await seed(c.db);
    await c.post('/api/score/run');
    expect(await c.post('/api/jobs/j1/unfilter')).toMatchObject({
      status: 409,
      json: { code: 'NOT_FILTERED' },
    });
    expect(await c.post('/api/jobs/j3/unfilter')).toMatchObject({ status: 409 });
    expect((await c.post('/api/jobs/nope/unfilter')).status).toBe(404);
    expect((await c.call('DELETE', '/api/jobs/j1/unfilter')).status).toBe(404);
    expect((await c.call('POST', '/api/jobs/j2/unfilter', {}, { 'x-careeros-client': '' })).status).toBe(403);
  });
});

describe('fit routes', () => {
  it('returns the newest fit and the strip for one job, and 404 for an unknown job', async () => {
    const c = await makeClient();
    await seed(c.db);
    const run = await c.post('/api/score/run');
    expect(run).toMatchObject({ status: 200, json: { scored: 2, dropped: 1 } });
    const res = await c.get('/api/jobs/j1/fit');
    expect(res.status).toBe(200);
    expect(res.json.profileLoaded).toBe(true);
    expect(res.json.fit).toMatchObject({ verdict: 'score', primaryRule: null });
    expect(res.json.fit.score).toBeGreaterThan(0);
    expect(res.json.fit.score).toBeLessThanOrEqual(100);
    expect(res.json.strip).toEqual([
      {
        skill: 'Kubernetes',
        level: 'must',
        quote: 'Kubernetes',
        years: null,
        tags: ['kubernetes'],
        coverage: 'covered',
      },
    ]);
    expect((await c.get('/api/jobs/nope/fit')).status).toBe(404);
    const audit = await rows(c.db, "SELECT action FROM audit_log WHERE action = 'score.run'");
    expect(audit).toHaveLength(1);
  });

  it('returns exact current evidence, a stable lead and an honest gap, then suppresses vanished requirements', async () => {
    const c = await makeClient();
    await seed(c.db);
    await c.db
      .prepare(`INSERT INTO fact_versions (id, fact_id, version, statement, tags_json, kind, status, allowed_uses_json)
      VALUES ('f1-v2', 'f1', 2, 'Maintained Kubernetes workloads in a project', '["kubernetes"]', 'project', 'verified', '["scoring","cover"]')`)
      .run();
    const original = '🚢  Kubernetes work.\nPython required.';
    await c.db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind(original, 'j1').run();
    await c.db
      .prepare(`INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset)
      VALUES ('r-python', 'j1', ?, 'must', 'Python', NULL, 'Python required', 23)`)
      .bind(EXTRACT_ENGINE_VERSION)
      .run();
    await c.post('/api/score/run');
    const prepare = vi.spyOn(c.db, 'prepare');
    const batch = vi.spyOn(c.db, 'batch');
    const first = (await c.get('/api/jobs/j1/fit')).json;
    expect(prepare).toHaveBeenCalledTimes(6);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls.every(([sql]) => /^SELECT/.test(sql))).toBe(true);
    prepare.mockRestore();
    batch.mockRestore();
    expect(first.brief.findings).toMatchObject({
      jobId: 'j1',
      sourceUrl: 'https://career.example.com/jobs/j1',
      evidenceState: 'ready',
      scoreState: 'matching_inputs',
      verifiedRequirements: 2,
      staleRequirements: 0,
      strength: {
        posting: { id: 'r-j1', quote: 'Kubernetes', charOffset: original.indexOf('Kubernetes') },
        fact: {
          factId: 'f1',
          versionId: 'f1-v2',
          statement: 'Maintained Kubernetes workloads in a project',
          kind: 'project',
        },
      },
      gap: { posting: { id: 'r-python', quote: 'Python required' }, reason: 'missing' },
      angle: { requirementId: 'r-j1', factId: 'f1', versionId: 'f1-v2' },
    });
    for (const item of [first.brief.findings.strength, first.brief.findings.gap]) {
      const { charOffset, quote } = item.posting;
      expect(original.slice(charOffset, charOffset + quote.length)).toBe(quote);
    }
    const other = (await c.get('/api/jobs/j2/fit')).json;
    expect(other.brief.findings.jobId).toBe('j2');
    expect(other.brief.findings.strength.posting.id).toBe('r-j2');
    await c.db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind('Python required.', 'j1').run();
    const partial = (await c.get('/api/jobs/j1/fit')).json;
    expect(partial.strip.map((r: { skill: string }) => r.skill)).toEqual(['Python']);
    expect(partial.brief.findings).toMatchObject({
      evidenceState: 'partial',
      scoreState: 'stale',
      strength: null,
      angle: null,
      gap: { posting: { id: 'r-python', charOffset: 0 } },
    });
    await c.db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind('A different posting.', 'j1').run();
    const stale = (await c.get('/api/jobs/j1/fit')).json;
    expect(stale.strip).toEqual([]);
    expect(stale.brief.findings).toMatchObject({
      evidenceState: 'stale',
      scoreState: 'stale',
      verifiedRequirements: 0,
      staleRequirements: 2,
      strength: null,
      gap: null,
      angle: null,
    });
    const empty = (await c.get('/api/jobs/j3/fit')).json;
    expect(empty.brief.findings).toMatchObject({ evidenceState: 'empty', scoreState: 'unscored' });
  });

  it('marks the previous score stale when re-extraction adds a must, even though all current quotes survive', async () => {
    const c = await makeClient();
    await seed(c.db);
    await c.post('/api/score/run');
    const before = (await c.get('/api/jobs/j1/fit')).json;
    expect(before.brief.findings.scoreState).toBe('matching_inputs');
    // Move beyond the score's creation timestamp so this is a genuine later extraction,
    // then simulate the atomic extraction output with the old quote still present.
    const later = new Date(Date.parse(before.fit.createdAt) + 1).toISOString();
    await c.db.batch([
      c.db.prepare('UPDATE jobs SET jd_text = ? WHERE id = ?').bind('Kubernetes. Python required.', 'j1'),
      c.db
        .prepare(`INSERT INTO job_requirements (id, job_id, engine_version, level, skill, years, quote, char_offset)
         VALUES ('r-new-must', 'j1', ?, 'must', 'Python', NULL, 'Python required', 12)`)
        .bind(EXTRACT_ENGINE_VERSION),
      c.db
        .prepare('UPDATE extraction_runs SET updated_at = ? WHERE job_id = ? AND engine_version = ?')
        .bind(later, 'j1', EXTRACT_ENGINE_VERSION),
    ]);
    const stale = (await c.get('/api/jobs/j1/fit')).json;
    expect(stale.brief.findings).toMatchObject({
      scoreState: 'stale',
      evidenceState: 'ready',
      verifiedRequirements: 2,
      staleRequirements: 0,
    });
    expect(stale.strip).toContainEqual(
      expect.objectContaining({ skill: 'Python', level: 'must', coverage: 'missing' }),
    );
    expect(stale.fit.createdAt).toBe(before.fit.createdAt);
    // Advance the actual SQLite clock past the millisecond timestamp we injected.
    // Fit rows are append-only; equal timestamp ties choose by ID, not commit order.
    await new Promise((r) => setTimeout(r, Math.max(2, Date.parse(later) - Date.now() + 2)));
    // The scorer detects exactly the same stale input and replaces the score.
    expect(await runScoring({ DB: c.db.asD1() }, { jobIds: ['j1'] })).toMatchObject({ scored: 1 });
    const after = (await c.get('/api/jobs/j1/fit')).json;
    expect(after.brief.findings.scoreState).toBe('matching_inputs');
  });

  it('marks both override transitions stale before the scorer catches up', async () => {
    const c = await makeClient();
    await seed(c.db);
    await c.post('/api/score/run');
    const before = (await c.get('/api/jobs/j2/fit')).json;
    expect(before.brief.findings.scoreState).toBe('matching_inputs');
    expect(before.fit.verdict).toBe('drop');
    await c.db.prepare("INSERT INTO fit_overrides (job_id, rule) VALUES ('j2', 'level_title')").run();
    const enabled = (await c.get('/api/jobs/j2/fit')).json;
    expect(enabled.brief.findings.scoreState).toBe('stale');
    expect(enabled.overriddenRule).toBe('level_title');
    expect(enabled.fit.verdict).toBe('drop'); // historical only
    await new Promise((r) => setTimeout(r, 2));
    expect(await runScoring({ DB: c.db.asD1() }, { jobIds: ['j2'] })).toMatchObject({
      scored: 1,
      dropped: 0,
    });
    const rescored = (await c.get('/api/jobs/j2/fit')).json;
    expect(rescored.brief.findings.scoreState).toBe('matching_inputs');
    expect(rescored.fit.flags).toContain('gates_overridden');
    await c.db.prepare("DELETE FROM fit_overrides WHERE job_id = 'j2'").run();
    const disabled = (await c.get('/api/jobs/j2/fit')).json;
    expect(disabled.brief.findings.scoreState).toBe('stale');
    expect(disabled.fit.verdict).toBe('score'); // historical only
    await new Promise((r) => setTimeout(r, 2));
    expect(await runScoring({ DB: c.db.asD1() }, { jobIds: ['j2'] })).toMatchObject({
      scored: 1,
      dropped: 1,
    });
    expect((await c.get('/api/jobs/j2/fit')).json.brief.findings.scoreState).toBe('matching_inputs');
  });

  it('says no profile is loaded rather than inventing a strip', async () => {
    const c = await makeClient();
    await seed(c.db, { facts: false });
    const res = await c.get('/api/jobs/j1/fit');
    expect(res.json).toEqual({
      profileLoaded: false,
      overriddenRule: null,
      fit: null,
      strip: [],
      brief: null,
    });
  });

  it('refuses a scoring run without the client header', async () => {
    const c = await makeClient();
    expect((await c.call('POST', '/api/score/run', {}, { 'x-careeros-client': '' })).status).toBe(403);
  });
});
