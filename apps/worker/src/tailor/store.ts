import { POSTING_CHANGED } from '../extract/invalidate';
/**
 * Tailoring's D1 side (ADR-026, slice 2). It loads what the pure composer reads, and re-checks a
 * stored draft against the database before it is approved or marked sent. The composer itself
 * stays pure (compose.ts); nothing here calls a model.
 */
import { EXTRACT_ENGINE_VERSION } from '../extract/signals';
import { HttpError } from '../lib/http';
import type { RequirementInput } from '../scoring/adapter';
import { factTags } from '../scoring/run';
import type { FactKind, FactStatus, RoleFamily } from '../scoring/types';
import { briefFromVerified } from './brief';
import { checkDraft, type DraftRecord } from './check';
import { type ComposeInput, cleanPostingField, findBannedPhrase } from './compose';
import { liveRequirements } from './findings';
import { parseTemplate } from './template';
import {
  type CitedBullet,
  COMPANY_CAP,
  DEFAULT_MAX_BULLETS,
  type Draft,
  OWNER_SLOTS,
  type TailorError,
  type TailorFact,
  type TemplateSource,
  TITLE_CAP,
} from './types';

/** The uses a cover note may cite (ADR-026 decision 2: a cover note accepts `cover` or `cv`). */
export const COVER_USES: readonly string[] = ['cover', 'cv'];

/** The composer's record of one draft as stored in `tailor_drafts.record_json`. */
export interface StoredDraft extends Omit<Draft, 'text'> {
  record: DraftRecord;
}

export interface TailorSettings {
  bannedPhrases: string[];
  baselineFactIds: string[];
  maxBullets: number;
}

export interface JobRow {
  id: string;
  company: string;
  title: string;
  roleFamily: string | null;
}

