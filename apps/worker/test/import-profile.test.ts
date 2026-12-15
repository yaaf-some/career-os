/** The profile importer, on SYNTHETIC profile files only (AGENTS.md rule 1). */
import { describe, expect, it } from 'vitest';
import { loadProfile, runScoring } from '../src/scoring/run';
import { generateProfileSql } from '../tools/import-profile/lib';
import { FakeD1 } from './d1';

const SKILLS = {
  strong_production: {
    orchestration: ['Kubernetes', 'Docker'],
    notes: ['NOTE: a process manager is not a skill', "Team's O'Reilly-style docs"],
  },
  working_hands_on: { cloud: ['AWS (IAM, S3)', 'Terraform'], self_hosted_infra: ['Traefik'] },
  active_learning_wip: ['EKS Auto Mode'],
  not_my_lane: ['Firmware'],
};
const TARGETING = {
  updated_at: '2030-01-01',
  candidate: { years_of_experience: 2 },
  compensation: { minimum: 70000 },
  scoring_weights: { role_stack: 35, level_reachability: 25, vibe_culture: 25, logistics_comp: 15 },
  scanner_filters: { max_yoe: 3, excluded_seniority: ['Staff', 'Head of'], excluded_domains: ['Firmware'] },
};

function load(sql: string) {
  const d1 = new FakeD1();
  for (const stmt of sql.trim().split('\n')) d1.prepare(stmt).run();
  return d1;
}

describe('import-profile', () => {
  it('maps tiers to evidence kinds, skips notes and not_my_lane, and reports counts only', () => {
    const { report, sql } = generateProfileSql(SKILLS, TARGETING);
    expect(report).toEqual({
      facts: 7,
      factsWithoutTags: 1,
      byKind: { production: 3, project: 2, lab: 1, wip: 1 },
      tagsCovered: expect.any(Number),
      configVersion: 'targeting-2030-01-01',
    });
    expect(sql).not.toContain('process manager');
    expect(sql).not.toContain("'Firmware'),"); // not a fact; it appears only inside the config body
  });

  it('loads into the schema, quotes safely, is idempotent, and scoring can read it', async () => {
    const { sql } = generateProfileSql(SKILLS, TARGETING);
    const d1 = load(sql);
    for (const stmt of sql.trim().split('\n')) await d1.prepare(stmt).run();
    const n = (await d1.prepare('SELECT count(*) AS n FROM fact_versions').first<{ n: number }>())!.n;
    expect(n).toBe(7);
    const quoted = await d1
      .prepare("SELECT statement FROM fact_versions WHERE statement LIKE 'Team%'")
      .first<{ statement: string }>();
    expect(quoted?.statement).toBe("Team's O'Reilly-style docs");
    const { profile } = await loadProfile(d1.asD1());
    expect(profile?.config).toMatchObject({
      ownerYears: 2,
      baseFloor: 70000,
      excludedTitleTerms: ['Firmware'],
      // The culture weight moved to the stack part (engine 5); no clearance or degree is held.
      weights: { stack: 60, level: 25, logistics: 15 },
      clearanceHeld: false,
      degreeHeld: false,
    });
    // The copy's own senior words join the defaults, each once (no second "Staff").
    expect(profile?.config.seniorTitleTerms).toEqual(
      expect.arrayContaining(['staff', 'head of', 'senior', 'principal']),
    );
    expect(profile?.config.seniorTitleTerms.filter((t) => t.toLowerCase() === 'staff')).toHaveLength(1);
    expect(profile?.bank.find((f) => f.tags.includes('kubernetes'))).toMatchObject({
      kind: 'production',
      status: 'verified',
    });
    expect(profile?.bank.find((f) => f.tags.includes('terraform'))).toMatchObject({ kind: 'project' });
    expect(await runScoring({ DB: d1.asD1() })).toEqual({ scored: 0, dropped: 0, stoppedFor: null });
  });

  it('refuses weights that do not sum to 100', () => {
    const bad = { ...TARGETING, scoring_weights: { ...TARGETING.scoring_weights, logistics_comp: 20 } };
    expect(() => generateProfileSql(SKILLS, bad)).toThrow();
  });
});
