import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, newId, parseBody } from '../lib/http';
import { factTags } from '../scoring/run';

export const FACT_KINDS = ['production', 'project', 'lab', 'wip'] as const;
export const FACT_STATUSES = ['verified', 'draft', 'wip', 'tbd'] as const;

const retireSchema = z.object({ reason: z.string().trim().min(1).max(200) });

interface ListRow {
  id: string;
  statement: string;
  source_ref: string | null;
  tags_json: string;
  kind: string;
  status: string;
  allowed_uses_json: string;
}

interface CurrentRow {
  id: string;
  fact_id: string;
  version: number;
  statement: string;
  source_ref: string | null;
  tags_json: string;
  kind: string;
  status: string;
  allowed_uses_json: string;
  retired: number;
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
 * The fact bank as the scorer reads it: current, unretired facts, with the tags the scorer
 * computes for each (stored plus vocabulary), and the counts the You sheet shows.
 */
export const facts = new Hono<AppBindings>()
  .get('/facts', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT fact_id AS id, statement, source_ref, tags_json, kind, status, allowed_uses_json
       FROM facts_current WHERE retired = 0 ORDER BY statement COLLATE NOCASE, fact_id`,
    ).all<ListRow>();

    const counts: Record<(typeof FACT_KINDS)[number], number> = { production: 0, project: 0, lab: 0, wip: 0 };
    let untagged = 0;
    const list = results.map((r) => {
      const tags = factTags(r.tags_json, r.statement);
      if (tags.length === 0) untagged += 1;
      if (r.kind in counts) counts[r.kind as (typeof FACT_KINDS)[number]] += 1;
      return {
        id: r.id,
        statement: r.statement,
        kind: r.kind as (typeof FACT_KINDS)[number],
        status: r.status as (typeof FACT_STATUSES)[number],
        sourceRef: r.source_ref,
        allowedUses: parseList(r.allowed_uses_json),
        tags,
      };
    });
    return c.json({ facts: list, total: list.length, counts, untagged });
  })

  /**
   * Retire a fact with a reason. The fact_versions table is append-only (a trigger refuses UPDATE),
   * so this appends the next version with `retired = 1`; the current view then hides the fact, and the
   * scorer's facts hash changes, so the next scoring run rescores what depended on it.
   */
  .post('/facts/:id/retire', jsonBody(retireSchema), async (c) => {
    const id = c.req.param('id');
    const body = await parseBody(c, retireSchema);
    const db = c.env.DB;
    const current = await db
      .prepare('SELECT * FROM facts_current WHERE fact_id = ?')
      .bind(id)
      .first<CurrentRow>();
    if (!current) throw new HttpError(404, 'fact not found', 'NOT_FOUND');
    if (current.retired === 1) throw new HttpError(409, 'fact is already retired', 'ALREADY_RETIRED');

    const versionId = newId();
    const version = current.version + 1;
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO fact_versions (id, fact_id, version, statement, source_ref, tags_json, kind, status,
             allowed_uses_json, retired, retired_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          )
          .bind(
            versionId,
            id,
            version,
            current.statement,
            current.source_ref,
            current.tags_json,
            current.kind,
            current.status,
            current.allowed_uses_json,
            body.reason,
          ),
        // Ids only: the statement and the reason stay out of the audit trail.
        auditStatement(db, c.get('user'), 'fact.retire', id, {
          versionId,
          version,
          previousVersionId: current.id,
        }),
      ]);
    } catch (err) {
      // Another retire of the same fact won the race for this version number.
      if (/UNIQUE/i.test(String(err)))
        throw new HttpError(409, 'fact changed, reload and try again', 'CONFLICT');
      throw err;
    }
    return c.json({ id, version, retired: true });
  });
