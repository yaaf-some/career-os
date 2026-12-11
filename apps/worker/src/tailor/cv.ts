/**
 * The tailored CV (ADR-027, on ADR-026's rules). Pure: no D1, no clock, no model.
 *
 * A CV is the owner's template with named sections. The owner puts each fact they want on a CV
 * into one section (a role, "Selected work", and so on), in their order. For a job, code fills
 * each section with the facts that answer the job's covered requirements first, then with the
 * section's own facts in the owner's order, up to the section's limit. Every bullet is one fact
 * statement, byte for byte; everything else is template text or a cleaned posting field.
 * `checkCv` walks the text back to its record, and a CV that fails is never returned.
 */
import { type RequirementInput, stripWithSupport } from '../scoring/adapter';
import type { RoleFamily } from '../scoring/types';
import { statementProblem } from './check';
import { citableReason, cleanPostingField, findBannedPhrase, pickBest } from './compose';
import {
  BULLET_SEPARATOR,
  type CitedBullet,
  COMPANY_CAP,
  type GapItem,
  type Requirement,
  type Result,
  type TailorError,
  type TailorFact,
  type TemplateSource,
  TITLE_CAP,
} from './types';

/** A CV cites only facts whose allowed uses include `cv` (ADR-027). */
export const CV_USES: readonly string[] = ['cv'];
export const CV_MAX_SECTIONS = 12;
export const CV_MAX_SECTION_FACTS = 50;
/** A section key: lower case, starts with a letter, at most 32 characters. */
export const CV_SECTION_KEY = /^[a-z][a-z0-9_]{0,31}$/;

/** One owner-defined section: the facts that may go in it, in the owner's order, and its limit. */
export interface CvSection {
  key: string;
  factIds: string[];
  maxBullets: number;
}

export type CvTemplatePiece =
  | { kind: 'text'; text: string }
  | { kind: 'slot'; slot: 'company' | 'title' }
  | { kind: 'section'; key: string };

export interface CvUnusedItem extends Requirement {
  /**
   * A covered requirement with a citable fact that got no bullet: every such fact is in no
   * section of the template (`not_in_cv`), already cited (`fact_already_cited`), or its section
   * is full (`over_limit`).
   */
  reason: 'not_in_cv' | 'fact_already_cited' | 'over_limit';
}

export interface CvSectionDraft {
  key: string;
  /** Job matches first (`answers` set), then the owner's own order (`answers` null). */
  bullets: CitedBullet[];
}

export interface CvDraft {
  templateId: string;
  templateVersion: number;
  templateFamily: RoleFamily | 'default';
  text: string;
  sections: CvSectionDraft[];
  near: Requirement[];
  gaps: GapItem[];
  unused: CvUnusedItem[];
}

/** What a CV was built from. The checker trusts none of it beyond this. */
export interface CvRecord {
  template: TemplateSource;
  slots: { company?: string; title?: string };
  sections: { key: string; cited: { factId: string; versionId: string; statement: string }[] }[];
}

export interface CvComposeInput {
  /** `default` is required; a role family's own template wins over it. */
  templates: { default: TemplateSource } & Partial<Record<RoleFamily, TemplateSource>>;
  family: RoleFamily;
  job: { company: string; title: string };
  requirements: readonly RequirementInput[];
  /** The fact bank the strip reads (current, unretired facts). */
  bank: readonly TailorFact[];
  sections: readonly CvSection[];
  bannedPhrases: readonly string[];
}

const fail = (error: TailorError): { ok: false; error: TailorError } => ({ ok: false, error });

const SLOT_AT_START = /^\{\{([a-z_]+)(?::([a-z0-9_]*))?\}\}/;

/**
 * The CV template grammar: text, `{{company}}`, `{{title}}` and `{{section:key}}`. Nothing else
 * that starts `{{` is allowed. At least one section; each section key at most once.
 */
