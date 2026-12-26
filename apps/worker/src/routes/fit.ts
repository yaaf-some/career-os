import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { POSTING_CHANGED } from '../extract/invalidate';
import { PREFILTER_PREFIX } from '../extract/run';
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { auditStatement } from '../lib/audit';
import { HttpError, parseBody } from '../lib/http';
import { parseProfileConfig } from '../scoring/adapter';
import { hashFactVersions, MAX_SCORED_PER_RUN, OVERRIDE_FLAG, runScoring } from '../scoring/run';
import { ENGINE_VERSION, type PartResult, type StoredRuleId } from '../scoring/types';
import { briefFromVerified, matchOf } from '../tailor/brief';
import { compactFindings, liveRequirements, type StoredRequirement } from '../tailor/findings';
import { BANK_QUERY, type BankRow, bankFromRows, COVER_USES } from '../tailor/store';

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
    // One transactional read snapshot: the posting, its extracted evidence, the current
    // fact versions and the stored score must not be assembled from different devices' edits.
    const [jobRes, resultRes, reqRes, configRes, bankRes, overrideRes] = await db.batch([
      db
        .prepare(
          `SELECT j.id, j.url, j.jd_text AS text, r.updated_at AS extractedAt, r.status AS extractionStatus, r.model AS extractionModel
         FROM jobs j LEFT JOIN extraction_runs r ON r.job_id = j.id AND r.engine_version = ?
         WHERE j.id = ?`,
        )
        .bind(EXTRACT_ENGINE_VERSION, id),
      db
        .prepare(
          `SELECT verdict, score, config_hash AS configHash, facts_hash AS factsHash, primary_rule AS primaryRule, matched_rules_json AS matchedRules, parts_json AS parts,
                gaps_json AS gaps, flags_json AS flags, engine_version AS engineVersion, created_at AS createdAt,
                (coalesce(flags_json, '') LIKE '%"${OVERRIDE_FLAG}"%') AS overrideUsed
         FROM fit_results WHERE job_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
        )
        .bind(id),
      db
        .prepare(
          `SELECT id, level, skill, years, quote, char_offset AS charOffset FROM job_requirements
         WHERE job_id = ? AND engine_version = ? ORDER BY char_offset, id`,
        )
        .bind(id, EXTRACT_ENGINE_VERSION),
      db.prepare(
        'SELECT config_hash AS hash, body FROM config_versions ORDER BY created_at DESC, id DESC LIMIT 1',
      ),
      db.prepare(BANK_QUERY),
      db.prepare('SELECT rule FROM fit_overrides WHERE job_id = ?').bind(id),
    ]);
    const job = jobRes?.results[0] as
      | {
          id: string;
          url: string;
          text: string | null;
          extractedAt: string | null;
          extractionStatus: string | null;
          extractionModel: string | null;
        }
      | undefined;
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const row = resultRes?.results[0] as
      | {
          verdict: 'drop' | 'score';
          configHash: string;
          factsHash: string;
          score: number | null;
          primaryRule: StoredRuleId | null;
          matchedRules: string | null;
          parts: string | null;
          gaps: string | null;
          flags: string | null;
          engineVersion: number;
          createdAt: string;
          overrideUsed: number;
        }
      | undefined;

    const config = configRes?.results[0] as { hash: string; body: string } | undefined;
    const bankRows = (bankRes?.results ?? []) as BankRow[];
    const profileLoaded = Boolean(config && parseProfileConfig(config.body) && bankRows.length > 0);
    const stored = (reqRes?.results ?? []) as StoredRequirement[];
    const reqs = liveRequirements(job.text, stored);
    const bank = profileLoaded ? bankFromRows(bankRows) : [];
    const override = overrideRes?.results[0] as { rule: StoredRuleId } | undefined;
    const brief = profileLoaded ? briefFromVerified(reqs, bank, COVER_USES) : null;
    if (brief && config) {
      const scoreState = !row
        ? 'unscored'
        : row.engineVersion === ENGINE_VERSION &&
            row.configHash === config.hash &&
            job.extractedAt !== null &&
            job.extractionStatus === 'complete' &&
            (job.extractionModel?.startsWith(POSTING_CHANGED)
              ? row.createdAt > job.extractedAt
              : row.createdAt >= job.extractedAt) &&
            Boolean(override) === Boolean(row.overrideUsed) &&
            row.factsHash ===
              (await hashFactVersions(bankRows.map((r) => ({ id: r.factId, version: r.version }))))
          ? 'matching_inputs'
          : 'stale';
      brief.findings = compactFindings(job, reqs, stored.length, brief, bank, COVER_USES, scoreState);
      if (job.extractionStatus !== 'complete' && job.extractionModel?.startsWith(POSTING_CHANGED))
        brief.findings.evidenceState = 'stale';
    }
    return c.json({
      profileLoaded,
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
      strip: profileLoaded
        ? reqs.map(({ skill, level, quote, ...r }) => {
            const { tags, match } = matchOf({ skill, level, quote, ...r }, bank);
            return { skill, level, quote, years: r.years, tags, coverage: match };
          })
        : [],
      brief,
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
          `UPDATE extraction_runs SET status = 'signals', model = CASE WHEN model LIKE '${POSTING_CHANGED}%' THEN '${POSTING_CHANGED}' ELSE NULL END, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE job_id = ? AND engine_version = ? AND (model LIKE ? OR model LIKE ?)`,
        )
        .bind(id, EXTRACT_ENGINE_VERSION, `${PREFILTER_PREFIX}%`, `${POSTING_CHANGED}${PREFILTER_PREFIX}%`),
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
