import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { auditStatement } from '../lib/audit';
import { HttpError, parseBody } from '../lib/http';
import { stripFor, type RequirementInput } from '../scoring/adapter';
import { loadProfile, runScoring, MAX_SCORED_PER_RUN } from '../scoring/run';

const runSchema = z.object({ limit: z.number().int().min(1).max(MAX_SCORED_PER_RUN).optional() });

export const fit = new Hono<AppBindings>();

function parse(json: string | null): unknown {
  if (json === null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * One posting's newest fit result and its strip: each stated requirement with the
 * posting's own quote and how well the fact bank covers it. Read-only.
 */
fit.get('/jobs/:id/fit', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const job = await db.prepare('SELECT id FROM jobs WHERE id = ?').bind(id).first();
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
        primaryRule: string | null;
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
  return c.json({
    profileLoaded: profile !== null,
    fit: row
      ? {
          verdict: row.verdict,
          score: row.score === null ? null : row.score / 100,
          primaryRule: row.primaryRule,
          matchedRules: parse(row.matchedRules) ?? [],
          parts: parse(row.parts) ?? [],
          gaps: parse(row.gaps) ?? [],
          flags: parse(row.flags) ?? [],
          engineVersion: row.engineVersion,
          createdAt: row.createdAt,
        }
      : null,
    strip: profile ? stripFor(reqs, profile.bank) : [],
  });
});

/** Owner-triggered scoring batch (at most 50 postings). Audited with the counts. */
fit.post('/score/run', async (c) => {
  const body = await parseBody(c, runSchema);
  const summary = await runScoring(c.env, { limit: body.limit });
  await auditStatement(c.env.DB, c.get('user'), 'score.run', null, { ...summary }).run();
  return c.json({ ...summary });
});
