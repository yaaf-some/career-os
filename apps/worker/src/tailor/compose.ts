/**
 * The composer (ADR-026). Pure: same input, same draft.
 *
 * Bullets come from the scoring matcher (`stripWithSupport`, the same code the decide card's
 * strip reads): a covered requirement gets the best citable fact behind it, a stretch is a near
 * item, a missing or unknown requirement is a gap. An owner baseline fills only what is left.
 * Every piece of the text is then checked by `checkDraft`, and a failing draft is never returned.
 */
import { type RequirementInput, stripWithSupport } from '../scoring/adapter';
import { STRENGTH } from '../scoring/parts';
import type { RoleFamily } from '../scoring/types';
import { checkDraft, type DraftRecord, statementProblem } from './check';
import { parseTemplate, type TemplatePiece } from './template';
import {
  BULLET_SEPARATOR,
  type CitedBullet,
  COMPANY_CAP,
  DEFAULT_MAX_BULLETS,
  type Draft,
  type GapItem,
  type Requirement,
  type Result,
  type Slot,
  type TailorError,
  type TailorFact,
  type TemplateSource,
  TITLE_CAP,
  type UnusedItem,
} from './types';

export interface ComposeInput {
  /** `default` is required; a role family's own template wins over it. */
  templates: { default: TemplateSource } & Partial<Record<RoleFamily, TemplateSource>>;
  /** The posting's role family (PostingFacts.family). */
  family: RoleFamily;
  /** The document kind mapped to allowed uses, e.g. ['cover', 'cv']: a fact is citable when its uses intersect. */
  citableUses: readonly string[];
  job: { company: string; title: string };
  requirements: readonly RequirementInput[];
  /** The fact bank the strip reads (current, unretired facts). */
  bank: readonly TailorFact[];
  /** Owner-ordered baseline facts that fill the bullets left over after the job's matches. */
  baselineFactIds?: readonly string[];
  owner: { whyCompany?: string; closing?: string };
  /** The job page's fit (`brief.ts`): its fact opens the bullets, as the answer to its quote. */
  lead?: { quote: string; factId: string };
  /** Owner-supplied; matched case-insensitively anywhere in the final text. */
  bannedPhrases: readonly string[];
  maxBullets?: number;
}

const fail = (error: TailorError): { ok: false; error: TailorError } => ({ ok: false, error });

/*
 * Character classes are built from escape text, not from literal characters, so that no
 * invisible or line-separator character can end up inside a regex literal.
 */
