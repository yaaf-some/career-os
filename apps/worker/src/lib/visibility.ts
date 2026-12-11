/**
 * What the owner does not want to see (2026-12-10). Nothing here deletes a row:
 *
 * - `MIN_MATCH_SCORE`: a scored posting under this match (0 to 100) is hidden from the
 *   lists; its row and score stay in D1, so rescoring or a lower number brings it back.
 * - Location relevance: the owner lives in Northridge, Los Angeles. A posting that is
 *   clearly somewhere else (and not remote-eligible) is never saved at fetch time and is
 *   hidden from the lists if already saved.
 *
 * Only postings the owner has not acted on are hidden: anything shortlisted, sent, or
 * added by hand always stays, and so does anything not yet scored (for the score rule).
 * To change the rules, edit the named config below.
 */

export const MIN_MATCH_SCORE = 65;

/** Home base and what counts as a commute (Los Angeles, the Valley, Ventura and Orange counties). */
export const HOME = {
  base: 'Northridge, Los Angeles, CA',
  /** Cities and areas in range, matched as whole words, case-insensitive. */
  area: [
    'Los Angeles',
    'Greater Los Angeles',
    'LA County',
    'Northridge',
    'San Fernando Valley',
    'Chatsworth',
    'Granada Hills',
    'Porter Ranch',
    'Reseda',
    'Tarzana',
    'Encino',
    'Van Nuys',
    'Sherman Oaks',
    'Woodland Hills',
    'Canoga Park',
    'Winnetka',
    'North Hollywood',
    'Studio City',
    'Burbank',
    'Glendale',
    'Pasadena',
    'Hollywood',
    'West Hollywood',
    'Beverly Hills',
    'Santa Monica',
    'Venice',
    'Culver City',
    'Playa Vista',
    'Marina del Rey',
    'El Segundo',
    'Manhattan Beach',
    'Torrance',
    'Long Beach',
    'Downtown LA',
    'DTLA',
    'Calabasas',
    'Agoura Hills',
    'Westlake Village',
    'Thousand Oaks',
    'Simi Valley',
    'Moorpark',
    'Camarillo',
    'Oxnard',
    'Ventura',
    'Santa Clarita',
    'Valencia',
    'Irvine',
    'Costa Mesa',
    'Newport Beach',
    'Santa Ana',
    'Anaheim',
    'Orange County',
    'Fullerton',
    'Huntington Beach',
    'Aliso Viejo',
    'Lake Forest',
    'Tustin',
    'Brea',
  ],
  /** A remote posting is fine when it says one of these (or says nothing about where). */
  remoteOk: [
    'US',
    'USA',
    'U.S.',
    'United States',
    'America',
    'Americas',
    'North America',
    'Global',
    'Worldwide',
    'Anywhere',
    'California',
    'Pacific',
    'PT',
    'PST',
  ],
};

/** Places that are clearly elsewhere: US states other than California, Canadian provinces, countries, regions, cities. */
const US_STATE_ABBR =
  'AL AK AZ AR CO CT DE FL GA HI ID IL IN IA KS KY LA MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(
    ' ',
  );
const ELSEWHERE_WORDS = [
  // US states and DC
  'Alabama',
  'Alaska',
  'Arizona',
  'Arkansas',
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

const wordRe = (w: string) =>
  new RegExp(`(^|[^A-Za-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z])`, 'i');
const HOME_RES = HOME.area.map(wordRe);
const ELSEWHERE_RES = ELSEWHERE_WORDS.map(wordRe);
const REMOTE_OK_RES = HOME.remoteOk.map(
  (w) =>
    new RegExp(
      `(^|[^A-Za-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z])`,
      w.length <= 3 ? '' : 'i',
    ),
);
const STATE_RE = new RegExp(`(^|[,\\s(-])(${US_STATE_ABBR.join('|')})(?=$|[,\\s.)])`);
const REMOTE_RE = /\b(remote|work from home|wfh|anywhere)\b/i;

/** One location string may list several places; lowercase " or " only, so "Portland, OR" stays whole. */
const SEPARATORS = /[;|\n]|\s+or\s+|\s+\/\s+|\s+and\s+/;

export type SegmentVerdict = 'home' | 'remote' | 'elsewhere' | 'unclear';

function segmentVerdict(segment: string): SegmentVerdict {
  const s = segment.trim();
  if (s === '') return 'unclear';
  const remote = REMOTE_RE.test(s);
  const elsewhere = ELSEWHERE_RES.some((r) => r.test(s)) || STATE_RE.test(s);
  if (remote) {
    // "Remote, US", "Remote - Global", bare "Remote": fine. "Remote - Canada", "Remote, MA": not for the owner.
    if (REMOTE_OK_RES.some((r) => r.test(s))) return 'remote';
    return elsewhere ? 'elsewhere' : 'remote';
  }
  // The home area wins over a clash such as the "CA" in "Irvine, CA" or "Venice".
  if (HOME_RES.some((r) => r.test(s))) return 'home';
  if (elsewhere) return 'elsewhere';
  // A California place that is not in range (Fresno, CA), or a "City, ST" with a real state: elsewhere.
  if (/,\s*(CA|Calif\.?)(?=$|[\s,.)])/.test(s)) return 'elsewhere';
  return 'unclear';
}

/**
 * The verdict for a whole location string: `drop` only when every place it lists is clearly
 * elsewhere; `unclear` (missing, "Hybrid", "United States", an unknown place) is kept, never
 * silently dropped; otherwise `keep`.
 */
export function locationVerdict(location: string | null | undefined): 'keep' | 'unclear' | 'drop' {
  if (!location || location.trim() === '') return 'unclear';
  const verdicts = location.split(SEPARATORS).map(segmentVerdict);
  if (verdicts.some((v) => v === 'home' || v === 'remote')) return 'keep';
  if (verdicts.every((v) => v === 'elsewhere')) return 'drop';
  return 'unclear';
}

/** True when a posting at this location is clearly not for the owner. */
export function isExcludedLocation(location: string | null | undefined): boolean {
  return locationVerdict(location) === 'drop';
}

/** What the lists need to know about a row to decide whether to hide it. */
export interface Hideable {
  location: string | null;
  source: string;
  triageStatus: string;
  stage?: string | null;
}

/** The row's location is clearly elsewhere and the owner has not acted on it. */
export function hiddenByLocation(row: Hideable): boolean {
  if (row.source === 'manual' || row.stage) return false;
  if (row.triageStatus !== 'pending_scoring' && row.triageStatus !== 'pending_triage') return false;
  return isExcludedLocation(row.location);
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
