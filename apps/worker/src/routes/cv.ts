import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, newId, nowIso, parseBody } from '../lib/http';
import { cleanPostingField } from '../tailor/compose';
import {
  CV_MAX_SECTION_FACTS,
  CV_MAX_SECTIONS,
  CV_SECTION_KEY,
  checkCv,
  composeCv,
  cvRecordFor,
  parseCvTemplate,
  sectionsProblem,
} from '../tailor/cv';
import type { CvRow, StoredCv } from '../tailor/cvStore';
import * as cvStore from '../tailor/cvStore';
import * as store from '../tailor/store';
import { COMPANY_CAP, TITLE_CAP } from '../tailor/types';

/*
 * The tailored CV (ADR-027): the owner's CV templates, their sections, and CV drafts per job.
 * Owner only (access.ts). Every write is one db.batch with an audit row of ids and counts, never
 * statements or template text.
 */

/** A current template row, as the list answers it. */
interface TemplateRow {
  id: string;
  family: 'default' | 'platform' | 'customer_facing';
  version: number;
  text: string;
  createdAt: string;
}

const templateSchema = z.object({
  family: z.enum(['default', 'platform', 'customer_facing']),
  text: z.string().min(1).max(20_000),
});

const settingsSchema = z.object({
  sections: z
    .array(
      z.object({
        key: z.string().regex(CV_SECTION_KEY),
        factIds: z.array(z.string().min(1).max(64)).max(CV_MAX_SECTION_FACTS),
        maxBullets: z.number().int().min(1).max(12),
      }),
    )
    .max(CV_MAX_SECTIONS),
});

function cvView(row: CvRow) {
  const stored: StoredCv | null = cvStore.parseStoredCv(row.record_json);
  return {
    id: row.id,
    jobId: row.job_id,
    kind: 'cv',
    status: row.status,
    text: row.text,
    templateId: row.template_id,
    templateVersion: row.template_version,
    templateFamily: row.template_family,
    sections: stored?.sections ?? [],
    near: stored?.near ?? [],
    gaps: stored?.gaps ?? [],
    unused: stored?.unused ?? [],
    createdAt: row.created_at,
    approvedAt: row.approved_at,
    frozenAt: row.frozen_at,
  };
}

