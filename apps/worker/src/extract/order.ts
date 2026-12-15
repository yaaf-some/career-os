/**
 * The order the extraction queue reads postings in (grill round 9, issue #438): technical titles
 * first, newest first within each group, and other titles only when the allowance is left.
 *
 * "Technical" means the title names one of the owner's role-family terms, the same whole-word list
 * the feeds search with (`FEED_DEFAULT_TERMS`). The rank is computed in SQL, so the queue picks the
 * right postings however long the backlog is, without reading every candidate into the Worker.
 * `isTechnicalTitle` is the same rule in TypeScript; a test holds the two together.
 */
import { FEED_DEFAULT_TERMS, titleMatches } from '../discovery/feeds';

/** The role-family terms that make a title technical. */
export const TECHNICAL_TITLE_TERMS: readonly string[] = FEED_DEFAULT_TERMS;

/** True when the title names a technical term as a run of whole words (as `titleMatches` reads it). */
export function isTechnicalTitle(title: string): boolean {
  return titleMatches(title, TECHNICAL_TITLE_TERMS);
}

/**
 * Characters that separate words in a title, each read as a space, as `titleMatches` does (it keeps
 * only letters, digits, `+` and `#`). This is the common set; a title written with a rarer
 * separator can only rank lower, never be skipped.
 */
const SEPARATORS = [
  '/',
  '-',
  '–',
  '—',
  ',',
  '.',
  '(',
  ')',
  '[',
  ']',
  '|',
  ':',
  ';',
  '&',
  '!',
  '?',
  '_',
  '*',
  '"',
  "'",
  '@',
  '\t',
];

const termKey = (term: string) =>
  term
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean)
    .join(' ');

const sqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** A SQL expression for `column` read the way `titleMatches` reads a title, padded with spaces. */
export function paddedTitleSql(column: string): string {
  let norm = `lower(${column})`;
  for (const sep of SEPARATORS) norm = `replace(${norm}, ${sqlString(sep)}, ' ')`;
  // Collapse runs of spaces (up to eight) so a multi-word term still matches.
  for (let i = 0; i < 3; i++) norm = `replace(${norm}, '  ', ' ')`;
  return `(' ' || ${norm} || ' ')`;
}

/**
 * A SQL expression that is 1 when `padded` (from `paddedTitleSql`) holds a technical title and 0
 * otherwise. The terms are written into the SQL rather than bound, to stay well inside D1's limit on
 * bound values; after `termKey` they hold only letters, digits, `+`, `#` and single spaces, so they
 * need no escaping for LIKE.
 */
export function technicalRankSql(padded: string): string {
  const terms = [...new Set(TECHNICAL_TITLE_TERMS.map(termKey).filter(Boolean))];
  for (const t of terms) {
    if (!/^[a-z0-9+# ]+$/.test(t)) throw new Error(`technical title term not safe for SQL: ${t}`);
  }
  return `(CASE WHEN ${terms.map((t) => `${padded} LIKE '% ${t} %'`).join(' OR ')} THEN 1 ELSE 0 END)`;
}