export function parseCvTemplate(text: string): Result<CvTemplatePiece[]> {
  if (text.trim() === '') return fail({ code: 'template_empty', message: 'template is empty' });
  const pieces: CvTemplatePiece[] = [];
  const keys = new Set<string>();
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('{{', i);
    if (at === -1) {
      pieces.push({ kind: 'text', text: text.slice(i) });
      break;
    }
    if (at > i) pieces.push({ kind: 'text', text: text.slice(i, at) });
    const m = SLOT_AT_START.exec(text.slice(at));
    if (!m)
      return fail({
        code: 'template_malformed_slot',
        message: `"{{" at offset ${at} does not form a slot`,
        offset: at,
      });
    const name = m[1]!;
    const key = m[2];
    if (name === 'section') {
      if (key === undefined || !CV_SECTION_KEY.test(key)) {
        return fail({
          code: 'template_malformed_slot',
          message: `a section slot at offset ${at} needs a key such as {{section:experience}}`,
          offset: at,
        });
      }
      if (keys.has(key))
        return fail({
          code: 'template_section_slot',
          message: `the section "${key}" appears twice`,
          slot: `section:${key}`,
        });
      keys.add(key);
      pieces.push({ kind: 'section', key });
    } else if ((name === 'company' || name === 'title') && key === undefined) {
      pieces.push({ kind: 'slot', slot: name });
    } else {
      return fail({
        code: 'template_unknown_slot',
        message: `"${m[0]}" is not a CV slot`,
        slot: key === undefined ? name : `${name}:${key}`,
      });
    }
    i = at + m[0].length;
  }
  if (keys.size === 0) {
    return fail({
      code: 'template_section_slot',
      message: 'a CV template needs at least one {{section:key}} slot',
      slot: 'section',
    });
  }
  return { ok: true, value: pieces };
}

/** Checks the owner's sections: keys, limits, and that no fact sits in two sections. */
export function sectionsProblem(sections: readonly CvSection[]): TailorError | null {
  if (sections.length > CV_MAX_SECTIONS)
    return { code: 'section_invalid', message: `at most ${CV_MAX_SECTIONS} sections` };
  const keys = new Set<string>();
  const facts = new Set<string>();
  for (const s of sections) {
    if (!CV_SECTION_KEY.test(s.key))
      return {
        code: 'section_invalid',
        message: `"${s.key}" is not a section key`,
        slot: `section:${s.key}`,
      };
    if (keys.has(s.key))
      return {
        code: 'section_invalid',
        message: `the section "${s.key}" is listed twice`,
        slot: `section:${s.key}`,
      };
    keys.add(s.key);
    if (!Number.isInteger(s.maxBullets) || s.maxBullets < 1 || s.maxBullets > 12) {
      return {
        code: 'section_invalid',
        message: `the section "${s.key}" needs a limit from 1 to 12`,
        slot: `section:${s.key}`,
      };
    }
    if (s.factIds.length > CV_MAX_SECTION_FACTS) {
      return {
        code: 'section_invalid',
        message: `the section "${s.key}" lists more than ${CV_MAX_SECTION_FACTS} facts`,
        slot: `section:${s.key}`,
      };
    }
    for (const id of s.factIds) {
      if (facts.has(id))
        return {
          code: 'section_fact_repeated',
          message: 'a fact is in more than one section, or twice in one',
          factId: id,
          slot: `section:${s.key}`,
        };
      facts.add(id);
    }
  }
  return null;
}

