/**
 * Plain-code comparisons for telling whether two postings are the same job: company names,
 * titles and places, and the links of the big job sites (LinkedIn, Indeed), whose addresses
 * carry tracking that changes on every share.
 */

/** Where a link comes from, for the job's `via:` tag. */
export type Via = 'linkedin' | 'indeed' | 'glassdoor' | 'greenhouse' | 'lever' | 'ashby';

/**
 * A LinkedIn or Indeed link reduced to the one posting it names, so two shares of one posting
 * give one link. Other links come back unchanged.
 */
export function cleanJobUrl(url: URL): URL {
  const host = url.hostname.toLowerCase();
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
    // /jobs/view/4123456789, /jobs/view/senior-engineer-at-acme-4123456789, or ?currentJobId=…
    const view = /\/jobs\/view\/(?:[^/]*?-)?(\d{6,20})(?:\/|$)/.exec(url.pathname);
    const id = view?.[1] ?? url.searchParams.get('currentJobId');
    if (id && /^\d{6,20}$/.test(id)) return new URL(`https://www.linkedin.com/jobs/view/${id}`);
  }
  if (/(^|\.)indeed\.com$/.test(host) || /(^|\.)indeed\.[a-z.]{2,6}$/.test(host)) {
    const jk = url.searchParams.get('jk') ?? url.searchParams.get('vjk');
    if (jk && /^[0-9a-f]{8,32}$/i.test(jk))
      return new URL(`https://www.indeed.com/viewjob?jk=${jk.toLowerCase()}`);
  }
  return url;
}

export function viaFromUrl(url: URL | null): Via | null {
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) return 'linkedin';
  if (/(^|\.)indeed\./.test(host)) return 'indeed';
  if (/(^|\.)glassdoor\./.test(host)) return 'glassdoor';
  if (host.endsWith('greenhouse.io') || url.searchParams.has('gh_jid')) return 'greenhouse';
  if (host.endsWith('lever.co')) return 'lever';
  if (host === 'jobs.ashbyhq.com') return 'ashby';
  return null;
}

const COMPANY_NOISE = new Set([
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'corp',
  'corporation',
  'co',
  'company',
  'plc',
  'gmbh',
  'the',
  'pbc',
  'lp',
  'llp',
]);

/** "The Acme Company, Inc." → "acme". Accents and punctuation go, and so do legal suffixes. */
export function normCompany(name: string | null | undefined): string {
  if (!name) return '';
  return fold(name)
    .split(' ')
    .filter((w) => w !== '' && !COMPANY_NOISE.has(w))
    .join(' ');
}

const TITLE_WORDS: Record<string, string> = {
  sr: 'senior',
  jr: 'junior',
  snr: 'senior',
  mgr: 'manager',
  eng: 'engineer',
  engr: 'engineer',
  dev: 'developer',
  ii: '2',
  iii: '3',
  iv: '4',
};
const TITLE_NOISE = new Set([
  'remote',
  'hybrid',
  'onsite',
  'us',
  'usa',
  'the',
  'a',
  'an',
  'of',
  'and',
  'for',
  'to',
  'in',
  'at',
]);

/** The words of a title that say which role it is, with common short forms spelled out. */
export function titleWords(title: string | null | undefined): string[] {
  if (!title) return [];
  // A trailing place or work mode in brackets is not part of the role: "(Remote, US)".
  const bare = title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  return fold(bare)
    .split(' ')
    .map((w) => TITLE_WORDS[w] ?? w)
    .filter((w) => w !== '' && !TITLE_NOISE.has(w));
}

/** How alike two titles are, 0 to 1 (shared words over all words). */
export function titleSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const x = new Set(titleWords(a));
  const y = new Set(titleWords(b));
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

export const sameTitle = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const x = titleWords(a);
  const y = titleWords(b);
  return x.length > 0 && x.join(' ') === y.join(' ');
};

/** Titles this alike, at the same company and place, are offered as "the same job?". */
export const SIMILAR_TITLE = 0.6;

const PLACE_NOISE = new Set([
  'ca',
  'california',
  'usa',
  'us',
  'united',
  'states',
  'hybrid',
  'onsite',
  'on',
  'site',
  'office',
  'area',
  'greater',
  'metropolitan',
  'county',
  'in',
  'or',
]);

/**
 * Whether two places can be the same posting's: yes when either is missing or remote, or they
 * share a place word ("Los Angeles, CA" and "Greater Los Angeles Area"). Two different cities
 * are two postings, even for one role.
 */
export function placesCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = fold(a ?? '');
  const y = fold(b ?? '');
  if (x === '' || y === '') return true;
  if (/\bremote\b/.test(x) || /\bremote\b/.test(y)) return true;
  const words = (s: string) => new Set(s.split(' ').filter((w) => w.length > 1 && !PLACE_NOISE.has(w)));
  const wx = words(x);
  const wy = words(y);
  if (wx.size === 0 || wy.size === 0) return true;
  for (const w of wx) if (wy.has(w)) return true;
  return false;
}

/** Lowercase, accents off, every run of non-letters and non-digits one space. */
function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