export const cv = new Hono<AppBindings>()
  .get('/tailor/cv/templates', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT id, family, version, text, created_at AS createdAt FROM tailor_cv_templates_current ORDER BY family',
    ).all<TemplateRow>();
    return c.json({ templates: results });
  })

  /** Appends the next version of a family's CV template. Refused unless it parses. */
  .put('/tailor/cv/templates', jsonBody(templateSchema), async (c) => {
    const body = await parseBody(c, templateSchema);
    const parsed = parseCvTemplate(body.text);
    if (!parsed.ok) throw new HttpError(400, parsed.error.message, parsed.error.code);
    const db = c.env.DB;
    const next = await db
      .prepare('SELECT COALESCE(MAX(version), 0) + 1 AS version FROM tailor_cv_templates WHERE family = ?')
      .bind(body.family)
      .first<{ version: number }>();
    const version = next?.version ?? 1;
    const id = newId();
    try {
      await db.batch([
        db
          .prepare('INSERT INTO tailor_cv_templates (id, family, version, text) VALUES (?, ?, ?, ?)')
          .bind(id, body.family, version, body.text),
        auditStatement(db, c.get('user'), 'tailor.cv_template', id, { family: body.family, version }),
      ]);
    } catch (err) {
      if (/UNIQUE/i.test(String(err)))
        throw new HttpError(409, 'template changed, reload and try again', 'CONFLICT');
      throw err;
    }
    return c.json({ id, family: body.family, version });
  })

  .get('/tailor/cv/settings', async (c) => c.json({ sections: await cvStore.loadCvSections(c.env.DB) }))

  /** Replaces the owner's sections. Every fact must be current and unretired, and in one section only. */
  .put('/tailor/cv/settings', jsonBody(settingsSchema), async (c) => {
    const body = await parseBody(c, settingsSchema);
    const problem = sectionsProblem(body.sections);
    if (problem)
      throw new HttpError(
        400,
        problem.message,
        problem.code === 'section_fact_repeated' ? 'FACT_REPEATED' : 'INVALID_REQUEST',
        store.dropUndefined({ factId: problem.factId, slot: problem.slot }),
      );
    const db = c.env.DB;
    const ids = body.sections.flatMap((s) => s.factIds);
    if (ids.length > 0) {
      const marks = ids.map(() => '?').join(',');
      const { results } = await db
        .prepare(`SELECT fact_id AS id FROM facts_current WHERE retired = 0 AND fact_id IN (${marks})`)
        .bind(...ids)
        .all<{ id: string }>();
      const found = new Set(results.map((r) => r.id));
      const missing = ids.find((id) => !found.has(id));
      if (missing !== undefined) {
        throw new HttpError(400, 'a section fact is not in the fact bank, or is retired', 'UNKNOWN_FACT', {
          factId: missing,
        });
      }
    }
    await db.batch([
      db
        .prepare(
          `INSERT INTO tailor_cv_settings (id, sections_json, updated_at) VALUES (1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET sections_json = excluded.sections_json, updated_at = excluded.updated_at`,
        )
        .bind(JSON.stringify(body.sections), nowIso()),
      auditStatement(db, c.get('user'), 'tailor.cv_settings', null, {
        sections: body.sections.length,
        facts: ids.length,
      }),
    ]);
    return c.json({ sections: await cvStore.loadCvSections(db) });
  })

  /**
   * Composes a tailored CV for a job. 422 when the composer or checker refuses; 409 when the job's
   * CV was sent (frozen) or no default CV template exists. A new CV supersedes earlier, unfrozen ones.
   */
  .post('/jobs/:id/cv', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const job = await store.loadJob(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const prior = await cvStore.currentCv(db, id);
    if (prior?.status === 'frozen')
      throw new HttpError(409, 'this application was marked sent; its CV is kept as sent', 'DRAFT_SENT');
    const input = await cvStore.cvInputFor(db, job);
    if (!input)
      throw new HttpError(
        409,
        'no default CV template yet; add one with PUT /api/tailor/cv/templates',
        'TEMPLATE_MISSING',
      );

    const result = composeCv(input);
    if (!result.ok) throw store.refusal(result.error);
    const draft = result.value;
    const template = input.templates[draft.templateFamily]!;

    // Rebuilt from the composed pieces; the checker must trace the text to it, or nothing is stored.
    const record = cvRecordFor(
      template,
      {
        company: cleanPostingField(job.company, COMPANY_CAP) ?? '',
        title: cleanPostingField(job.title, TITLE_CAP) ?? '',
      },
      draft.sections,
    );
    const checked = checkCv(draft.text, record);
    if (!checked.ok) throw store.refusal(checked.error);

    const cvId = newId();
    const stored: StoredCv = {
      templateId: draft.templateId,
      templateVersion: draft.templateVersion,
      templateFamily: draft.templateFamily,
      sections: draft.sections,
      near: draft.near,
      gaps: draft.gaps,
      unused: draft.unused,
      record,
    };
    const writes = await db.batch([
      db
        .prepare(
          `INSERT INTO tailor_cv_drafts (id, job_id, status, superseded, template_id, template_version, template_family, text, record_json)
         SELECT ?, ?, 'draft', 0, ?, ?, ?, ?, ? WHERE ${input.guard.sql} AND NOT EXISTS (SELECT 1 FROM tailor_cv_drafts WHERE job_id=? AND superseded=0 AND status='frozen')`,
        )
        .bind(
          cvId,
          id,
          draft.templateId,
          draft.templateVersion,
          draft.templateFamily,
          draft.text,
          JSON.stringify(stored),
          ...input.guard.args,
          id,
        ),
      db
        .prepare(`UPDATE tailor_cv_drafts SET superseded=1 WHERE job_id=? AND id<>? AND superseded=0 AND status<>'frozen'
        AND EXISTS (SELECT 1 FROM tailor_cv_drafts WHERE id=?)`)
        .bind(id, cvId, cvId),
      db
        .prepare(`INSERT INTO audit_log (id,actor,action,target,detail_json)
        SELECT ?, ?, 'tailor.cv_compose', ?, ? WHERE EXISTS (SELECT 1 FROM tailor_cv_drafts WHERE id=?)`)
        .bind(
          newId(),
          c.get('user'),
          id,
          JSON.stringify({
            cvId,
            templateId: draft.templateId,
            templateVersion: draft.templateVersion,
            bullets: draft.sections.reduce((n, s) => n + s.bullets.length, 0),
            near: draft.near.length,
            gaps: draft.gaps.length,
          }),
          cvId,
        ),
    ]);
    if ((writes[0]?.meta.changes ?? 0) === 0)
      throw new HttpError(
        409,
        'Posting or evidence changed. Your saved document is unchanged.',
        'POSTING_CHANGED',
      );
    const row = await cvStore.cvById(db, cvId);
    if (!row) throw new HttpError(503, 'the CV was not stored, try again', 'NOT_STORED');
    return c.json(cvView(row));
  })

  .get('/jobs/:id/cv', async (c) => {
    const row = await cvStore.currentCv(c.env.DB, c.req.param('id'));
    if (!row) throw new HttpError(404, 'no CV for this job yet', 'NOT_FOUND');
    return c.json(cvView(row));
  })

  /** Approves the current CV after re-checking it against D1. Refused once the job is marked sent. */
  .post('/jobs/:id/cv/approve', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const job = await store.loadJob(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const row = await cvStore.currentCv(db, id);
    if (!row) throw new HttpError(404, 'no CV for this job yet', 'NO_DRAFT');
    if (row.status === 'frozen') throw new HttpError(409, 'this CV was sent and is frozen', 'DRAFT_SENT');
    if ((await store.appliedAt(db, id)) !== null) {
      throw new HttpError(
        409,
        'the application is already marked sent; a CV can no longer be approved',
        'ALREADY_SENT',
      );
    }
    const checked = await cvStore.recheckCv(db, row);
    if (!checked.ok) throw store.recheckError(checked.failure);
    if (row.status === 'draft') {
      await db.batch([
        db
          .prepare(
            "UPDATE tailor_cv_drafts SET status = 'approved', approved_at = ? WHERE id = ? AND status = 'draft'",
          )
          .bind(nowIso(), row.id),
        auditStatement(db, c.get('user'), 'tailor.cv_approve', id, {
          cvId: row.id,
          templateVersion: row.template_version,
        }),
      ]);
    }
    const fresh = await cvStore.cvById(db, row.id);
    if (!fresh) throw new HttpError(404, 'no CV for this job yet', 'NO_DRAFT');
    return c.json(cvView(fresh));
  });
