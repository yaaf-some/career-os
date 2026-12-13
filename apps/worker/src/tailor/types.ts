/**
 * Tailoring types (ADR-026). The composer is pure: no D1, no clock, no model. Every piece of
 * a draft is template text, one fact's statement copied byte for byte, or a slot value.
 */
import type { Fact, RoleFamily } from '../scoring/types';

/** A fact as the composer reads it: the scoring fields plus the statement and its version. */
export interface TailorFact extends Fact {
  /** The fact_versions row this statement was read from. */
  versionId: string;
  /** The owner's words, copied into a bullet byte for byte. */
  statement: string;
  /** True only for the newest version of the fact. */
  current: boolean;
  retired: boolean;
}

/** The fixed slot list. Anything else in a template is an error. */
export const SLOTS = ['company', 'title', 'bullets', 'why_company', 'closing'] as const;
export type Slot = (typeof SLOTS)[number];

/** Owner-typed slots: never filled by code, refused when empty. */
export const OWNER_SLOTS = ['why_company', 'closing'] as const;

/**
 * Joins bullets inside the `bullets` slot. Every bullet after the first starts its own "- " line;
 * the template supplies the first "- " before `{{bullets}}`, so every bullet line is "- " + statement.
 */
export const BULLET_SEPARATOR = '\n- ';
export const DEFAULT_MAX_BULLETS = 4;
export const COMPANY_CAP = 80;
export const TITLE_CAP = 120;

export interface TemplateSource {
  id: string;
  version: number;
  text: string;
}

export type TailorErrorCode =
  | 'option_invalid'
  | 'template_empty'
  | 'template_malformed_slot'
  | 'template_unknown_slot'
  | 'template_bullets_slot'
  | 'owner_input_empty'
  | 'posting_field_empty'
  | 'slot_unfilled'
  | 'slot_empty'
  | 'banned_phrase_invalid'
  | 'banned_phrase'
  | 'baseline_unknown_fact'
  | 'fact_repeated'
  | 'fact_statement_invalid'
  | 'untraceable'
  // The tailored CV (ADR-027).
  | 'template_section_slot'
  | 'template_unknown_section'
  | 'section_invalid'
  | 'section_fact_repeated'
  | 'section_unknown_fact'
  | 'section_empty';

export interface TailorError {
  code: TailorErrorCode;
  message: string;
  slot?: string;
  phrase?: string;
  factId?: string;
  offset?: number;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: TailorError };

/** A stated requirement, as extraction holds it. Quotes are posting text: data, never shown as prose. */
export interface Requirement {
  skill: string;
  level: 'must' | 'nice';
  quote: string;
}

export interface CitedBullet {
  factId: string;
  versionId: string;
  statement: string;
  /** The requirement this bullet answers; null for an owner baseline bullet. */
  answers: Requirement | null;
}

export interface GapItem extends Requirement {
  reason: 'missing' | 'unknown' | 'no_citable_fact';
  /** Why each supporting fact could not be cited ("fact id: reason"). */
  reasons: string[];
}

export interface UnusedItem extends Requirement {
  /** A covered requirement that got no bullet: the bullet limit, or every fact already cited. */
  reason: 'over_limit' | 'fact_already_cited';
}

export interface Draft {
  templateId: string;
  templateVersion: number;
  /** Which template was used: the role family's own, or the default. */
  templateFamily: RoleFamily | 'default';
  text: string;
  bullets: CitedBullet[];
  near: Requirement[];
  gaps: GapItem[];
  unused: UnusedItem[];
}
