/**
 * What the owner does not want to see (2026-12-10). Nothing here deletes a row:
 *
 * - `MIN_MATCH_SCORE`: a scored posting under this match (0 to 100) is hidden from the
 *   lists; its row and score stay in D1, so rescoring or a lower number brings it back.
 * - Location relevance: where the owner lives is a per-copy setting (`location` in the
 *   profile config, `HomeLocation` below), never text in this repository. With it set, a
 *   posting that is clearly somewhere else (and not remote-eligible) is never saved at fetch
 *   time and is hidden from the lists if already saved. With it unset, location is unknown and
 *   never a reason to drop anything.
 *
 * Only postings the owner has not acted on are hidden: anything shortlisted, sent, or
 * added by hand always stays, and so does anything not yet scored (for the score rule).
 */

export const MIN_MATCH_SCORE = 65;

/**
 * The owner's home, as stored in the profile config (`location`). Every list is matched as whole
 * words, case-insensitive (remote words of three letters or fewer, such as "US", match case).
 */
export interface HomeLocation {
  /** The place job feeds search near, as "City, State" (for example "Springfield, Illinois"). */
  base: string;
  /** Cities and areas within commuting range. */
  area: string[];
  /** Words that make a remote posting fine ("US", "Worldwide", the home state or time zone). */
  remoteOk: string[];
  /** The home state: its places outside `area` are elsewhere, and it is never elsewhere as a whole. */
  state?: { code: string; names: string[] };
}

/** Places that are clearly elsewhere: US states (less the home state), Canadian provinces, countries, regions, cities. */
const US_STATE_ABBR =
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(
    ' ',
  );
const ELSEWHERE_WORDS = [
  // US states and DC
  'Alabama',
  'Alaska',
  'Arizona',
  'Arkansas',
  'California',
  'Colorado',
  'Connecticut',
  'Delaware',
  'Florida',
  'Georgia',
  'Hawaii',
  'Idaho',
  'Illinois',
  'Indiana',
  'Iowa',
  'Kansas',
  'Kentucky',
  'Louisiana',
  'Maryland',
  'Massachusetts',
  'Michigan',
  'Minnesota',
  'Mississippi',
  'Missouri',
  'Montana',
  'Nebraska',
  'Nevada',
  'New Hampshire',
  'New Jersey',
  'New Mexico',
  'New York',
  'North Carolina',
  'North Dakota',
  'Ohio',
  'Oklahoma',
  'Oregon',
  'Pennsylvania',
  'Rhode Island',
  'South Carolina',
  'South Dakota',
  'Tennessee',
  'Texas',
  'Utah',
  'Vermont',
  'Virginia',
  'Washington',
  'West Virginia',
  'Wisconsin',
  'Wyoming',
  'District of Columbia',
  // Countries and regions
  'Canada',
  'Mexico',
  'Brazil',
  'Argentina',
  'Colombia',
  'UK',
  'United Kingdom',
  'England',
  'Scotland',
  'Ireland',
  'France',
  'Germany',
  'Spain',
  'Portugal',
  'Italy',
  'Netherlands',
  'Belgium',
  'Sweden',
  'Norway',
  'Denmark',
  'Finland',
  'Poland',
  'Switzerland',
  'Austria',
  'Israel',
  'India',
  'Singapore',
  'Japan',
  'China',
  'Korea',
  'Australia',
  'New Zealand',
  'Philippines',
  'Pakistan',
  'Nigeria',
  'Kenya',
  'South Africa',
  'Egypt',
  'UAE',
  'EMEA',
  'APAC',
  'EU',
  'Europe',
  'LATAM',
  'Asia',
  // Big cities seen on job boards, with or without a state
  'Boston',
  'Cambridge',
  'Waltham',
  'Seattle',
  'Austin',
  'Chicago',
  'Atlanta',
  'Denver',
  'Boulder',
  'Miami',
  'Dallas',
  'Houston',
  'Phoenix',
  'Portland',
  'Philadelphia',
  'Pittsburgh',
  'San Francisco',
  'San Jose',
  'San Diego',
  'Sunnyvale',
  'Mountain View',
  'Palo Alto',
  'Menlo Park',
  'Redwood City',
  'Oakland',
  'Sacramento',
  'Toronto',
  'Vancouver',
  'Montreal',
  'London',
  'Dublin',
  'Berlin',
  'Paris',
  'Amsterdam',
  'Tel Aviv',
  'Bangalore',
  'Bengaluru',
  'Hyderabad',
  'Sydney',
  'Tokyo',
];

const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (w: string, flags = 'i') => new RegExp(`(^|[^A-Za-z])${escapeRe(w)}($|[^A-Za-z])`, flags);
const REMOTE_RE = /\b(remote|work from home|wfh|anywhere)\b/i;

/** One location string may list several places; lowercase " or " only, so "Portland, OR" stays whole. */
const SEPARATORS = /[;|\n]|\s+or\s+|\s+\/\s+|\s+and\s+/;

