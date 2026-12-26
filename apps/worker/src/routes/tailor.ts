import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, newId, nowIso, parseBody } from '../lib/http';
import { checkDraft } from '../tailor/check';
import { compose } from '../tailor/compose';
import { composePrep } from '../tailor/prep';
import type { DraftRow, StoredDraft } from '../tailor/store';
import * as store from '../tailor/store';
import { parseTemplate } from '../tailor/template';

/*
 * Tailoring (ADR-026, slice 2): the owner's templates, settings and cover-note drafts. Owner only:
 * access.ts keeps these paths away from the operator and the widget. Every write is one db.batch
 * with an audit row that names ids and counts, never statements, template text or phrases.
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
  bannedPhrases: z.array(z.string().trim().min(1).max(100)).max(100),
  baselineFactIds: z.array(z.string().min(1).max(64)).max(50),
  maxBullets: z.number().int().min(1).max(12),
});

const draftSchema = z.object({
  whyCompany: z.string().max(1000),
  closing: z.string().max(1000),
});

/** The JSON a client reads for a draft: the text, its pieces, and the record's public parts. */
function draftView(row: DraftRow) {
  const stored: StoredDraft | null = store.parseStored(row.record_json);
  return {
    id: row.id,
    jobId: row.job_id,
    kind: 'cover',
    status: row.status,
    text: row.text,
    templateId: row.template_id,
    templateVersion: row.template_version,
    templateFamily: row.template_family,
    bullets: stored?.bullets ?? [],
    near: stored?.near ?? [],
    gaps: stored?.gaps ?? [],
    unused: stored?.unused ?? [],
    createdAt: row.created_at,
    approvedAt: row.approved_at,
    frozenAt: row.frozen_at,
  };
}