export function composeCv(input: CvComposeInput): Result<CvDraft> {
  const problem = sectionsProblem(input.sections);
  if (problem) return fail(problem);

  const phrases: string[] = [];
  for (const raw of input.bannedPhrases) {
    if (raw.trim() === '')
      return fail({ code: 'banned_phrase_invalid', message: 'a banned phrase is blank' });
    phrases.push(raw);
  }

  for (const t of [input.templates.default, input.templates.platform, input.templates.customer_facing]) {
    if (t === undefined) continue;
    const parsed = parseCvTemplate(t.text);
    if (!parsed.ok) return parsed;
  }
  const templateFamily: RoleFamily | 'default' = input.templates[input.family] ? input.family : 'default';
  const template = input.templates[templateFamily]!;
  const pieces = parseCvTemplate(template.text);
  if (!pieces.ok) return pieces;

  const byKey = new Map(input.sections.map((s) => [s.key, s]));
  const active: CvSection[] = [];
  for (const p of pieces.value) {
    if (p.kind !== 'section') continue;
    const s = byKey.get(p.key);
    if (!s)
      return fail({
        code: 'template_unknown_section',
        message: `the template names the section "${p.key}", which has no facts set up`,
        slot: `section:${p.key}`,
      });
    active.push(s);
  }

  const company = cleanPostingField(input.job.company, COMPANY_CAP);
  if (company === null)
    return fail({ code: 'posting_field_empty', message: 'company is empty after cleaning', slot: 'company' });
  const title = cleanPostingField(input.job.title, TITLE_CAP);
  if (title === null)
    return fail({ code: 'posting_field_empty', message: 'title is empty after cleaning', slot: 'title' });

  const bankById = new Map<string, TailorFact>();
  for (const f of input.bank) bankById.set(f.id, f);
  const sectionOf = new Map<string, string>();
  for (const s of active) {
    for (const id of s.factIds) {
      if (!bankById.has(id))
        return fail({
          code: 'section_unknown_fact',
          message: 'a section names a fact that is not in the bank',
          factId: id,
          slot: `section:${s.key}`,
        });
      sectionOf.set(id, s.key);
    }
  }

  const placed = new Map<string, CitedBullet[]>(active.map((s) => [s.key, []]));
  const room = (key: string) => placed.get(key)!.length < byKey.get(key)!.maxBullets;
  const cited = new Set<string>();
  const near: Requirement[] = [];
  const gaps: GapItem[] = [];
  const unused: CvUnusedItem[] = [];

  // Job matches: must before nice, then posting order (the cover note's order).
  const items = stripWithSupport(input.requirements, input.bank);
  const order = items
    .map((_, i) => i)
    .sort((a, b) => (items[a]!.level === items[b]!.level ? a - b : items[a]!.level === 'must' ? -1 : 1));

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
      const why = citableReason(f, CV_USES);
      if (why === null) usable.push(f);
      else reasons.push(`${f.id}: ${why}`);
    }
    if (usable.length === 0) {
      gaps.push({ ...req, reason: 'no_citable_fact', reasons });
      continue;
    }
    const onCv = usable.filter((f) => sectionOf.has(f.id));
    if (onCv.length === 0) {
      unused.push({ ...req, reason: 'not_in_cv' });
      continue;
    }
    const free = onCv.filter((f) => !cited.has(f.id));
    if (free.length === 0) {
      unused.push({ ...req, reason: 'fact_already_cited' });
      continue;
    }
    const fits = free.filter((f) => room(sectionOf.get(f.id)!));
    if (fits.length === 0) {
      unused.push({ ...req, reason: 'over_limit' });
      continue;
    }
    const best = pickBest(fits, it.tags);
    cited.add(best.id);
    placed
      .get(sectionOf.get(best.id)!)!
      .push({ factId: best.id, versionId: best.versionId, statement: best.statement, answers: req });
  }

  // Each section's own facts, in the owner's order, fill what the job left.
  for (const s of active) {
    for (const id of s.factIds) {
      if (!room(s.key)) break;
      const f = bankById.get(id)!;
      if (cited.has(f.id) || citableReason(f, CV_USES) !== null) continue;
      cited.add(f.id);
      placed
        .get(s.key)!
        .push({ factId: f.id, versionId: f.versionId, statement: f.statement, answers: null });
    }
    if (placed.get(s.key)!.length === 0) {
      return fail({
        code: 'section_empty',
        message: `the section "${s.key}" has no fact that a CV may cite`,
        slot: `section:${s.key}`,
      });
    }
  }

  let text = '';
  for (const piece of pieces.value) {
    if (piece.kind === 'text') text += piece.text;
    else if (piece.kind === 'slot') text += piece.slot === 'company' ? company : title;
    else
      text += placed
        .get(piece.key)!
        .map((b) => b.statement)
        .join(BULLET_SEPARATOR);
  }

  const hit = findBannedPhrase(text, phrases);
  if (hit !== null)
    return fail({
      code: 'banned_phrase',
      message: `the CV contains the banned phrase "${hit}"`,
      phrase: hit,
    });

  const sections: CvSectionDraft[] = active.map((s) => ({ key: s.key, bullets: placed.get(s.key)! }));
  const checked = checkCv(text, cvRecordFor(template, { company, title }, sections));
  if (!checked.ok) return checked;

  return {
    ok: true,
    value: {
      templateId: template.id,
      templateVersion: template.version,
      templateFamily,
      text,
      sections,
      near,
      gaps,
      unused,
    },
  };
}