/** One row of `tailor_drafts`, as the routes read it. */
export interface DraftRow {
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

/** Why a stored draft no longer holds: the fact or check that failed, for the 409 body. */
export interface RecheckFailure {
  code: string;
  message: string;
  factId?: string;
  versionId?: string;
  /** The checker's own error code, when the final checker is what failed. */
  check?: string;
}

export type Recheck = { ok: true; draft: StoredDraft } | { ok: false; failure: RecheckFailure };

export const DRAFT_COLUMNS =
  'id, job_id, status, template_id, template_version, template_family, text, record_json, created_at, approved_at, frozen_at';

export const familyOf = (roleFamily: string | null): RoleFamily =>
  roleFamily === 'customer_facing' ? 'customer_facing' : 'platform';

/** A JSON array of strings from a stored column; anything else reads as empty. */
export function stringList(json: string | null | undefined): string[] {
  try {
    const v: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function loadSettings(db: D1Database): Promise<TailorSettings> {
  const row = await db
    .prepare(
      'SELECT banned_phrases_json AS banned, baseline_fact_ids_json AS baseline, max_bullets AS maxBullets FROM tailor_settings WHERE id = 1',
    )
    .first<{ banned: string; baseline: string; maxBullets: number }>();
  if (!row) return { bannedPhrases: [], baselineFactIds: [], maxBullets: DEFAULT_MAX_BULLETS };
  return {
    bannedPhrases: stringList(row.banned),
    baselineFactIds: stringList(row.baseline),
    maxBullets: row.maxBullets,
  };
}

/** The current version of each template family that has one. */
export async function loadTemplates(
  db: D1Database,
): Promise<Partial<Record<'default' | RoleFamily, TemplateSource>>> {
  const { results } = await db
    .prepare('SELECT id, family, version, text FROM tailor_templates_current')
    .all<{ id: string; family: 'default' | RoleFamily; version: number; text: string }>();
  const out: Partial<Record<'default' | RoleFamily, TemplateSource>> = {};
  for (const r of results) out[r.family] = { id: r.id, version: r.version, text: r.text };
  return out;
}

/**
 * The fact bank the strip reads: the current version of each fact that is not retired, the same
 * rows `loadProfile` scores with, so the cover note and the decide card cannot disagree. `id` is
 * the version row's id (facts_current is a view over fact_versions).
 */
export const BANK_QUERY = `SELECT id AS versionId, fact_id AS factId, version, statement, tags_json AS tags,
       kind, status, allowed_uses_json AS uses FROM facts_current WHERE retired = 0 ORDER BY fact_id`;

export interface BankRow {
  versionId: string;
  factId: string;
  version: number;
  statement: string;
  tags: string;
  kind: FactKind;
  status: FactStatus;
  uses: string;
}

export function bankFromRows(results: readonly BankRow[]): TailorFact[] {
  return results.map((r) => ({
    id: r.factId,
    versionId: r.versionId,
    statement: r.statement,
    tags: factTags(r.tags, r.statement),
    kind: r.kind,
    status: r.status,
    allowedUses: stringList(r.uses),
    current: true,
    retired: false,
  }));
}

export async function loadBank(db: D1Database): Promise<TailorFact[]> {
  return bankFromRows((await db.prepare(BANK_QUERY).all<BankRow>()).results);
}

const requirementSignature = `(SELECT json_group_array(json_array(id,level,skill,years,quote,char_offset)) FROM
  (SELECT id,level,skill,years,quote,char_offset FROM job_requirements WHERE job_id=j.id AND engine_version=${EXTRACT_ENGINE_VERSION} ORDER BY id))`;
type SourceSnapshot = {
  text: string | null;
  title: string;
  company: string;
  roleFamily: string | null;
  status: string | null;
  model: string | null;
  extractedAt: string | null;
  requirementSignature: string;
};

/** The job's latest extracted requirements, in the order fit.ts reads them. */
async function loadRequirementEvidence(db: D1Database, jobId: string) {
  const [posting, extracted] = await db.batch([
    db
      .prepare(`SELECT j.jd_text AS text, j.title, j.company, j.role_family AS roleFamily, r.status, r.model,
        r.updated_at AS extractedAt, ${requirementSignature} AS requirementSignature FROM jobs j LEFT JOIN extraction_runs r
      ON r.job_id = j.id AND r.engine_version = ? WHERE j.id = ?`)
      .bind(EXTRACT_ENGINE_VERSION, jobId),
    db
      .prepare(
        `SELECT level, skill, years, quote FROM job_requirements
       WHERE job_id = ? AND engine_version = ? ORDER BY char_offset, id`,
      )
      .bind(jobId, EXTRACT_ENGINE_VERSION),
  ]);
  const raw = posting?.results[0] as SourceSnapshot | undefined;
  const text = raw?.text ?? null;
  const changed = raw?.status !== 'complete' && Boolean(raw?.model?.startsWith(POSTING_CHANGED));
  return {
    text,
    source: raw,
    changed,
    requirements: changed ? [] : liveRequirements(text, (extracted?.results ?? []) as RequirementInput[]),
  };
}

export async function loadRequirements(
  db: D1Database,
  jobId: string,
  requireFresh = false,
): Promise<RequirementInput[]> {
  const evidence = await loadRequirementEvidence(db, jobId);
  if (requireFresh && evidence.changed)
    throw new HttpError(
      409,
      'Posting changed. Read the updated requirements before drafting.',
      'POSTING_CHANGED',
    );
  return evidence.requirements;
}

/** The write guard is built from the exact source/requirements snapshot and the
 * fact versions the deterministic composer actually used. No draft is superseded
 * if a concurrent posting edit or re-extraction has invalidated that snapshot. */
export async function loadComposeEvidence(db: D1Database, job: JobRow, bank: readonly TailorFact[]) {
  const evidence = await loadRequirementEvidence(db, job.id);
  const source = evidence.source;
  if (
    evidence.changed ||
    !source ||
    source.title !== job.title ||
    source.company !== job.company ||
    source.roleFamily !== job.roleFamily
  )
    throw new HttpError(
      409,
      'Posting changed. Read the updated requirements before drafting.',
      'POSTING_CHANGED',
    );
  return {
    requirements: evidence.requirements,
    guard: {
      sql: `EXISTS (SELECT 1 FROM jobs j LEFT JOIN extraction_runs r ON r.job_id=j.id AND r.engine_version=?
        WHERE j.id=? AND j.jd_text IS ? AND j.title IS ? AND j.company IS ? AND j.role_family IS ?
        AND r.status IS ? AND r.model IS ? AND r.updated_at IS ? AND ${requirementSignature} IS ?)
        AND (SELECT json_group_array(json_array(fact_id,id)) FROM
          (SELECT fact_id,id FROM facts_current WHERE retired=0 ORDER BY fact_id)) IS ?`,
      args: [
        EXTRACT_ENGINE_VERSION,
        job.id,
        source.text,
        source.title,
        source.company,
        source.roleFamily,
        source.status,
        source.model,
        source.extractedAt,
        source.requirementSignature,
        JSON.stringify(bank.map((f) => [f.id, f.versionId])),
      ],
    },
  };
}

export async function loadJob(db: D1Database, id: string): Promise<JobRow | null> {
  const row = await db
    .prepare('SELECT id, company, title, role_family AS roleFamily FROM jobs WHERE id = ?')
    .bind(id)
    .first<JobRow>();
  return row ?? null;
}

/** The inputs of one compose. Null when the owner has no default template yet. */
export async function composeInputFor(
  db: D1Database,
  job: JobRow,
  owner: { whyCompany: string; closing: string },
): Promise<(ComposeInput & { guard: { sql: string; args: unknown[] } }) | null> {
  const templates = await loadTemplates(db);
  const dflt = templates.default;
  if (!dflt) return null;
  const settings = await loadSettings(db);
  const bank = await loadBank(db);
  const { requirements, guard } = await loadComposeEvidence(db, job, bank);
  const { point } = briefFromVerified(requirements, bank, COVER_USES);
  // A baseline fact that has since been retired is skipped, not a reason to refuse every compose.
  const inBank = new Set(bank.map((f) => f.id));
  return {
    templates: { ...templates, default: dflt },
    family: familyOf(job.roleFamily),
    citableUses: COVER_USES,
    job: { company: job.company, title: job.title },
    requirements,
    guard,
    bank,
    ...(point ? { lead: { quote: point.quote, factId: point.factId } } : {}),
    baselineFactIds: settings.baselineFactIds.filter((id) => inBank.has(id)),
    owner,
    bannedPhrases: settings.bannedPhrases,
    maxBullets: settings.maxBullets,
  };
}

/**
 * The record the checker reads, rebuilt from the composed draft. It must check against the
 * composed text, or the draft is not stored.
 */
export function recordFor(
  draft: Draft,
  template: TemplateSource,
  job: JobRow,
  owner: { whyCompany: string; closing: string },
): DraftRecord {
  return {
    template: { id: template.id, version: template.version, text: template.text },
    slots: {
      company: cleanPostingField(job.company, COMPANY_CAP) ?? '',
      title: cleanPostingField(job.title, TITLE_CAP) ?? '',
      why_company: owner.whyCompany,
      closing: owner.closing,
    },
    cited: draft.bullets.map((b: CitedBullet) => ({
      factId: b.factId,
      versionId: b.versionId,
      statement: b.statement,
    })),
  };
}

export async function currentDraft(db: D1Database, jobId: string): Promise<DraftRow | null> {
  const row = await db
    .prepare(
      `SELECT ${DRAFT_COLUMNS} FROM tailor_drafts WHERE job_id = ? AND superseded = 0 ORDER BY rowid DESC LIMIT 1`,
    )
    .bind(jobId)
    .first<DraftRow>();
  return row ?? null;
}

export async function draftById(db: D1Database, id: string): Promise<DraftRow | null> {
  const row = await db
    .prepare(`SELECT ${DRAFT_COLUMNS} FROM tailor_drafts WHERE id = ?`)
    .bind(id)
    .first<DraftRow>();
  return row ?? null;
}

/** A 409 that names the fact or check that failed; the draft stays as it was. */
export function recheckError(f: RecheckFailure, document?: 'cv'): HttpError {
  return new HttpError(
    409,
    f.message,
    f.code,
    dropUndefined({ factId: f.factId, versionId: f.versionId, check: f.check, document }),
  );
}

/** A checker or composer refusal as a 422 body: the code, the message, and where it happened. */
export function refusal(e: TailorError): HttpError {
  return new HttpError(
    422,
    e.message,
    e.code,
    dropUndefined({ slot: e.slot, phrase: e.phrase, factId: e.factId, offset: e.offset }),
  );
}

export function dropUndefined(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/** The application's applied time, or null (no application, or not yet sent). */
export async function appliedAt(db: D1Database, jobId: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT applied_at AS appliedAt FROM applications WHERE job_id = ?')
    .bind(jobId)
    .first<{ appliedAt: string | null }>();
  return row?.appliedAt ?? null;
}

export function parseStored(json: string): StoredDraft | null {
  try {
    const v = JSON.parse(json) as StoredDraft | null;
    return v && v.record && v.record.template && Array.isArray(v.record.cited) ? v : null;
  } catch {
    return null;
  }
}

const fail = (code: string, message: string, extra: Partial<RecheckFailure> = {}): Recheck => ({
  ok: false,
  failure: { code, message, ...extra },
});

/**
 * Re-checks a stored draft against D1, not against its own record (ADR-026 decision 10): the
 * template still exists and is unchanged; every owner-typed slot the template uses is filled;
 * each cited fact version is still the fact's current version, verified, not retired, usable
 * for a cover note, and its statement is byte for byte the stored one; and the final checker
 * still traces the stored text to the stored record.
 */
export async function recheckDraft(db: D1Database, row: DraftRow): Promise<Recheck> {
  const stored = parseStored(row.record_json);
  if (!stored) return fail('draft_record_invalid', 'the stored draft record cannot be read');
  const { record } = stored;

  const tpl = await db
    .prepare('SELECT id, version, text FROM tailor_templates WHERE id = ?')
    .bind(row.template_id)
    .first<{ id: string; version: number; text: string }>();
  if (!tpl)
    return fail('template_missing', 'the template this draft was written from is gone; compose again');
  if (
    tpl.version !== record.template.version ||
    tpl.text !== record.template.text ||
    record.template.id !== row.template_id
  ) {
    return fail('template_changed', 'the template this draft was written from has changed; compose again');
  }

  const pieces = parseTemplate(record.template.text);
  if (!pieces.ok)
    return fail('template_invalid', `the template no longer parses: ${pieces.error.message}`, {
      check: pieces.error.code,
    });
  for (const slot of OWNER_SLOTS) {
    const used = pieces.value.some((p) => p.kind === 'slot' && p.slot === slot);
    if (used && (record.slots[slot] ?? '').trim() === '') {
      return fail('owner_input_empty', `${slot} is empty; the owner must write it before approval`, {
        check: 'owner_input_empty',
      });
    }
  }

  const factFailure = await recheckCited(db, record.cited, COVER_USES, 'a cover note');
  if (factFailure) return { ok: false, failure: factFailure };

  const checked = checkDraft(row.text, record);
  if (!checked.ok) return fail('draft_check_failed', checked.error.message, { check: checked.error.code });

  // The owner's banned phrases as they are now, not as they were at compose.
  const phrase = findBannedPhrase(row.text, (await loadSettings(db)).bannedPhrases);
  if (phrase !== null)
    return fail('banned_phrase', `the draft contains the banned phrase "${phrase}"; compose again`, {
      check: 'banned_phrase',
    });
  return { ok: true, draft: stored };
}

/**
 * Each cited fact version against D1: still the fact's current version, not retired, verified,
 * allowed for this document (`uses`), and its statement byte for byte the stored one. The cover
 * note and the CV share it. Null when every citation still holds.
 */
export async function recheckCited(
  db: D1Database,
  cited: readonly { factId: string; versionId: string; statement: string }[],
  uses: readonly string[],
  docName: string,
): Promise<RecheckFailure | null> {
  const f = (code: string, message: string, c: { factId: string; versionId: string }): RecheckFailure => ({
    code,
    message,
    factId: c.factId,
    versionId: c.versionId,
  });
  for (const c of cited) {
    const version = await db
      .prepare(
        'SELECT fact_id AS factId, statement, status, allowed_uses_json AS uses FROM fact_versions WHERE id = ?',
      )
      .bind(c.versionId)
      .first<{ factId: string; statement: string; status: string; uses: string }>();
    if (!version || version.factId !== c.factId) {
      return f(
        'fact_version_missing',
        'a cited fact version is no longer in the fact bank; compose again',
        c,
      );
    }
    const current = await db
      .prepare('SELECT id, retired FROM facts_current WHERE fact_id = ?')
      .bind(c.factId)
      .first<{ id: string; retired: number }>();
    if (!current)
      return f('fact_version_missing', 'a cited fact is no longer in the fact bank; compose again', c);
    if (current.retired === 1) return f('fact_retired', 'a cited fact was retired; compose again', c);
    if (current.id !== c.versionId)
      return f('fact_superseded', 'a cited fact gained a newer version; compose again', c);
    if (version.status !== 'verified')
      return f('fact_not_verified', 'a cited fact is no longer verified; compose again', c);
    if (!stringList(version.uses).some((u) => uses.includes(u))) {
      return f('fact_use_not_allowed', `a cited fact may no longer be used in ${docName}; compose again`, c);
    }
    // Byte for byte: no trimming, no normalising. A statement edited in D1 blocks the draft.
    if (version.statement !== c.statement)
      return f('fact_statement_changed', 'a cited fact statement was edited; compose again', c);
  }
  return null;
}
