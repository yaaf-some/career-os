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
  ['banned_phrase', 'The note has a phrase you banned. Change the fact or the template that carries it, then write the note again.'],
  ['slot_empty', 'The template cannot be filled: a slot is empty. Fix the template, then write the note again.'],
  ['slot_unfilled', 'The template cannot be filled: a slot has no value. Fix the template, then write the note again.'],
  ['posting_field_empty', 'The job has no usable company or title once cleaned. Fix the job, then write the note again.'],
  ['option_invalid', 'The note settings are not valid. Check them, then write the note again.'],
  ['template_missing', 'The template this note was written from is gone. Write the note again.'],
  ['template_changed', 'The template changed after this note was written. Write the note again.'],
  ['fact_superseded', 'A fact in the note has a newer version. Write the note again.'],
  ['fact_retired', 'A fact in the note was retired. Write the note again.'],
  ['fact_not_verified', 'A fact in the note is no longer verified. Fix it in your facts, then write the note again.'],
  ['fact_use_not_allowed', 'A fact in the note is no longer allowed in a cover note. Fix it in your facts, then write the note again.'],
  ['fact_statement_changed', "A fact's wording changed after this note was written. Write the note again."],
  ['draft_check_failed', 'The note no longer matches its record, so do not approve it. Write the note again.'],
]);

const TEMPLATE_WORDS = 'The template cannot make a note yet. Fix it, then write the note again.';

/** The line to show for an error from a cover-note call: plain words for a known code, else the message. */
export function refusalLine(e: unknown): string {
  if (e instanceof ApiError && e.code !== null) {
    const words = WORDS.get(e.code);
    if (words) return words;
    if (e.code.startsWith('template_')) return TEMPLATE_WORDS;
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

/** True when the error says the owner has no default template yet. */
export const needsTemplate = (e: unknown): boolean => e instanceof ApiError && e.code === 'TEMPLATE_MISSING';
