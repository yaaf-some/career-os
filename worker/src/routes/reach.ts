import { Hono } from 'hono';
import type { AppBindings } from '../env';
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { intParam } from '../lib/http';
import { hiddenByLocation, MIN_MATCH_SCORE } from '../lib/visibility';
import { toPostingFacts, type RequirementInput, type SignalInput } from '../scoring/adapter';
import { reach, type ReachInput } from '../scoring/reach';
import { gatesOff, loadProfile } from '../scoring/run';

/**
 * "One skill away" (ADR-029): which uncovered skill would open the most postings. Read-only.
 *
 * The postings considered are the open ones the owner has not acted on: scored and not
 * dropped, not archived or removed, still pending triage, with no application, and not
 * clearly outside the owner's area. Postings under the match floor are included on purpose:
 * they are the ones a new skill could bring back onto the lists.
 */
export const reachRoute = new Hono<AppBindings>();

/** Postings per read: keeps the engine runs inside the free plan's 10 ms of CPU. */
export const REACH_MAX_JOBS = 200;

/** D1 binds at most 100 values per statement. */
const CHUNK = 90;

interface Row {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  source: string;
  triageStatus: string;
  roleFamily: string | null;
  workplaceType: string | null;
  salaryMin: number | null;
  salaryCurrency: string | null;
  overridden: number;
}

reachRoute.get('/reach', async (c) => {
  const db = c.env.DB;
  const top = intParam(c.req.query('limit'), 8, 1, 50);
  const { profile } = await loadProfile(db);
  if (!profile) return c.json({ profileLoaded: false, floor: MIN_MATCH_SCORE, considered: 0, skills: [] });

  const picked = await db
    .prepare(
      `SELECT j.id, j.title, j.company, j.location, j.source_type AS source, j.triage_status AS triageStatus,
              j.role_family AS roleFamily, j.workplace_type AS workplaceType,
              j.salary_min AS salaryMin, j.salary_currency AS salaryCurrency,
              (o.job_id IS NOT NULL) AS overridden
       FROM jobs j
       JOIN extraction_runs r ON r.job_id = j.id AND r.engine_version = ?1
       LEFT JOIN applications a ON a.job_id = j.id
       LEFT JOIN fit_overrides o ON o.job_id = j.id
       WHERE j.archived_at IS NULL AND j.removed_reason IS NULL AND a.job_id IS NULL
         AND j.triage_status IN ('pending_scoring', 'pending_triage')
         AND j.fit_score > 0
       ORDER BY j.fit_score DESC, j.created_at DESC, j.id
       LIMIT ?2`,
    )
    .bind(EXTRACT_ENGINE_VERSION, REACH_MAX_JOBS)
    .all<Row>();
  const rows = (picked.results ?? []).filter((r) => !hiddenByLocation({ ...r, stage: null }));
  if (rows.length === 0) return c.json({ profileLoaded: true, floor: MIN_MATCH_SCORE, considered: 0, skills: [] });

  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const ids = rows.slice(i, i + CHUNK).map((r) => r.id);
    const marks = ids.map(() => '?').join(',');
    stmts.push(
      db
        .prepare(`SELECT job_id AS jobId, kind, phrase FROM job_signals WHERE engine_version = ? AND job_id IN (${marks}) ORDER BY char_offset, id`)
        .bind(EXTRACT_ENGINE_VERSION, ...ids),
      db
        .prepare(
          `SELECT job_id AS jobId, level, skill, years, quote FROM job_requirements
           WHERE engine_version = ? AND job_id IN (${marks}) ORDER BY char_offset, id`,
        )
        .bind(EXTRACT_ENGINE_VERSION, ...ids),
    );
  }
  const read = await db.batch(stmts);
  const signals = new Map<string, SignalInput[]>();
  const reqs = new Map<string, RequirementInput[]>();
  read.forEach((res, i) => {
    if (i % 2 === 0) {
      for (const s of (res?.results ?? []) as (SignalInput & { jobId: string })[]) {
        signals.set(s.jobId, [...(signals.get(s.jobId) ?? []), { kind: s.kind, phrase: s.phrase }]);
      }
    } else {
      for (const r of (res?.results ?? []) as (RequirementInput & { jobId: string })[]) {
        reqs.set(r.jobId, [...(reqs.get(r.jobId) ?? []), { level: r.level, skill: r.skill, years: r.years, quote: r.quote }]);
      }
    }
  });

  const off = gatesOff(profile.config);
  const inputs: ReachInput[] = rows.map((r) => ({
    id: r.id,
    facts: toPostingFacts(r, signals.get(r.id) ?? [], reqs.get(r.id) ?? [], profile.config),
    config: r.overridden ? off : profile.config,
  }));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const entries = reach(inputs, profile.bank, MIN_MATCH_SCORE * 100).slice(0, top);

  return c.json({
    profileLoaded: true,
    floor: MIN_MATCH_SCORE,
    considered: rows.length,
    skills: entries.map((e) => ({
      skill: e.skill,
      coverage: e.coverage,
      opens: e.opens,
      lifts: e.lifts,
      points: e.hundredths / 100,
      jobs: e.moves.map((m) => ({
        id: m.id,
        title: byId.get(m.id)?.title ?? '',
        company: byId.get(m.id)?.company ?? null,
        from: m.from / 100,
        to: m.to / 100,
        must: m.must,
      })),
    })),
  });
});
