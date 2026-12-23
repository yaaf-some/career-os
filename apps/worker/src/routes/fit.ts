import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { PREFILTER_PREFIX } from '../extract/run';
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { auditStatement } from '../lib/audit';
import { HttpError, parseBody } from '../lib/http';
import { type RequirementInput, stripFor } from '../scoring/adapter';
import { loadProfile, MAX_SCORED_PER_RUN, runScoring } from '../scoring/run';
import type { PartResult, StoredRuleId } from '../scoring/types';
import { briefFor, matchOf } from '../tailor/brief';
import { COVER_USES, loadBank } from '../tailor/store';

const runSchema = z.object({ limit: z.number().int().min(1).max(MAX_SCORED_PER_RUN).optional() });

/** A JSON column the scoring run wrote (`scoring/run.ts`), or `fallback` when it is empty or unreadable. */
function parse<T>(json: string | null, fallback: T): T {
  if (json === null) return fallback;
  try {
    return (JSON.parse(json) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * One posting's newest fit result and its strip: each stated requirement with the
 * posting's own quote and how well the fact bank covers it, and the brief (one fit, one gap,
 * each with its evidence; `tailor/brief.ts`). Read-only.
 */
export const fit = new Hono<AppBindings>()
  .get('/jobs/:id/fit', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const job = await db
      .prepare('SELECT id, jd_text AS text FROM jobs WHERE id = ?')
      .bind(id)
      .first<{ id: string; text: string | null }>();
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');

    const [resultRes, reqRes] = await db.batch([
      db
        .prepare(
          `SELECT verdict, score, primary_rule AS primaryRule, matched_rules_json AS matchedRules, parts_json AS parts,
                gaps_json AS gaps, flags_json AS flags, engine_version AS engineVersion, created_at AS createdAt
         FROM fit_results WHERE job_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
        )
        .bind(id),
      db
        .prepare(
          `SELECT level, skill, years, quote FROM job_requirements
         WHERE job_id = ? AND engine_version = ? ORDER BY char_offset, id`,
        )
        .bind(id, EXTRACT_ENGINE_VERSION),
    ]);
    const row = resultRes?.results[0] as
      | {
          verdict: 'drop' | 'score';
          score: number | null;
          primaryRule: StoredRuleId | null;
          matchedRules: string | null;
          parts: string | null;
          gaps: string | null;
          flags: string | null;
          engineVersion: number;
          createdAt: string;
        }
      | undefined;

    const { profile } = await loadProfile(db);
    const reqs = (reqRes?.results ?? []) as RequirementInput[];
    // The fact bank with its statements, the rows the cover note cites from.
    const bank = profile ? await loadBank(db) : [];
    const override = await db
      .prepare('SELECT rule FROM fit_overrides WHERE job_id = ?')
      .bind(id)
      .first<{ rule: StoredRuleId }>();
    return c.json({
      profileLoaded: profile !== null,
      /** The gate the owner overruled for this job, or null. */
      overriddenRule: override?.rule ?? null,
      fit: row
        ? {
            verdict: row.verdict,
            score: row.score === null ? null : row.score / 100,
            primaryRule: row.primaryRule,
            matchedRules: parse<StoredRuleId[]>(row.matchedRules, []),
            parts: parse<PartResult[]>(row.parts, []),
            gaps: parse<string[]>(row.gaps, []),
            flags: parse<string[]>(row.flags, []),
            engineVersion: row.engineVersion,
            createdAt: row.createdAt,
          }
        : null,
      // As the page words it: what the score credits from a relative is shown as close.
      strip: profile
        ? stripFor(reqs, bank).map((item, i) => ({ ...item, coverage: matchOf(reqs[i]!, bank).match }))
        : [],
      brief: profile ? briefFor(job.text, reqs, bank, COVER_USES) : null,
    });
  })

  /**
   * "The filter was wrong": the owner pulls a filtered posting back. The job is scored again at
   * once with its gates off and ranks by its parts. Audited with the rule it overruled.
   */
  .post('/jobs/:id/unfilter', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const latest = await db
      .prepare(
        'SELECT verdict, primary_rule AS rule FROM fit_results WHERE job_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      )
      .bind(id)
      .first<{ verdict: string; rule: string | null }>();
    if (!latest) {
      const job = await db.prepare('SELECT id FROM jobs WHERE id = ?').bind(id).first();
      if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
      throw new HttpError(409, 'this job has not been scored', 'NOT_FILTERED');
    }
    if (latest.verdict !== 'drop' || latest.rule === null)
      throw new HttpError(409, 'this job was not filtered out', 'NOT_FILTERED');
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO fit_overrides (job_id, rule) VALUES (?, ?)').bind(id, latest.rule),
      // A posting the title pre-filter skipped was never read: put it back in line for the model.
      db
        .prepare(
          `UPDATE extraction_runs SET status = 'signals', model = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE job_id = ? AND engine_version = ? AND model LIKE ?`,
        )
        .bind(id, EXTRACT_ENGINE_VERSION, `${PREFILTER_PREFIX}%`),
      auditStatement(db, c.get('user'), 'fit.unfilter', id, { rule: latest.rule }),
    ]);
    const scoring = await runScoring(c.env, { jobIds: [id] });
    return c.json({ unfiltered: true, rule: latest.rule, scoring });
  })

  /** Undo: put the filter back. The next result applies the gates again. */
  .delete('/jobs/:id/unfilter', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const row = await db
      .prepare('SELECT rule FROM fit_overrides WHERE job_id = ?')
      .bind(id)
      .first<{ rule: string }>();
    if (!row) throw new HttpError(404, 'no override for this job', 'NOT_FOUND');
    await db.batch([
      db.prepare('DELETE FROM fit_overrides WHERE job_id = ?').bind(id),
      auditStatement(db, c.get('user'), 'fit.refilter', id, { rule: row.rule }),
    ]);
    const scoring = await runScoring(c.env, { jobIds: [id] });
    return c.json({ unfiltered: false, scoring });
  })

  /** Owner-triggered scoring batch (at most 50 postings). Audited with the counts. */
  .post('/score/run', async (c) => {
    const body = await parseBody(c, runSchema);
    const summary = await runScoring(c.env, { limit: body.limit });
    await auditStatement(c.env.DB, c.get('user'), 'score.run', null, { ...summary }).run();
    return c.json({ ...summary });
  });
