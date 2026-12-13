/**
 * Turns the owner's profile files into SQL for the fact bank and the scoring config
 * (ADR-024). Pure: parsed YAML in, SQL text and counts out.
 *
 * - `skills.yml` → one fact per listed skill. The tier says how strong the evidence is:
 *   strong production → production, hands-on → project (self-hosted infra → lab),
 *   active learning → wip. `not_my_lane` is never a fact. Operational notes ("NOTE: …")
 *   are skipped. Tags come from the same vocabulary the scorer matches postings with.
 * - `targeting.yml` → one config_versions row (the engine's config plus title dealbreakers).
 *
 * Ids are derived from the text, so a second import of unchanged files adds nothing
 * (INSERT OR IGNORE). The SQL holds personal data: the CLI writes it outside any repository.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { type ProfileConfig, profileConfigSchema } from '../../src/scoring/adapter';
import type { FactKind, FactStatus } from '../../src/scoring/types';
import { tagsFor } from '../../src/scoring/vocab';

const list = z.array(z.string());
const groups = z.record(z.string(), list);

export const skillsSchema = z.object({
  strong_production: groups,
  working_hands_on: groups,
  active_learning_wip: list.default([]),
  not_my_lane: list.default([]),
});

export const targetingSchema = z.object({
  updated_at: z.string().optional(),
  candidate: z.object({ years_of_experience: z.number().int().min(0) }),
  compensation: z.object({ minimum: z.number().int().min(0) }),
  scoring_weights: z.object({
    role_stack: z.number().int(),
    level_reachability: z.number().int(),
    vibe_culture: z.number().int(),
    logistics_comp: z.number().int(),
  }),
  scanner_filters: z.object({
    max_yoe: z.number().int().min(0),
    excluded_seniority: list.default([]),
    excluded_domains: list.default([]),
  }),
});

export interface ProfileReport {
  facts: number;
  factsWithoutTags: number;
  byKind: Record<FactKind, number>;
  tagsCovered: number;
  configVersion: string;
}

/** A SQL literal. Strings are single-quoted with quotes doubled; NUL bytes are dropped. */
function lit(v: string | number | null): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${v.replaceAll('\u0000', '').replaceAll("'", "''")}'`;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

interface FactRow {
  id: string;
  statement: string;
  sourceRef: string;
  tags: string[];
  kind: FactKind;
  status: FactStatus;
  uses: string[];
}

export function factsFrom(skills: z.infer<typeof skillsSchema>): FactRow[] {
  const out: FactRow[] = [];
  const add = (text: string, sourceRef: string, kind: FactKind, status: FactStatus, uses: string[]) => {
    const statement = text.trim();
    if (statement === '' || /^note\s*:/i.test(statement)) return;
    out.push({
      id: `skill-${sha(`${sourceRef}\n${statement}`).slice(0, 16)}`,
      statement,
      sourceRef,
      tags: tagsFor(statement),
      kind,
      status,
      uses,
    });
  };
  for (const [group, items] of Object.entries(skills.strong_production)) {
    for (const s of items)
      add(s, `skills.yml § strong_production.${group}`, 'production', 'verified', ['scoring', 'cv']);
  }
  for (const [group, items] of Object.entries(skills.working_hands_on)) {
    const kind: FactKind = group === 'self_hosted_infra' ? 'lab' : 'project';
    for (const s of items)
      add(s, `skills.yml § working_hands_on.${group}`, kind, 'verified', ['scoring', 'cv']);
  }
  for (const s of skills.active_learning_wip)
    add(s, 'skills.yml § active_learning_wip', 'wip', 'wip', ['scoring']);
  return out;
}

export function configFrom(t: z.infer<typeof targetingSchema>): ProfileConfig {
  const w = t.scoring_weights;
  return profileConfigSchema.parse({
    version: `targeting-${t.updated_at ?? 'undated'}`,
    weights: {
      stack: w.role_stack,
      level: w.level_reachability,
      culture: w.vibe_culture,
      logistics: w.logistics_comp,
    },
    maxRequiredYears: t.scanner_filters.max_yoe,
    ownerYears: t.candidate.years_of_experience,
    baseFloor: t.compensation.minimum,
    seniorTitleTerms: t.scanner_filters.excluded_seniority,
    // A degree gates only when the posting makes it a hard requirement, which extraction
    // does not detect yet, so in practice this never fires.
    dropOnRequiredDegree: true,
    dropOnClearance: false,
    // Signal kinds found by code (src/extract/signals.ts).
    cultureUp: ['runbook', 'agent'],
    cultureDown: ['quota'],
    excludedTitleTerms: t.scanner_filters.excluded_domains,
  });
}

export function generateProfileSql(
  skillsYaml: unknown,
  targetingYaml: unknown,
): { sql: string; report: ProfileReport } {
  const facts = factsFrom(skillsSchema.parse(skillsYaml));
  const config = configFrom(targetingSchema.parse(targetingYaml));
  const body = JSON.stringify(config);
  const hash = sha(body);

  const lines: string[] = [];
  lines.push(
    `INSERT OR IGNORE INTO config_versions (id, config_hash, body, note) VALUES (${lit(`cfg-${hash.slice(0, 16)}`)}, ${lit(hash)}, ${lit(body)}, ${lit('imported from targeting.yml')});`,
  );
  for (const f of facts) {
    lines.push(`INSERT OR IGNORE INTO facts (id) VALUES (${lit(f.id)});`);
    lines.push(
      `INSERT OR IGNORE INTO fact_versions (id, fact_id, version, statement, source_ref, tags_json, kind, status, allowed_uses_json) VALUES (${[
        `${f.id}-v1`,
        f.id,
      ]
        .map(lit)
        .join(
          ', ',
        )}, 1, ${[f.statement, f.sourceRef, JSON.stringify(f.tags), f.kind, f.status, JSON.stringify(f.uses)].map(lit).join(', ')});`,
    );
  }

  const byKind: Record<FactKind, number> = { production: 0, project: 0, lab: 0, wip: 0 };
  for (const f of facts) byKind[f.kind] += 1;
  return {
    sql: `${lines.join('\n')}\n`,
    report: {
      facts: facts.length,
      factsWithoutTags: facts.filter((f) => f.tags.length === 0).length,
      byKind,
      tagsCovered: new Set(facts.flatMap((f) => f.tags)).size,
      configVersion: config.version,
    },
  };
}
