/**
 * The tailored CV's D1 side (ADR-027). It loads what the pure CV composer reads and re-checks a
 * stored CV against the database before approval and before the application is marked sent.
 * Nothing here calls a model.
 */
import type { RoleFamily } from '../scoring/types';
import { findBannedPhrase } from './compose';
import { CV_USES, type CvComposeInput, type CvDraft, type CvRecord, type CvSection, checkCv } from './cv';
import {
  familyOf,
  type JobRow,
  loadBank,
  loadComposeEvidence,
  loadSettings,
  type RecheckFailure,
  recheckCited,
  stringList,
} from './store';
import type { TemplateSource } from './types';

/** The CV as stored in `tailor_cv_drafts.record_json`. */
export interface StoredCv extends Omit<CvDraft, 'text'> {
  record: CvRecord;
}

export interface CvRow {
  id: string;
  job_id: string;
  status: 'draft' | 'approved' | 'frozen';
  template_id: string;
  template_version: number;
  template_family: string;
  text: string;
  record_json: string;
  created_at: string;
  approved_at: string | null;
  frozen_at: string | null;
}

export type CvRecheck = { ok: true; cv: StoredCv } | { ok: false; failure: RecheckFailure };

const CV_COLUMNS =
  'id, job_id, status, template_id, template_version, template_family, text, record_json, created_at, approved_at, frozen_at';

/** The owner's sections; anything malformed in the stored JSON reads as no sections. */
export async function loadCvSections(db: D1Database): Promise<CvSection[]> {
  const row = await db
    .prepare('SELECT sections_json AS sections FROM tailor_cv_settings WHERE id = 1')
    .first<{ sections: string }>();
  try {
    const v: unknown = JSON.parse(row?.sections ?? '[]');
    if (!Array.isArray(v)) return [];
    return v.flatMap((s: unknown) => {
      if (!s || typeof s !== 'object') return [];
      const o = s as Record<string, unknown>;
      if (typeof o.key !== 'string' || typeof o.maxBullets !== 'number') return [];
      return [{ key: o.key, maxBullets: o.maxBullets, factIds: stringList(JSON.stringify(o.factIds ?? [])) }];
    });
  } catch {
    return [];
  }
}

export async function loadCvTemplates(
  db: D1Database,
): Promise<Partial<Record<'default' | RoleFamily, TemplateSource>>> {
  const { results } = await db
    .prepare('SELECT id, family, version, text FROM tailor_cv_templates_current')
    .all<{ id: string; family: 'default' | RoleFamily; version: number; text: string }>();
  const out: Partial<Record<'default' | RoleFamily, TemplateSource>> = {};
  for (const r of results) out[r.family] = { id: r.id, version: r.version, text: r.text };
  return out;
}

/**
 * The inputs of one CV compose. Null when there is no default CV template. A section fact that
 * has since been retired is dropped from its section, not a reason to refuse every compose.
 */
export async function cvInputFor(
  db: D1Database,
  job: JobRow,
): Promise<(CvComposeInput & { guard: { sql: string; args: unknown[] } }) | null> {
  const templates = await loadCvTemplates(db);
  const dflt = templates.default;
  if (!dflt) return null;
  const bank = await loadBank(db);
  const inBank = new Set(bank.map((f) => f.id));
  const sections = (await loadCvSections(db)).map((s) => ({
    ...s,
    factIds: s.factIds.filter((id) => inBank.has(id)),
  }));
  const { requirements, guard } = await loadComposeEvidence(db, job, bank);
  return {
    templates: { ...templates, default: dflt },
    family: familyOf(job.roleFamily),
    job: { company: job.company, title: job.title },
    requirements,
    guard,
    bank,
    sections,
    bannedPhrases: (await loadSettings(db)).bannedPhrases,
  };
}

export async function currentCv(db: D1Database, jobId: string): Promise<CvRow | null> {
  const row = await db
    .prepare(
      `SELECT ${CV_COLUMNS} FROM tailor_cv_drafts WHERE job_id = ? AND superseded = 0 ORDER BY rowid DESC LIMIT 1`,
    )
    .bind(jobId)
    .first<CvRow>();
  return row ?? null;
}

export async function cvById(db: D1Database, id: string): Promise<CvRow | null> {
  const row = await db
    .prepare(`SELECT ${CV_COLUMNS} FROM tailor_cv_drafts WHERE id = ?`)
    .bind(id)
    .first<CvRow>();
  return row ?? null;
}

export function parseStoredCv(json: string): StoredCv | null {
  try {
    const v = JSON.parse(json) as StoredCv | null;
    return v && v.record && v.record.template && Array.isArray(v.record.sections) && Array.isArray(v.sections)
      ? v
      : null;
  } catch {
    return null;
  }
}

const fail = (code: string, message: string, extra: Partial<RecheckFailure> = {}): CvRecheck => ({
  ok: false,
  failure: { code, message, ...extra },
});

/**
 * Re-checks a stored CV against D1 (ADR-026 decision 10, ADR-027 decision 6): the template still
 * exists unchanged, each cited fact version still holds for a CV, the checker still traces the
 * stored text, and no banned phrase (as the owner's list is now) is in it.
 */
export async function recheckCv(db: D1Database, row: CvRow): Promise<CvRecheck> {
  const stored = parseStoredCv(row.record_json);
  if (!stored) return fail('draft_record_invalid', 'the stored CV record cannot be read');
  const { record } = stored;

  const tpl = await db
    .prepare('SELECT id, version, text FROM tailor_cv_templates WHERE id = ?')
    .bind(row.template_id)
    .first<{ id: string; version: number; text: string }>();
  if (!tpl) return fail('template_missing', 'the CV template this was written from is gone; compose again');
  if (
    tpl.version !== record.template.version ||
    tpl.text !== record.template.text ||
    record.template.id !== row.template_id
  ) {
    return fail('template_changed', 'the CV template this was written from has changed; compose again');
  }

  const cited = record.sections.flatMap((s) => s.cited);
  const factFailure = await recheckCited(db, cited, CV_USES, 'a CV');
  if (factFailure) return { ok: false, failure: factFailure };

  const checked = checkCv(row.text, record);
  if (!checked.ok) return fail('draft_check_failed', checked.error.message, { check: checked.error.code });

  const phrase = findBannedPhrase(row.text, (await loadSettings(db)).bannedPhrases);
  if (phrase !== null)
    return fail('banned_phrase', `the CV contains the banned phrase "${phrase}"; compose again`, {
      check: 'banned_phrase',
    });
  return { ok: true, cv: stored };
}