/** The record the checker reads, from the template, the cleaned slots and the placed bullets. */
export function cvRecordFor(
  template: TemplateSource,
  slots: { company: string; title: string },
  sections: readonly CvSectionDraft[],
): CvRecord {
  return {
    template: { id: template.id, version: template.version, text: template.text },
    slots: { company: slots.company, title: slots.title },
    sections: sections.map((s) => ({
      key: s.key,
      cited: s.bullets.map((b) => ({ factId: b.factId, versionId: b.versionId, statement: b.statement })),
    })),
  };
}

/**
 * The final checker for a CV (ADR-026 decision 9). It walks the template and confirms every
 * character is template text, a cited statement in its section, or a slot value. No override.
 */
export function checkCv(text: string, record: CvRecord): Result<true> {
  const parsed = parseCvTemplate(record.template.text);
  if (!parsed.ok) return parsed;

  const templateKeys = parsed.value
    .filter((p): p is { kind: 'section'; key: string } => p.kind === 'section')
    .map((p) => p.key);
  const recordKeys = record.sections.map((s) => s.key);
  if (templateKeys.length !== recordKeys.length || templateKeys.some((k, i) => recordKeys[i] !== k)) {
    return fail({ code: 'untraceable', message: 'the record’s sections do not match the template’s' });
  }

  const seen = new Set<string>();
  for (const s of record.sections) {
    if (s.cited.length === 0)
      return fail({
        code: 'section_empty',
        message: `the section "${s.key}" has no bullet`,
        slot: `section:${s.key}`,
      });
    for (const c of s.cited) {
      if (seen.has(c.factId))
        return fail({ code: 'fact_repeated', message: 'a fact is cited more than once', factId: c.factId });
      seen.add(c.factId);
      const problem = statementProblem(c.statement);
      if (problem !== null) {
        return fail({
          code: 'fact_statement_invalid',
          message: `a cited statement is ${problem === 'blank' ? 'blank' : 'multi-line'}`,
          factId: c.factId,
        });
      }
    }
  }

  let at = 0;
  const take = (s: string): TailorError | null => {
    if (!text.startsWith(s, at)) {
      return {
        code: 'untraceable',
        message: `text at offset ${at} is not template text, a cited statement or a slot value`,
        offset: at,
      };
    }
    at += s.length;
    return null;
  };

  for (const piece of parsed.value) {
    let err: TailorError | null = null;
    if (piece.kind === 'text') err = take(piece.text);
    else if (piece.kind === 'slot') {
      const value = record.slots[piece.slot];
      if (value === undefined)
        return fail({
          code: 'slot_unfilled',
          message: `slot "${piece.slot}" has no value`,
          slot: piece.slot,
        });
      if (value.trim() === '')
        return fail({ code: 'slot_empty', message: `slot "${piece.slot}" is empty`, slot: piece.slot });
      err = take(value);
    } else {
      const section = record.sections.find((s) => s.key === piece.key)!;
      for (const [k, c] of section.cited.entries()) {
        err = (k > 0 ? take(BULLET_SEPARATOR) : null) ?? take(c.statement);
        if (err) break;
      }
    }
    if (err) return fail(err);
  }

  if (at !== text.length)
    return fail({ code: 'untraceable', message: `text after offset ${at} is not accounted for`, offset: at });
  return { ok: true, value: true };
}