const INVISIBLE_AND_BIDI = /[\u200B-\u200D\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control-character strip
const CONTROL_AND_LINE_BREAKS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;
const MARKUP = /[<>`*_[\]#|{}\\~]/g;

/**
 * Untrusted posting text (company, title) made safe for a slot: zero-width and bidi characters are
 * removed, control characters and line breaks become spaces, markup characters are dropped,
 * whitespace is collapsed, and the result is capped (by code point). Null when nothing is left.
 */
export function cleanPostingField(value: string, cap: number): string | null {
  let s = value
    .replace(INVISIBLE_AND_BIDI, '')
    .replace(CONTROL_AND_LINE_BREAKS, ' ')
    .replace(MARKUP, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(s);
  if (chars.length > cap) s = chars.slice(0, cap).join('').trim();
  return s === '' ? null : s;
}

/** Why a fact may not be cited for these uses, or null when it may (ADR-026 decision 2). */
export function citableReason(f: TailorFact, citableUses: readonly string[]): string | null {
  if (!f.current) return 'not_current';
  if (f.retired) return 'retired';
  if (f.status !== 'verified') return 'not_verified';
  if (!f.allowedUses.some((u) => citableUses.includes(u))) return 'use_not_allowed';
  if (statementProblem(f.statement) !== null) return 'statement_invalid';
  return null;
}

const normPhrase = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The first banned phrase the text contains (case and spacing ignored), or null. Compose runs
 * it, and so do approval and marking sent, so a phrase banned after a draft was composed still
 * stops it (ADR-026 decision 8).
 */
export function findBannedPhrase(text: string, phrases: readonly string[]): string | null {
  const lowered = text.toLowerCase().replace(/\s+/g, ' ');
  for (const raw of phrases) {
    const norm = normPhrase(raw);
    if (norm !== '' && lowered.includes(norm)) return raw;
  }
  return null;
}

/** Strongest first, then most tags shared with the requirement, then id: deterministic. */
export function pickBest(free: readonly TailorFact[], itemTags: readonly string[]): TailorFact {
  const overlap = (f: TailorFact) => f.tags.filter((t) => itemTags.includes(t)).length;
  return [...free].sort(
    (a, b) =>
      STRENGTH[b.kind] - STRENGTH[a.kind] ||
      overlap(b) - overlap(a) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0]!;
}

export function compose(input: ComposeInput): Result<Draft> {
  const max = input.maxBullets ?? DEFAULT_MAX_BULLETS;
  if (!Number.isInteger(max) || max < 1 || max > 12)
    return fail({ code: 'option_invalid', message: 'maxBullets must be an integer from 1 to 12' });
  if (input.citableUses.length === 0 || input.citableUses.some((u) => u.trim() === '')) {
    return fail({ code: 'option_invalid', message: 'citableUses must name at least one use' });
  }

  const banned: { raw: string; norm: string }[] = [];
  for (const raw of input.bannedPhrases) {
    const norm = normPhrase(raw);
    if (norm === '') return fail({ code: 'banned_phrase_invalid', message: 'a banned phrase is blank' });
    banned.push({ raw, norm });
  }

  // Every template is checked, not only the one used: a malformed template is never kept.
  for (const t of [input.templates.default, input.templates.platform, input.templates.customer_facing]) {
    if (t === undefined) continue;
    const parsed = parseTemplate(t.text);
    if (!parsed.ok) return parsed;
  }
  const templateFamily: RoleFamily | 'default' = input.templates[input.family] ? input.family : 'default';
  const template = input.templates[templateFamily]!;
  const pieces = parseTemplate(template.text);
  if (!pieces.ok) return pieces;

  for (const [slot, value] of [
    ['why_company', input.owner.whyCompany],
    ['closing', input.owner.closing],
  ] as const) {
    if (value !== undefined && value.trim() === '') {
      return fail({ code: 'owner_input_empty', message: `${slot} is blank; the owner must write it`, slot });
    }
  }

  const company = cleanPostingField(input.job.company, COMPANY_CAP);
  if (company === null)
    return fail({ code: 'posting_field_empty', message: 'company is empty after cleaning', slot: 'company' });
  const title = cleanPostingField(input.job.title, TITLE_CAP);
  if (title === null)
    return fail({ code: 'posting_field_empty', message: 'title is empty after cleaning', slot: 'title' });

  const byId = new Map<string, TailorFact>();
  for (const f of input.bank) byId.set(f.id, f);
  for (const id of input.baselineFactIds ?? []) {
    if (!byId.has(id))
      return fail({
        code: 'baseline_unknown_fact',
        message: 'a baseline fact is not in the bank',
        factId: id,
      });
  }

  // Job matches: must before nice, then posting order.
  const items = stripWithSupport(input.requirements, input.bank);
  const leads = (i: number) => items[i]!.quote === input.lead?.quote;
  const order = items
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Number(leads(b)) - Number(leads(a)) ||
        (items[a]!.level === items[b]!.level ? a - b : items[a]!.level === 'must' ? -1 : 1),
    );

  const bullets: CitedBullet[] = [];
  const cited = new Set<string>();
  const gaps: GapItem[] = [];
  const near: Requirement[] = [];
  const unused: UnusedItem[] = [];

  for (const idx of order) {
    const it = items[idx]!;
    const req: Requirement = { skill: it.skill, level: it.level, quote: it.quote };
    if (it.coverage === 'missing' || it.coverage === 'unknown') {
      gaps.push({ ...req, reason: it.coverage, reasons: [] });
      continue;
    }
    if (it.coverage === 'stretch') {
      near.push(req);
      continue;
    }
    const reasons: string[] = [];
    const usable: TailorFact[] = [];
    for (const f of it.support) {
      const why = citableReason(f, input.citableUses);
      if (why === null) usable.push(f);
      else reasons.push(`${f.id}: ${why}`);
    }
    if (usable.length === 0) {
      gaps.push({ ...req, reason: 'no_citable_fact', reasons });
      continue;
    }
    const free = usable.filter((f) => !cited.has(f.id));
    if (free.length === 0) {
      unused.push({ ...req, reason: 'fact_already_cited' });
      continue;
    }
    if (bullets.length >= max) {
      unused.push({ ...req, reason: 'over_limit' });
      continue;
    }
    const best = (leads(idx) && free.find((f) => f.id === input.lead?.factId)) || pickBest(free, it.tags);
    cited.add(best.id);
    bullets.push({ factId: best.id, versionId: best.versionId, statement: best.statement, answers: req });
  }

  // The owner's baseline, in its order, only for the room the job did not fill.
  for (const id of input.baselineFactIds ?? []) {
    if (bullets.length >= max) break;
    const f = byId.get(id)!;
    if (cited.has(f.id) || citableReason(f, input.citableUses) !== null) continue;
    cited.add(f.id);
    bullets.push({ factId: f.id, versionId: f.versionId, statement: f.statement, answers: null });
  }

  const values: Partial<Record<Slot, string>> = {
    company,
    title,
    bullets: bullets.map((b) => b.statement).join(BULLET_SEPARATOR),
  };
  if (input.owner.whyCompany !== undefined) values.why_company = input.owner.whyCompany;
  if (input.owner.closing !== undefined) values.closing = input.owner.closing;

  let text = '';
  for (const piece of pieces.value as TemplatePiece[]) {
    if (piece.kind === 'text') {
      text += piece.text;
      continue;
    }
    const value = values[piece.slot];
    if (value === undefined)
      return fail({ code: 'slot_unfilled', message: `slot "${piece.slot}" has no value`, slot: piece.slot });
    if (value.trim() === '')
      return fail({ code: 'slot_empty', message: `slot "${piece.slot}" is empty`, slot: piece.slot });
    text += value;
  }

  const hit = findBannedPhrase(
    text,
    banned.map((b) => b.raw),
  );
  if (hit !== null)
    return fail({
      code: 'banned_phrase',
      message: `the draft contains the banned phrase "${hit}"`,
      phrase: hit,
    });

  const record: DraftRecord = {
    template: { id: template.id, version: template.version, text: template.text },
    slots: {
      company,
      title,
      ...(input.owner.whyCompany !== undefined ? { why_company: input.owner.whyCompany } : {}),
      ...(input.owner.closing !== undefined ? { closing: input.owner.closing } : {}),
    },
    cited: bullets.map((b) => ({ factId: b.factId, versionId: b.versionId, statement: b.statement })),
  };
  const checked = checkDraft(text, record);
  if (!checked.ok) return checked;

  return {
    ok: true,
    value: {
      templateId: template.id,
      templateVersion: template.version,
      templateFamily,
      text,
      bullets,
      near,
      gaps,
      unused,
    },
  };
}
