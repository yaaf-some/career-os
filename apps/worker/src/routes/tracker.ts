import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../env';
import { auditStatement } from '../lib/audit';
import { HttpError, jsonBody, newId, nowIso, parseBody } from '../lib/http';
import * as cvStore from '../tailor/cvStore';
import * as store from '../tailor/store';

export const STAGES = ['shortlisted', 'applied', 'recruiter', 'interviewing', 'offer', 'closed'] as const;
export type Stage = (typeof STAGES)[number];

const patchSchema = z.object({
  jobId: z.string().min(1).max(64),
  stage: z.enum(STAGES).optional(),
  nextFollowUpAt: z.string().datetime({ offset: true }).nullable().optional(),
  notes: z.string().max(10_000).optional(),
});

interface TrackerRow {
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  stage: Stage;
  matchScore: number | null;
  nextFollowUpAt: string | null;
  notes: string | null;
  lastActivityAt: string;
}

async function listEntries(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT a.id AS applicationId, a.job_id AS jobId, j.company, j.title, a.stage,
              j.fit_score AS matchScore, a.next_followup_at AS nextFollowUpAt,
              a.notes, a.updated_at AS lastActivityAt
       FROM applications a JOIN jobs j ON j.id = a.job_id
       ORDER BY a.updated_at DESC, a.id`,
    )
    .all<TrackerRow>();
  return {
    entries: results.map((r) => ({
      applicationId: r.applicationId,
      jobId: r.jobId,
      company: r.company,
      title: r.title,
      stage: r.stage,
      matchScore: r.matchScore,
      lastActivityAt: r.lastActivityAt,
      nextFollowUpAt: r.nextFollowUpAt,
      notes: r.notes ?? '',
    })),
  };
}

export const tracker = new Hono<AppBindings>()
  .get('/tracker', async (c) => c.json(await listEntries(c.env.DB)))
  .patch('/tracker', jsonBody(patchSchema), async (c) => {
    const body = await parseBody(c, patchSchema);
    const db = c.env.DB;
    const current = await db
      .prepare('SELECT id, stage, applied_at FROM applications WHERE job_id = ?')
      .bind(body.jobId)
      .first<{ id: string; stage: string; applied_at: string | null }>();
    if (!current) throw new HttpError(404, 'no application for this job; shortlist it first', 'NOT_FOUND');

    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.stage !== undefined) {
      sets.push('stage = ?');
      values.push(body.stage);
      if (body.stage === 'applied' && current.applied_at === null) {
        sets.push('applied_at = ?');
        values.push(nowIso());
      }
      // Shortlisted means decided but not sent, so moving back to it (undoing a send) clears the
      // sent time; a later restore can then remove the untouched application as it should.
      if (body.stage === 'shortlisted') sets.push('applied_at = NULL');
    }
    if (body.nextFollowUpAt !== undefined) {
      sets.push('next_followup_at = ?');
      values.push(body.nextFollowUpAt);
    }
    if (body.notes !== undefined) {
      sets.push('notes = ?');
      values.push(body.notes);
    }
    if (sets.length > 0) {
      sets.push('updated_at = ?');
      values.push(nowIso());
      const statements = [
        db.prepare(`UPDATE applications SET ${sets.join(', ')} WHERE id = ?`).bind(...values, current.id),
        auditStatement(db, c.get('user'), 'application.update', body.jobId, {
          fields: Object.keys(body).filter((k) => k !== 'jobId'),
        }),
      ];
      if (body.stage !== undefined && body.stage !== current.stage) {
        statements.push(
          db
            .prepare('INSERT INTO job_events (id, job_id, kind, from_value, to_value) VALUES (?, ?, ?, ?, ?)')
            .bind(newId(), body.jobId, 'stage', current.stage, body.stage),
        );
      }
      // Marking sent (ADR-026 decision 10): an approved cover note is re-checked against D1 first,
      // and refused (409) if a cited fact changed. On success it is frozen in the same batch.
      if (body.stage === 'applied' && current.stage !== 'applied') {
        const draft = await store.currentDraft(db, body.jobId);
        if (draft?.status === 'approved') {
          const checked = await store.recheckDraft(db, draft);
          if (!checked.ok) throw store.recheckError(checked.failure);
          statements.push(
            db
              .prepare(
                "UPDATE tailor_drafts SET status = 'frozen', frozen_at = ? WHERE id = ? AND status = 'approved'",
              )
              .bind(nowIso(), draft.id),
            auditStatement(db, c.get('user'), 'tailor.freeze', body.jobId, { draftId: draft.id }),
          );
        }
        // The tailored CV (ADR-027) follows the same rule; its refusal names the document.
        const cv = await cvStore.currentCv(db, body.jobId);
        if (cv?.status === 'approved') {
          const checked = await cvStore.recheckCv(db, cv);
          if (!checked.ok) throw store.recheckError(checked.failure, 'cv');
          statements.push(
            db
              .prepare(
                "UPDATE tailor_cv_drafts SET status = 'frozen', frozen_at = ? WHERE id = ? AND status = 'approved'",
              )
              .bind(nowIso(), cv.id),
            auditStatement(db, c.get('user'), 'tailor.cv_freeze', body.jobId, { cvId: cv.id }),
          );
        }
      }
      await db.batch(statements);
    }
    return c.json(await listEntries(db));
  });
