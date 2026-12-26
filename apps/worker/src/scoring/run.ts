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
  const candidates = picked.results ?? [];
  if (candidates.length === 0) return { scored: 0, dropped: 0, stoppedFor: null };

  const ids = candidates.map((j) => j.id);
  const marks = ids.map(() => '?').join(',');
  // Read current metadata, exact extraction generation and both sets of evidence
  // together. A source edit between the candidate pick and this snapshot must not
  // mix an old title with newly extracted requirements.
  const signalSignature = `(SELECT json_group_array(json_array(id,kind,phrase,char_offset)) FROM
      (SELECT id,kind,phrase,char_offset FROM job_signals WHERE job_id=j.id AND engine_version=r.engine_version ORDER BY id))`;
  const requirementSignature = `(SELECT json_group_array(json_array(id,level,skill,years,quote,char_offset)) FROM
      (SELECT id,level,skill,years,quote,char_offset FROM job_requirements WHERE job_id=j.id AND engine_version=r.engine_version ORDER BY id))`;
  type Generation = Candidate & {
    overridden: number;
    text: string | null;
    extractedAt: string;
    extractionStatus: string;
    extractionModel: string | null;
    signalSignature: string;
    requirementSignature: string;
  };
  const [currentRes, sigRes, reqRes] = await db.batch([
    db
      .prepare(`SELECT j.id,j.title,j.location,j.role_family AS roleFamily,j.workplace_type AS workplaceType,
        j.salary_min AS salaryMin,j.salary_currency AS salaryCurrency,j.jd_text AS text,
        (o.job_id IS NOT NULL) AS overridden,r.updated_at AS extractedAt,r.status AS extractionStatus,
        r.model AS extractionModel,${signalSignature} AS signalSignature,${requirementSignature} AS requirementSignature
      FROM jobs j JOIN extraction_runs r ON r.job_id=j.id AND r.engine_version=?
      LEFT JOIN fit_overrides o ON o.job_id=j.id
      WHERE j.id IN (${marks}) AND j.archived_at IS NULL
        AND (r.status='complete' OR COALESCE(r.model,'') NOT LIKE '${POSTING_CHANGED}%')`)
      .bind(EXTRACT_ENGINE_VERSION, ...ids),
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
  const jobs = (currentRes?.results ?? []) as Generation[];
  if (jobs.length === 0) return { scored: 0, dropped: 0, stoppedFor: null };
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
  const drops: boolean[] = [];
  for (const job of jobs) {
    const config = job.overridden ? gatesOff(profile.config) : profile.config;
    const facts = toPostingFacts(job, signals.get(job.id) ?? [], reqs.get(job.id) ?? [], config);
    const evaluated = evaluate(facts, profile.bank, config);
    const result =
      job.overridden && evaluated.verdict === 'score'
        ? { ...evaluated, flags: [...evaluated.flags, OVERRIDE_FLAG].sort() }
        : evaluated;
    const drop = result.verdict === 'drop';
    drops.push(drop);
    const resultId = newId();
    stmts.push(
      db
        .prepare(
          `INSERT INTO fit_results (id, job_id, facts_hash, config_hash, engine_version, verdict, primary_rule, score,
             matched_rules_json, parts_json, gaps_json, flags_json)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (
             SELECT 1 FROM jobs j JOIN extraction_runs r ON r.job_id=j.id AND r.engine_version=?
             LEFT JOIN fit_overrides o ON o.job_id=j.id
             WHERE j.id=? AND j.archived_at IS NULL AND j.title IS ? AND j.jd_text IS ?
             AND j.location IS ? AND j.role_family IS ? AND j.workplace_type IS ?
             AND j.salary_min IS ? AND j.salary_currency IS ? AND (o.job_id IS NOT NULL)=?
             AND r.updated_at IS ? AND r.status IS ? AND r.model IS ?
             AND ${signalSignature} IS ? AND ${requirementSignature} IS ?
           )`,
        )
        .bind(
          resultId,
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
          EXTRACT_ENGINE_VERSION,
          job.id,
          job.title,
          job.text,
          job.location,
          job.roleFamily,
          job.workplaceType,
          job.salaryMin,
          job.salaryCurrency,
          job.overridden,
          job.extractedAt,
          job.extractionStatus,
          job.extractionModel,
          job.signalSignature,
          job.requirementSignature,
        ),
      // The unique inserted result is the witness of the preceding generation guard.
      db
        .prepare(
          'UPDATE jobs SET fit_score = ? WHERE id = ? AND EXISTS (SELECT 1 FROM fit_results WHERE id=?)',
        )
        .bind(drop ? 0 : result.score / 100, job.id, resultId),
    );
  }
  const writes = await db.batch(stmts);
  const accepted = drops.filter((_, i) => (writes[i * 2]?.meta.changes ?? 0) > 0);
  return { scored: accepted.length, dropped: accepted.filter(Boolean).length, stoppedFor: null };
}
