import { ApiError } from '@/api/request';

/**
 * Plain words for each refusal code the Worker sends for a cover note (docs/runbooks/tailoring.md,
 * section 4). A code not listed here shows the Worker's own message, so nothing is hidden.
 */
/** The one line the send card shows while the owner has no default template. */
export const TEMPLATE_LINE = 'The cover note needs a template. Add a template first.';

const WORDS = new Map<string, string>([
  ['TEMPLATE_MISSING', TEMPLATE_LINE],
  ['DRAFT_SENT', 'This application was marked sent, so its cover note is kept as sent.'],
  ['ALREADY_SENT', 'The application is already marked sent, so the note cannot be approved now.'],
  ['NO_DRAFT', 'There is no cover note yet. Write the note first.'],
  ['owner_input_empty', 'A paragraph is blank. Write it, then write the note again.'],
  [
    'banned_phrase',
    'The note has a phrase you banned. Change the fact or the template that carries it, then write the note again.',
  ],
  [
    'slot_empty',
    'The template cannot be filled: a slot is empty. Fix the template, then write the note again.',
  ],
  [
    'slot_unfilled',
    'The template cannot be filled: a slot has no value. Fix the template, then write the note again.',
  ],
  [
    'posting_field_empty',
    'The job has no usable company or title once cleaned. Fix the job, then write the note again.',
  ],
  ['option_invalid', 'The note settings are not valid. Check them, then write the note again.'],
  ['template_missing', 'The template this note was written from is gone. Write the note again.'],
  ['template_changed', 'The template changed after this note was written. Write the note again.'],
  ['fact_superseded', 'A fact in the note has a newer version. Write the note again.'],
  ['fact_retired', 'A fact in the note was retired. Write the note again.'],
  [
    'fact_not_verified',
    'A fact in the note is no longer verified. Fix it in your facts, then write the note again.',
  ],
  [
    'fact_use_not_allowed',
    'A fact in the note is no longer allowed in a cover note. Fix it in your facts, then write the note again.',
  ],
  ['fact_statement_changed', "A fact's wording changed after this note was written. Write the note again."],
  [
    'draft_check_failed',
    'The note no longer matches its record, so do not approve it. Write the note again.',
  ],
]);

const TEMPLATE_WORDS = 'The template cannot make a note yet. Fix it, then write the note again.';

/** The one line the CV shows while the owner has no default CV template. */
export const CV_TEMPLATE_LINE = 'The tailored CV needs a CV template. Add one in You, Tailored CV.';

/** Plain words for each refusal code the Worker sends for a tailored CV (docs/runbooks/tailoring.md, section 6). */
const CV_WORDS = new Map<string, string>([
  ['TEMPLATE_MISSING', CV_TEMPLATE_LINE],
  ['DRAFT_SENT', 'This application was marked sent, so its CV is kept as sent.'],
  ['ALREADY_SENT', 'The application is already marked sent, so the CV cannot be approved now.'],
  ['NO_DRAFT', 'There is no CV yet. Write the CV first.'],
  [
    'template_unknown_section',
    'The CV template names a section you have not set up. Add it in You, Tailored CV, then write the CV again.',
  ],
  [
    'section_empty',
    'A section of your CV has no fact it can use. Add a verified fact allowed on a CV to it, then write the CV again.',
  ],
  [
    'section_unknown_fact',
    'A section lists a fact that is no longer in your facts. Fix the sections, then write the CV again.',
  ],
  ['section_fact_repeated', 'A fact is in more than one section. Fix the sections, then write the CV again.'],
  ['section_invalid', 'A section is not valid. Fix the sections, then write the CV again.'],
  [
    'banned_phrase',
    'The CV has a phrase you banned. Change the fact or the template that carries it, then write the CV again.',
  ],
  [
    'posting_field_empty',
    'The job has no usable company or title once cleaned. Fix the job, then write the CV again.',
  ],
  ['template_missing', 'The CV template this was written from is gone. Write the CV again.'],
  ['template_changed', 'The CV template changed after this CV was written. Write the CV again.'],
  ['fact_superseded', 'A fact in the CV has a newer version. Write the CV again.'],
  ['fact_retired', 'A fact in the CV was retired. Write the CV again.'],
  [
    'fact_not_verified',
    'A fact in the CV is no longer verified. Fix it in your facts, then write the CV again.',
  ],
  [
    'fact_use_not_allowed',
    'A fact in the CV is no longer allowed on a CV. Fix it in your facts, then write the CV again.',
  ],
  ['fact_statement_changed', "A fact's wording changed after this CV was written. Write the CV again."],
  ['draft_check_failed', 'The CV no longer matches its record, so do not approve it. Write the CV again.'],
]);