interface Matcher {
  home: RegExp[];
  remoteOk: RegExp[];
  elsewhere: RegExp[];
  otherState: RegExp;
  /** "City, ST" or "City, State" in the home state: elsewhere unless the city is in the area. */
  homeState: RegExp | null;
}

/** Built once per home object; a config is parsed once per request or tick, so this stays small. */
const matchers = new WeakMap<HomeLocation, Matcher>();

function matcherFor(home: HomeLocation): Matcher {
  const cached = matchers.get(home);
  if (cached) return cached;
  const code = home.state?.code.toUpperCase() ?? null;
  const stateNames = new Set((home.state?.names ?? []).map((n) => n.toLowerCase()));
  const abbrs = US_STATE_ABBR.filter((a) => a !== code);
  const homeStateWords = [...(code ? [code] : []), ...(home.state?.names ?? [])];
  const built: Matcher = {
    home: home.area.map((w) => wordRe(w)),
    remoteOk: home.remoteOk.map((w) => wordRe(w, w.length <= 3 ? '' : 'i')),
    elsewhere: ELSEWHERE_WORDS.filter((w) => !stateNames.has(w.toLowerCase())).map((w) => wordRe(w)),
    otherState: new RegExp(`(^|[,\\s(-])(${abbrs.join('|')})(?=$|[,\\s.)])`),
    homeState:
      homeStateWords.length > 0
        ? new RegExp(`,\\s*(${homeStateWords.map(escapeRe).join('|')})(?=$|[\\s,.)])`, 'i')
        : null,
  };
  matchers.set(home, built);
  return built;
}

export type SegmentVerdict = 'home' | 'remote' | 'elsewhere' | 'unclear';

function segmentVerdict(segment: string, m: Matcher): SegmentVerdict {
  const s = segment.trim();
  if (s === '') return 'unclear';
  const remote = REMOTE_RE.test(s);
  const elsewhere = m.elsewhere.some((r) => r.test(s)) || m.otherState.test(s);
  if (remote) {
    // "Remote, US", "Remote - Global", bare "Remote": fine. "Remote - Canada", "Remote, MA": not for the owner.
    if (m.remoteOk.some((r) => r.test(s))) return 'remote';
    return elsewhere ? 'elsewhere' : 'remote';
  }
  // The home area wins over a clash with a place name elsewhere ("Portland" in Maine or Oregon).
  if (m.home.some((r) => r.test(s))) return 'home';
  if (elsewhere) return 'elsewhere';
  // A home-state place that is not in range ("Far Town, ST"): elsewhere.
  if (m.homeState?.test(s)) return 'elsewhere';
  return 'unclear';
}

/**
 * The verdict for a whole location string: `drop` only when every place it lists is clearly
 * elsewhere; `unclear` (missing, "Hybrid", "United States", an unknown place) is kept, never
 * silently dropped; otherwise `keep`. With no home set, every location is `unclear`.
 */
export function locationVerdict(
  location: string | null | undefined,
  home: HomeLocation | null | undefined,
): 'keep' | 'unclear' | 'drop' {
  if (!home) return 'unclear';
  if (!location || location.trim() === '') return 'unclear';
  const m = matcherFor(home);
  const verdicts = location.split(SEPARATORS).map((s) => segmentVerdict(s, m));
  if (verdicts.some((v) => v === 'home' || v === 'remote')) return 'keep';
  if (verdicts.every((v) => v === 'elsewhere')) return 'drop';
  return 'unclear';
}

/** True when a posting at this location is clearly not for the owner. False when no home is set. */
export function isExcludedLocation(
  location: string | null | undefined,
  home: HomeLocation | null | undefined,
): boolean {
  return locationVerdict(location, home) === 'drop';
}

/** What the lists need to know about a row to decide whether to hide it. */
export interface Hideable {
  location: string | null;
  source: string;
  triageStatus: string;
  stage?: string | null;
}

/** The row's location is clearly elsewhere and the owner has not acted on it. */
export function hiddenByLocation(row: Hideable, home: HomeLocation | null | undefined): boolean {
  if (row.source === 'manual' || row.stage) return false;
  if (row.triageStatus !== 'pending_scoring' && row.triageStatus !== 'pending_triage') return false;
  return isExcludedLocation(row.location, home);
}

/**
 * A WHERE fragment over `jobs j` that keeps low scored, unacted-on postings off the lists
 * (`applications a` joined as `a`, or looked up when `joined` is false), with its binds.
 */
export function hiddenScoreSql(joined = true): { sql: string; binds: number[] } {
  const acted = joined
    ? 'a.job_id IS NOT NULL'
    : 'EXISTS (SELECT 1 FROM applications x WHERE x.job_id = j.id)';
  return {
    sql: `(j.fit_score IS NOT NULL AND j.fit_score < ? AND j.source_type <> 'manual'
      AND j.triage_status IN ('pending_scoring', 'pending_triage') AND NOT ${acted})`,
    binds: [MIN_MATCH_SCORE],
  };
}