export const tailor = new Hono<AppBindings>()
  .get('/tailor/templates', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT id, family, version, text, created_at AS createdAt FROM tailor_templates_current ORDER BY family',
    ).all<TemplateRow>();
    return c.json({ templates: results });
  })

  /** Appends the next version of a family's template. Refused unless the template parses. */
  .put('/tailor/templates', jsonBody(templateSchema), async (c) => {
    const body = await parseBody(c, templateSchema);
    const parsed = parseTemplate(body.text);
    if (!parsed.ok) throw new HttpError(400, parsed.error.message, parsed.error.code);
    const db = c.env.DB;
    const next = await db
      .prepare('SELECT COALESCE(MAX(version), 0) + 1 AS version FROM tailor_templates WHERE family = ?')
      .bind(body.family)
      .first<{ version: number }>();
    const version = next?.version ?? 1;
    const id = newId();
    try {
      await db.batch([
        db
          .prepare('INSERT INTO tailor_templates (id, family, version, text) VALUES (?, ?, ?, ?)')
          .bind(id, body.family, version, body.text),
        auditStatement(db, c.get('user'), 'tailor.template', id, { family: body.family, version }),
      ]);
    } catch (err) {
      // Another save of the same family won the race for this version number.
      if (/UNIQUE/i.test(String(err)))
        throw new HttpError(409, 'template changed, reload and try again', 'CONFLICT');
      throw err;
    }
    return c.json({ id, family: body.family, version });
  })

  .get('/tailor/settings', async (c) => c.json(await store.loadSettings(c.env.DB)))

  .put('/tailor/settings', jsonBody(settingsSchema), async (c) => {
    const body = await parseBody(c, settingsSchema);
    const db = c.env.DB;
    if (new Set(body.baselineFactIds).size !== body.baselineFactIds.length) {
      throw new HttpError(400, 'baselineFactIds names a fact twice', 'INVALID_REQUEST');
    }
    if (body.baselineFactIds.length > 0) {
      // A baseline fact must be in the bank the strip reads: current and not retired.
      const marks = body.baselineFactIds.map(() => '?').join(',');
      const { results } = await db
        .prepare(`SELECT fact_id AS id FROM facts_current WHERE retired = 0 AND fact_id IN (${marks})`)
        .bind(...body.baselineFactIds)
        .all<{ id: string }>();
      const found = new Set(results.map((r) => r.id));
      const missing = body.baselineFactIds.find((id) => !found.has(id));
      if (missing !== undefined) {
        throw new HttpError(400, 'a baseline fact is not in the fact bank, or is retired', 'UNKNOWN_FACT', {
          factId: missing,
        });
      }
    }
    await db.batch([
      db
        .prepare(
          `INSERT INTO tailor_settings (id, banned_phrases_json, baseline_fact_ids_json, max_bullets, updated_at)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET banned_phrases_json = excluded.banned_phrases_json,
           baseline_fact_ids_json = excluded.baseline_fact_ids_json, max_bullets = excluded.max_bullets,
           updated_at = excluded.updated_at`,
        )
        .bind(
          JSON.stringify(body.bannedPhrases),
          JSON.stringify(body.baselineFactIds),
          body.maxBullets,
          nowIso(),
        ),
      auditStatement(db, c.get('user'), 'tailor.settings', null, {
        bannedPhrases: body.bannedPhrases.length,
        baselineFactIds: body.baselineFactIds.length,
        maxBullets: body.maxBullets,
      }),
    ]);
    return c.json(await store.loadSettings(db));
  })

  /**
   * Composes a cover note for a job. Refused (422) when the composer or the final checker refuses,
   * and (409) when the current draft was sent (frozen) or no default template exists. A new draft
   * supersedes the job's earlier, unfrozen drafts.
   */
  .post('/jobs/:id/draft', jsonBody(draftSchema), async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const body = await parseBody(c, draftSchema);
    const job = await store.loadJob(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const prior = await store.currentDraft(db, id);
    if (prior?.status === 'frozen') {
      throw new HttpError(
        409,
        'this application was marked sent; its cover note is kept as sent',
        'DRAFT_SENT',
      );
    }
    const input = await store.composeInputFor(db, job, body);
    if (!input)
      throw new HttpError(
        409,
        'no default template yet; add one with PUT /api/tailor/templates',
        'TEMPLATE_MISSING',
      );

    const result = compose(input);
    if (!result.ok) throw store.refusal(result.error);
    const draft = result.value;
    const template = input.templates[draft.templateFamily]!;

    // The record is rebuilt from the composed pieces; the checker must trace the text to it, or nothing is stored.
    const record = store.recordFor(draft, template, job, body);
    const checked = checkDraft(draft.text, record);
    if (!checked.ok) throw store.refusal(checked.error);

    const draftId = newId();
    const stored: StoredDraft = {
      templateId: draft.templateId,
      templateVersion: draft.templateVersion,
      templateFamily: draft.templateFamily,
      bullets: draft.bullets,
      near: draft.near,
      gaps: draft.gaps,
      unused: draft.unused,
      record,
    };
    const writes = await db.batch([
      db
        .prepare(
          `INSERT INTO tailor_drafts (id, job_id, kind, status, superseded, template_id, template_version, template_family, text, record_json)
         SELECT ?, ?, 'cover', 'draft', 0, ?, ?, ?, ?, ? WHERE ${input.guard.sql} AND NOT EXISTS (SELECT 1 FROM tailor_drafts WHERE job_id=? AND superseded=0 AND status='frozen')`,
        )
        .bind(
          draftId,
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
        .prepare(`UPDATE tailor_drafts SET superseded=1 WHERE job_id=? AND id<>? AND superseded=0 AND status<>'frozen'
        AND EXISTS (SELECT 1 FROM tailor_drafts WHERE id=?)`)
        .bind(id, draftId, draftId),
      db
        .prepare(`INSERT INTO audit_log (id,actor,action,target,detail_json)
        SELECT ?, ?, 'tailor.compose', ?, ? WHERE EXISTS (SELECT 1 FROM tailor_drafts WHERE id=?)`)
        .bind(
          newId(),
          c.get('user'),
          id,
          JSON.stringify({
            draftId,
            templateId: draft.templateId,
            templateVersion: draft.templateVersion,
            bullets: draft.bullets.length,
            near: draft.near.length,
            gaps: draft.gaps.length,
          }),
          draftId,
        ),
    ]);
    if ((writes[0]?.meta.changes ?? 0) === 0)
      throw new HttpError(
        409,
        'Posting or evidence changed. Your saved document is unchanged.',
        'POSTING_CHANGED',
      );
    const row = await store.draftById(db, draftId);
    if (!row) throw new HttpError(503, 'the draft was not stored, try again', 'NOT_STORED');
    return c.json(draftView(row));
  })

  /**
   * Interview prep (ADR-028): each stated requirement with the verified facts to talk about, and
   * what to prepare. Read-only, owner only, nothing stored, no model text.
   */
  .get('/jobs/:id/prep', async (c) => {
    const db = c.env.DB;
    const job = await store.loadJob(db, c.req.param('id'));
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const [requirements, bank] = await Promise.all([store.loadRequirements(db, job.id), store.loadBank(db)]);
    return c.json({ company: job.company, title: job.title, ...composePrep(requirements, bank) });
  })

  .get('/jobs/:id/draft', async (c) => {
    const row = await store.currentDraft(c.env.DB, c.req.param('id'));
    if (!row) throw new HttpError(404, 'no cover note for this job yet', 'NOT_FOUND');
    return c.json(draftView(row));
  })

  /**
   * Approves the current draft after re-checking it against D1 (ADR-026 decision 10). A failed
   * check is a 409 that names the fact or check, and the draft stays a draft. Approving is
   * refused once the application is marked sent, and a frozen draft cannot be approved again.
   */
  .post('/jobs/:id/draft/approve', async (c) => {
    const db = c.env.DB;
    const id = c.req.param('id');
    const job = await store.loadJob(db, id);
    if (!job) throw new HttpError(404, 'job not found', 'NOT_FOUND');
    const row = await store.currentDraft(db, id);
    if (!row) throw new HttpError(404, 'no cover note for this job yet', 'NO_DRAFT');
    if (row.status === 'frozen')
      throw new HttpError(409, 'this cover note was sent and is frozen', 'DRAFT_SENT');
    if ((await store.appliedAt(db, id)) !== null) {
      throw new HttpError(
        409,
        'the application is already marked sent; a cover note can no longer be approved',
        'ALREADY_SENT',
      );
    }
    const checked = await store.recheckDraft(db, row);
    if (!checked.ok) throw store.recheckError(checked.failure);
    if (row.status === 'draft') {
      await db.batch([
        db
          .prepare(
            "UPDATE tailor_drafts SET status = 'approved', approved_at = ? WHERE id = ? AND status = 'draft'",
          )
          .bind(nowIso(), row.id),
        auditStatement(db, c.get('user'), 'tailor.approve', id, {
          draftId: row.id,
          templateVersion: row.template_version,
        }),
      ]);
    }
    const fresh = await store.draftById(db, row.id);
    if (!fresh) throw new HttpError(404, 'no cover note for this job yet', 'NO_DRAFT');
    return c.json(draftView(fresh));
  });