/** The line to show for an error from a CV call: plain words for a known code, else the message. */
export function cvRefusalLine(e: unknown): string {
  if (e instanceof ApiError && e.code !== null) {
    const words = CV_WORDS.get(e.code);
    if (words) return words;
    if (e.code.startsWith('template_'))
      return 'The CV template cannot make a CV yet. Fix it, then write the CV again.';
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

/**
 * The line to show for an error from a cover-note call: plain words for a known code, else the
 * message. A refusal at Mark sent that names the CV (`document: 'cv'`) gets the CV's words.
 */
export function refusalLine(e: unknown): string {
  if (e instanceof ApiError && e.details.document === 'cv') return cvRefusalLine(e);
  if (e instanceof ApiError && e.code !== null) {
    const words = WORDS.get(e.code);
    if (words) return words;
    if (e.code.startsWith('template_')) return TEMPLATE_WORDS;
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

/** True when the error says the owner has no default template yet. */
export const needsTemplate = (e: unknown): boolean => e instanceof ApiError && e.code === 'TEMPLATE_MISSING';

/**
 * The line for a refused template save (`PUT /api/tailor/templates`, a 400 that names the problem).
 * The Worker's message names the slot in quotes; it is shown as text, never as markup.
 */
export function templateSaveLine(e: unknown): string {
  if (e instanceof ApiError && e.code !== null) {
    if (e.code === 'template_unknown_slot') {
      const name = /"([^"]*)"/.exec(e.message)?.[1];
      return name
        ? `"${name}" is not a slot you can use. Use only the slots listed, then save again.`
        : 'The template uses a slot that is not on the list. Use only the slots listed, then save again.';
    }
    if (e.code === 'template_malformed_slot') {
      return 'A "{{" does not start a slot you can use. Close it with "}}" and use a slot name from the list, then save again.';
    }
    if (e.code === 'template_bullets_slot') {
      return 'The bullets slot must appear exactly once. Put {{bullets}} in once, then save again.';
    }
    if (e.code === 'template_empty') return 'The template is empty. Write it, then save again.';
  }
  return refusalLine(e);
}

/** The line for a refused CV template save (`PUT /api/tailor/cv/templates`). */
export function cvTemplateSaveLine(e: unknown): string {
  if (e instanceof ApiError && e.code !== null) {
    if (e.code === 'template_section_slot') {
      return 'A CV template needs at least one {{section:key}}, and each key once. Fix it, then save again.';
    }
    if (e.code === 'template_unknown_slot') {
      return 'The CV template uses a slot that is not on the list. Use only {{company}}, {{title}} and {{section:key}}, then save again.';
    }
    if (e.code === 'template_malformed_slot') {
      return 'A "{{" does not start a slot you can use. A section is written {{section:key}}, with a lower-case key. Fix it, then save again.';
    }
    if (e.code === 'template_empty') return 'The CV template is empty. Write it, then save again.';
  }
  return cvRefusalLine(e);
}

/** The line for a refused CV sections save (`PUT /api/tailor/cv/settings`). */
export function cvSettingsSaveLine(e: unknown, statementOf: (factId: string) => string | null): string {
  if (e instanceof ApiError && (e.code === 'UNKNOWN_FACT' || e.code === 'FACT_REPEATED')) {
    const factId = typeof e.details.factId === 'string' ? e.details.factId : '';
    const statement = factId ? statementOf(factId) : null;
    const what = statement ? `"${statement}"` : 'A fact';
    return e.code === 'UNKNOWN_FACT'
      ? `${what} is not in your facts any more, or it is retired. Remove it, then save again.`
      : `${what} is in more than one section. Keep it in one, then save again.`;
  }
  if (e instanceof ApiError && e.code === 'INVALID_REQUEST') {
    return `Some sections are not valid: ${e.message}. Fix them, then save again.`;
  }
  return cvRefusalLine(e);
}

/**
 * The line for a refused settings save (`PUT /api/tailor/settings`). UNKNOWN_FACT names the fact by
 * its statement, looked up in the facts the page has; a fact not in that list is named generically.
 */
export function settingsSaveLine(e: unknown, statementOf: (factId: string) => string | null): string {
  if (e instanceof ApiError && e.code === 'UNKNOWN_FACT') {
    const factId = typeof e.details.factId === 'string' ? e.details.factId : '';
    const statement = factId ? statementOf(factId) : null;
    return statement
      ? `"${statement}" is not in your facts any more, or it is retired. Remove it from the baseline, then save again.`
      : 'A fact in the baseline is not in your facts any more, or it is retired. Remove it, then save again.';
  }
  if (e instanceof ApiError && e.code === 'INVALID_REQUEST') {
    return `Some settings are not valid: ${e.message}. Fix them, then save again.`;
  }
  return refusalLine(e);
}
