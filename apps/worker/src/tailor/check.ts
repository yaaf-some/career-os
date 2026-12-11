/**
 * The final checker (ADR-026 decision 9). Given a composed text and the record of its pieces,
 * it walks the template and confirms every character is template text, a cited fact's statement,
 * or a slot value, in order. Any text it cannot account for is a refusal. There is no override.
 * Compose runs it and returns nothing that fails.
 */
import { parseTemplate } from './template';
import { BULLET_SEPARATOR, type Result, type Slot, type TailorError, type TemplateSource } from './types';

/** The record of what a draft was built from. The checker trusts none of it beyond this. */
export interface DraftRecord {
  template: TemplateSource;
  /** Every slot except `bullets`, which the checker derives from `cited`. */
  slots: Partial<Record<Exclude<Slot, 'bullets'>, string>>;
  /** One entry per bullet, in order. */
  cited: { factId: string; versionId: string; statement: string }[];
}

/** Line breaks, written as escape text so no literal separator can sit inside the pattern. */
const LINE_BREAKS = /[\r\n\u2028\u2029]/;

/** Why a statement cannot be a bullet, or null. A bullet is one line of non-blank text. */
export function statementProblem(statement: string): 'blank' | 'multi_line' | null {
  if (statement.trim() === '') return 'blank';
  if (LINE_BREAKS.test(statement)) return 'multi_line';
  return null;
}

function fail(error: TailorError): { ok: false; error: TailorError } {
  return { ok: false, error };
}

export function checkDraft(text: string, record: DraftRecord): Result<true> {
  const parsed = parseTemplate(record.template.text);
  if (!parsed.ok) return parsed;

  const seen = new Set<string>();
  for (const c of record.cited) {
    if (seen.has(c.factId)) {
      return fail({ code: 'fact_repeated', message: 'a fact is cited more than once', factId: c.factId });
    }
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

  let at = 0;
  // Consumes `s` at the cursor, or reports the offset where the text stops matching.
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
    if (piece.kind === 'text') {
      const err = take(piece.text);
      if (err) return fail(err);
      continue;
    }
    if (piece.slot === 'bullets') {
      if (record.cited.length === 0)
        return fail({ code: 'slot_empty', message: 'the bullets slot has no bullet', slot: 'bullets' });
      for (const [k, c] of record.cited.entries()) {
        const err = (k > 0 ? take(BULLET_SEPARATOR) : null) ?? take(c.statement);
        if (err) return fail(err);
      }
      continue;
    }
    const value = record.slots[piece.slot];
    if (value === undefined)
      return fail({ code: 'slot_unfilled', message: `slot "${piece.slot}" has no value`, slot: piece.slot });
    if (value.trim() === '')
      return fail({ code: 'slot_empty', message: `slot "${piece.slot}" is empty`, slot: piece.slot });
    const err = take(value);
    if (err) return fail(err);
  }

  if (at !== text.length) {
    return fail({ code: 'untraceable', message: `text after offset ${at} is not accounted for`, offset: at });
  }
  return { ok: true, value: true };
}
