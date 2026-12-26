/**
 * The scoring run (ADR-015, ADR-024): the one entry point, `runScoring`.
 *
 * It reads the newest config, the current fact bank and the extracted rows, runs the
 * pure engine, and appends a `fit_results` row per posting, then mirrors the score in
 * `jobs.fit_score` (0 to 100; a dropped posting gets 0, so it sorts after every scored
 * one). A posting is scored again only when something it depends on changed: the
 * config, the fact bank, the engine, or its extraction.
 */
import type { Env } from '../env';
import { POSTING_CHANGED } from '../extract/invalidate';
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { newId } from '../lib/http';
import {
  type ProfileConfig,
  parseProfileConfig,
  type RequirementInput,
  type SignalInput,
  toPostingFacts,
} from './adapter';
import { evaluate } from './engine';
import { ENGINE_VERSION, type Fact, type FactKind, type FactStatus } from './types';
import { tagsFor } from './vocab';

/**
 * The rank bucket for a list ordered by fit (SQL over `jobs j`): scored first, then not
 * scored yet, then filtered out. A drop is stored as 0, and no scored posting can reach 0
 * (the logistics part alone always earns some points), so 0 means filtered.
 */
export const SCORE_ORDER = 'CASE WHEN j.fit_score IS NULL THEN 1 WHEN j.fit_score = 0 THEN 2 ELSE 0 END';

/** Postings per invocation: keeps the work inside the free plan's CPU and query budget. */
export const MAX_SCORED_PER_RUN = 50;

export interface ScoringSummary {
  scored: number;
  dropped: number;
  /** Set when nothing could run: no config or no facts loaded yet. */
  stoppedFor: 'no_config' | 'no_facts' | null;
}

export interface LoadedProfile {
  config: ProfileConfig;
  configHash: string;
  bank: Fact[];
  factsHash: string;
}

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Same version fingerprint for a scoring run and the report's snapshot. */
export function hashFactVersions(rows: readonly { id: string; version: number }[]): Promise<string> {
  return sha256(JSON.stringify(rows.map((r) => [r.id, r.version])));
}

