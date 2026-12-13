/**
 * Is this posting already in the search? One function for every way a job comes in by hand or
 * from a feed: the owner's Add a job, and the operator lane (an Indeed feed, say). Plain code,
 * cheapest check first:
 *
 * 1. `link`: the same link, once tracking is stripped (lib/canonical.ts, intake/normalize.ts).
 * 2. `ats`: the same Greenhouse, Lever or Ashby posting behind a different link.
 * 3. `title`: the same company, the same title words, and two known places that can be the same.
 * 4. `similar`: the same company and place, and a title this alike (`SIMILAR_TITLE`). Not
 *    certain: the owner is asked, and a feed does not add it.
 */
import { parseAtsUrl, sameAts } from './ats';
import { normCompany, placesCompatible, SIMILAR_TITLE, sameTitle, titleSimilarity } from './normalize';

export type MatchHow = 'link' | 'ats' | 'title' | 'similar';

export interface Candidate {
  /** The cleaned posting link, when there is one. */
  url: URL | null;
  /** Its canonical key, when there is a link. */
  key: string | null;
  company: string | null;
  title: string | null;
  location: string | null;
}

export interface SameJob {
  how: MatchHow;
  jobId: string;
  /** For `similar`, how alike the titles are (0 to 1). */
  score?: number;
}

interface Row {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
}

/** Rows looked at for a company-and-title match. A company has a few dozen at most. */
const COMPANY_ROWS = 300;

export const isCertain = (m: SameJob | null): boolean => m !== null && m.how !== 'similar';

export async function findSameJob(db: D1Database, cand: Candidate): Promise<SameJob | null> {
  if (cand.key) {
    const row = await db
      .prepare('SELECT id FROM jobs WHERE canonical_key = ?')
      .bind(cand.key)
      .first<{ id: string }>();
    if (row) return { how: 'link', jobId: row.id };
  }

  const ats = cand.url ? parseAtsUrl(cand.url) : null;
  if (ats) {
    const { results } = await db
      .prepare(`SELECT id, url FROM jobs WHERE instr(lower(url), ?) > 0 ORDER BY created_at LIMIT 20`)
      .bind(ats.externalId.toLowerCase())
      .all<{ id: string; url: string }>();
    for (const row of results ?? []) {
      let other: URL;
      try {
        other = new URL(row.url);
      } catch {
        continue;
      }
      const id = parseAtsUrl(other);
      if (id && sameAts(ats, id)) return { how: 'ats', jobId: row.id };
    }
  }

  const company = normCompany(cand.company);
  if (company === '' || !cand.title) return null;
  // Narrow in SQL by the company's longest word, then compare whole names in code.
  const word = company.split(' ').sort((a, b) => b.length - a.length)[0] ?? company;
  const { results } = await db
    .prepare(
      `SELECT id, url, company, title, location FROM jobs WHERE instr(lower(company), ?) > 0 ORDER BY created_at LIMIT ${COMPANY_ROWS}`,
    )
    .bind(word)
    .all<Row>();
  return matchAmong(cand, results ?? []);
}

/**
 * The company-and-title step on its own, pure: which of these rows (`id`, `company`, `title`,
 * `location`) is the same job as the candidate. For a caller that has already loaded the rows
 * (a feed matching a whole page in one read).
 */
export function matchAmong(
  cand: Pick<Candidate, 'company' | 'title' | 'location'>,
  rows: readonly { id: string; company: string; title: string; location: string | null }[],
): SameJob | null {
  const company = normCompany(cand.company);
  if (company === '' || !cand.title) return null;
  let best: SameJob | null = null;
  for (const row of rows) {
    if (normCompany(row.company) !== company) continue;
    if (!placesCompatible(cand.location, row.location)) continue;
    // The same title is certain only when both places are known: a company can post one role
    // for two teams, and a place is what tells them apart.
    const placed = !!cand.location?.trim() && !!row.location?.trim();
    if (sameTitle(cand.title, row.title) && placed) return { how: 'title', jobId: row.id };
    const score = sameTitle(cand.title, row.title) ? 1 : titleSimilarity(cand.title, row.title);
    if (score >= SIMILAR_TITLE && (!best || (best.score ?? 0) < score))
      best = { how: 'similar', jobId: row.id, score: Math.round(score * 100) / 100 };
  }
  return best;
}