function parseList(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The skill tags a fact carries: the stored tags plus whatever the current vocabulary finds in
 * its statement, deduped and sorted. The scorer and the facts screen both read tags through here.
 */
export function factTags(tagsJson: string, statement: string): string[] {
  return [...new Set([...parseList(tagsJson), ...tagsFor(statement)])].sort();
}

/** The newest config and the current, unretired facts. Null parts mean "not loaded yet". */
export async function loadProfile(
  db: D1Database,
): Promise<{ profile: LoadedProfile | null; stoppedFor: ScoringSummary['stoppedFor'] }> {
  const [cfgRes, factRes] = await db.batch([
    db.prepare(
      'SELECT config_hash AS hash, body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1',
    ),
    db.prepare(
      `SELECT fact_id AS id, version, statement, tags_json AS tags, kind, status, allowed_uses_json AS uses
       FROM facts_current WHERE retired = 0 ORDER BY fact_id`,
    ),
  ]);
  const cfg = cfgRes?.results[0] as { hash: string; body: string } | undefined;
  if (!cfg) return { profile: null, stoppedFor: 'no_config' };
  const config = parseProfileConfig(cfg.body);
  if (!config) return { profile: null, stoppedFor: 'no_config' };
  const rows = (factRes?.results ?? []) as {
    id: string;
    version: number;
    statement: string;
    tags: string;
    kind: FactKind;
    status: FactStatus;
    uses: string;
  }[];
  if (rows.length === 0) return { profile: null, stoppedFor: 'no_facts' };
  // Stored tags plus whatever the current vocabulary finds in the statement, so a new tag
  // reaches the facts without a re-import. A vocabulary change bumps ENGINE_VERSION, which
  // already rescores everything.
  // Built on first use: tagging runs some 40 regexes a fact, and most scheduled ticks find nothing
  // to score, so they must not pay for it out of the 10 ms CPU budget.
  let tagged: Fact[] | undefined;
  const factsHash = await hashFactVersions(rows);
  return {
    profile: {
      config,
      configHash: cfg.hash,
      get bank(): Fact[] {
        tagged ??= rows.map((r) => ({
          id: r.id,
          tags: factTags(r.tags, r.statement),
          kind: r.kind,
          status: r.status,
          allowedUses: parseList(r.uses),
        }));
        return tagged;
      },
      factsHash,
    },
    stoppedFor: null,
  };
}

interface Candidate {
  id: string;
  title: string;
  location: string | null;
  roleFamily: string | null;
  workplaceType: string | null;
  salaryMin: number | null;
  salaryCurrency: string | null;
}

/** Marks a result computed with the gates off because the owner said the filter was wrong. */
export const OVERRIDE_FLAG = 'gates_overridden';

/** The owner's config with every gate off: an overridden job ranks by its parts alone. */
function gatesOff(c: ProfileConfig): ProfileConfig {
  const { location: _location, ...rest } = c;
  return {
    ...rest,
    workTitleTerms: [],
    seniorTitleTerms: [],
    excludedTitleTerms: [],
    clearanceHeld: true,
    baseFloor: 0,
  };
}

export async function runScoring(
  env: Pick<Env, 'DB'>,
  opts: {
    limit?: number;
    jobIds?: string[];
    /** The scheduled tick's shared read (see `runExtraction`). */
    profile?: () => ReturnType<typeof loadProfile>;
  } = {},
): Promise<ScoringSummary> {
  const db = env.DB;
  const { profile, stoppedFor } = await (opts.profile?.() ?? loadProfile(db));
  if (!profile) return { scored: 0, dropped: 0, stoppedFor };
  const limit = Math.min(Math.max(opts.limit ?? MAX_SCORED_PER_RUN, 1), MAX_SCORED_PER_RUN);
  const only = (opts.jobIds ?? []).slice(0, MAX_SCORED_PER_RUN);
  // Numbered after ?5: a bare `?` would take the next free number and collide with LIMIT ?5.
  const onlyClause = only.length ? `AND j.id IN (${only.map((_, i) => `?${i + 6}`).join(',')})` : '';

  // Extracted postings whose newest result is missing or was computed from other inputs,
  // including an override added or removed since (the result's flag says which it used).
  const picked = await db
    .prepare(
      `SELECT j.id, j.title, j.location, j.role_family AS roleFamily, j.workplace_type AS workplaceType,
              j.salary_min AS salaryMin, j.salary_currency AS salaryCurrency,
              (o.job_id IS NOT NULL) AS overridden
       FROM jobs j
       JOIN extraction_runs r ON r.job_id = j.id AND r.engine_version = ?1
       LEFT JOIN fit_overrides o ON o.job_id = j.id
       LEFT JOIN fit_results f ON f.id = (
         SELECT x.id FROM fit_results x WHERE x.job_id = j.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1)
       WHERE j.archived_at IS NULL AND (r.status = 'complete' OR COALESCE(r.model, '') NOT LIKE '${POSTING_CHANGED}%')
         AND (f.id IS NULL OR f.engine_version != ?2 OR f.config_hash != ?3 OR f.facts_hash != ?4
              OR f.created_at < r.updated_at
              OR (r.model LIKE '${POSTING_CHANGED}%' AND f.created_at = r.updated_at)
              OR (o.job_id IS NOT NULL) != (coalesce(f.flags_json, '') LIKE '%"${OVERRIDE_FLAG}"%'))
         ${onlyClause}
       ORDER BY j.created_at DESC, j.id
       LIMIT ?5`,
    )
    .bind(EXTRACT_ENGINE_VERSION, ENGINE_VERSION, profile.configHash, profile.factsHash, limit, ...only)
    .all<Candidate & { overridden: number }>();
  const jobs = picked.results ?? [];
  if (jobs.length === 0) return { scored: 0, dropped: 0, stoppedFor: null };

  const ids = jobs.map((j) => j.id);
  const marks = ids.map(() => '?').join(',');
  const [sigRes, reqRes] = await db.batch([
    db
      .prepare(
        `SELECT job_id AS jobId, kind, phrase FROM job_signals WHERE engine_version = ? AND job_id IN (${marks}) ORDER BY char_offset, id`,
      )
      .bind(EXTRACT_ENGINE_VERSION, ...ids),
    db
      .prepare(
        `SELECT job_id AS jobId, level, skill, years, quote FROM job_requirements
         WHERE engine_version = ? AND job_id IN (${marks}) ORDER BY char_offset, id`,
      )
      .bind(EXTRACT_ENGINE_VERSION, ...ids),
  ]);
  const signals = new Map<string, SignalInput[]>();
  for (const s of (sigRes?.results ?? []) as (SignalInput & { jobId: string })[]) {
    signals.set(s.jobId, [...(signals.get(s.jobId) ?? []), { kind: s.kind, phrase: s.phrase }]);
  }
  const reqs = new Map<string, RequirementInput[]>();
  for (const r of (reqRes?.results ?? []) as (RequirementInput & { jobId: string })[]) {
    reqs.set(r.jobId, [
      ...(reqs.get(r.jobId) ?? []),
      { level: r.level, skill: r.skill, years: r.years, quote: r.quote },
    ]);
  }

  // One atomic batch: a result row and the mirrored score per posting (D1 binds at most 100 values, so ids stay ≤ 50).
  const stmts: D1PreparedStatement[] = [];
  let dropped = 0;
  for (const job of jobs) {
    const config = job.overridden ? gatesOff(profile.config) : profile.config;
    const facts = toPostingFacts(job, signals.get(job.id) ?? [], reqs.get(job.id) ?? [], config);
    const evaluated = evaluate(facts, profile.bank, config);
    const result =
      job.overridden && evaluated.verdict === 'score'
        ? { ...evaluated, flags: [...evaluated.flags, OVERRIDE_FLAG].sort() }
        : evaluated;
    const drop = result.verdict === 'drop';
    if (drop) dropped += 1;
    stmts.push(
      db
        .prepare(
          `INSERT INTO fit_results (id, job_id, facts_hash, config_hash, engine_version, verdict, primary_rule, score,
             matched_rules_json, parts_json, gaps_json, flags_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(),
          job.id,
          profile.factsHash,
          profile.configHash,
          ENGINE_VERSION,
          result.verdict,
          drop ? result.primaryRule : null,
          drop ? null : result.score,
          drop ? JSON.stringify(result.matchedRules) : null,
          drop ? null : JSON.stringify(result.parts),
          drop ? null : JSON.stringify(result.gaps),
          drop ? null : JSON.stringify(result.flags),
        ),
      db.prepare('UPDATE jobs SET fit_score = ? WHERE id = ?').bind(drop ? 0 : result.score / 100, job.id),
    );
  }
  await db.batch(stmts);
  return { scored: jobs.length, dropped, stoppedFor: null };
}
