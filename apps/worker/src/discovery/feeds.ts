/**
 * Aggregator feeds (2026-12-10): job lists that span many companies, unlike the company boards in
 * adapters.ts. Every parser here is deterministic code; no model reads a feed. Responses are data
 * (docs/trust.md): fields are read defensively, capped, and never interpreted as instructions.
 *
 * A feed posting carries its own company and links to the feed's own page for the job, which is
 * also the attribution the feeds ask for (a visible link back, the source named). Because a feed
 * is broad, a posting is kept only when its title names one of the source's search terms
 * (`FEED_DEFAULT_TERMS` unless the source sets its own in `options_json.terms`).
 *
 * Endpoints (docs/runbooks/discovery.md, "Feeds"):
 * - Remote OK: GET remoteok.com/api. The first array element is a legal notice.
 * - Remotive: GET remotive.com/api/remote-jobs?category={slug}. At most 4 calls a day (its stated
 *   limit), so its policy row's daily cap is 4.
 * - We Work Remotely: GET weworkremotely.com/categories/{slug}.rss (RSS 2.0).
 * - Hacker News "Who is hiring?": the Algolia HN Search API, two calls: the newest monthly story by
 *   the `whoishiring` account, then that story's comments. Only the top-level comments whose first
 *   line follows the thread's own `Company | Role | Place` convention are read; the rest are left.
 * - Adzuna: GET api.adzuna.com/v1/api/jobs/us/search/1 with the owner's app id and key (secrets).
 *   The description is a snippet, not the whole posting.
 * - USAJOBS: GET data.usajobs.gov/api/search with the owner's API key and email in headers (secrets).
 */

import { parsePostingUrl } from '../lib/canonical';
import {
  cleanText,
  DESCRIPTION_MAX,
  htmlToText,
  isRecord,
  type Posting,
  type WorkplaceType,
} from './adapters';

export type FeedProvider = 'remoteok' | 'remotive' | 'weworkremotely' | 'hn_hiring' | 'adzuna' | 'usajobs';

export interface FeedPosting extends Posting {
  company: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
}

/** Secrets a feed may need. Uploaded by Deploy; never in the repo. */
export interface FeedSecrets {
  ADZUNA_APP_ID?: string;
  ADZUNA_APP_KEY?: string;
  USAJOBS_API_KEY?: string;
  /** USAJOBS asks for the requester's email as the User-Agent. */
  USAJOBS_EMAIL?: string;
}

/** Per-source settings, from `sources.options_json`. Every field is optional. */
export interface FeedOptions {
  /** Title words or phrases; a posting is kept when its title names one. Empty keeps every title. */
  terms: string[];
  /** The feed's own search text, where it has one (Adzuna, USAJOBS). */
  query: string | null;
  /**
   * Where to search near, for the feeds that search by place (Adzuna, USAJOBS): the owner's
   * `location.base` setting. Null searches the whole country.
   */
  place: string | null;
}

export interface FeedRequest {
  url: string;
  format: 'json' | 'text';
  headers?: Record<string, string>;
}

export interface FeedAdapter {
  readonly provider: FeedProvider;
  /** Secrets that must all be set; a source without them fails with "not configured" and fetches nothing. */
  readonly secrets: readonly (keyof FeedSecrets)[];
  /** Terms used when the source sets none. */
  readonly defaultTerms: readonly string[];
  /** The first request. `board` is the source's board id (a category slug), or null. */
  firstRequest(board: string | null, opts: FeedOptions, secrets: FeedSecrets): FeedRequest;
  /** For a two-step feed: the second request, read from the first body, or null when there is none yet. */
  nextRequest?(body: unknown): FeedRequest | null;
  parse(body: unknown): FeedPosting[];
}

/**
 * The owner's role families (ADR-021): platform, DevOps and SRE, and the customer-facing family.
 * Whole-word phrases, matched case-insensitively against the title.
 */
export const FEED_DEFAULT_TERMS: readonly string[] = [
  'platform engineer',
  'devops',
  'site reliability',
  'sre',
  'infrastructure engineer',
  'cloud engineer',
  'cloud',
  'kubernetes',
  'systems engineer',
  'production engineer',
  'release engineer',
  'build engineer',
  'solutions engineer',
  'solution engineer',
  'sales engineer',
  'customer engineer',
  'implementation',
  'onboarding',
  'integration engineer',
  'integrations engineer',
  'forward deployed',
  'deployment engineer',
  'technical support',
  'support engineer',
  'technical account',
  'developer advocate',
  'developer relations',
  'field engineer',
];

const TITLE_MAX = 300;
const LOCATION_MAX = 200;
const COMPANY_MAX = 200;

const norm = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean)
    .join(' ');

/** True when the title names one of the terms as a run of whole words. No terms keeps everything. */
export function titleMatches(title: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const hay = ` ${norm(title)} `;
  return terms.some((t) => {
    const n = norm(t);
    return n.length > 0 && hay.includes(` ${n} `);
  });
}

/** Reads `options_json`. Anything malformed falls back to the defaults; it is never an error. */
export function feedOptions(
  json: string | null,
  adapter: FeedAdapter,
  place: string | null = null,
): FeedOptions {
  let raw: unknown = null;
  try {
    raw = json ? JSON.parse(json) : null;
  } catch {
    raw = null;
  }
  const o = isRecord(raw) ? raw : {};
  const terms = Array.isArray(o.terms)
    ? o.terms
        .map((t) => cleanText(t, 80))
        .filter((t): t is string => t !== null)
        .slice(0, 100)
    : null;
  return { terms: terms ?? [...adapter.defaultTerms], query: cleanText(o.query, 200), place };
}

const httpUrl = (v: unknown): URL | null => (typeof v === 'string' ? parsePostingUrl(v) : null);

const iso = (v: unknown): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v * 1000).toISOString();
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

const money = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

const text = (v: unknown): string | null => (typeof v === 'string' ? htmlToText(v) || null : null);

const REMOTE = /\b(remote|anywhere|worldwide|work from home)\b/i;

function posting(p: {
  externalId: string | null;
  url: URL | null;
  title: string | null;
  company: string | null;
  location: string | null;
  workplaceType: WorkplaceType | null;
  postedAt: string | null;
  description: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
}): FeedPosting | null {
  if (!p.externalId || !p.url || !p.title || !p.company) return null;
  return {
    externalId: p.externalId,
    url: p.url,
    title: p.title,
    company: p.company,
    location: p.location,
    workplaceType: p.workplaceType,
    postedAt: p.postedAt,
    description: p.description,
    // Feeds have no documented update time: the posting's own fields stand in for one.
    changeKey: `${p.postedAt ?? ''}|${p.title}|${p.location ?? ''}|${p.description?.length ?? 0}`,
    salaryMin: p.salaryMin ?? null,
    salaryMax: p.salaryMax ?? null,
    salaryCurrency: p.salaryCurrency ?? null,
  };
}

const keep = (list: (FeedPosting | null)[]): FeedPosting[] =>
  list.filter((p): p is FeedPosting => p !== null);

// ---------------------------------------------------------------------------------------------
// Remote OK

const remoteok: FeedAdapter = {
  provider: 'remoteok',
  secrets: [],
  defaultTerms: FEED_DEFAULT_TERMS,
  firstRequest: () => ({ url: 'https://remoteok.com/api', format: 'json' }),
  parse(body) {
    if (!Array.isArray(body)) throw new Error('unexpected remoteok list');
    return keep(
      body.map((job) => {
        // The first element is the legal notice, not a job.
        if (!isRecord(job) || job.legal !== undefined) return null;
        const usd = money(job.salary_min) !== null || money(job.salary_max) !== null;
        return posting({
          externalId: cleanText(job.id, 80),
          url: httpUrl(job.url),
          title: cleanText(job.position, TITLE_MAX),
          company: cleanText(job.company, COMPANY_MAX),
          location: cleanText(job.location, LOCATION_MAX) ?? 'Remote',
          workplaceType: 'remote',
          postedAt: iso(job.date) ?? iso(job.epoch),
          description: text(job.description),
          salaryMin: money(job.salary_min),
          salaryMax: money(job.salary_max),
          salaryCurrency: usd ? 'USD' : null,
        });
      }),
    );
  },
};

// ---------------------------------------------------------------------------------------------
// Remotive

const CATEGORY = /^[a-z0-9-]{1,60}$/;

const remotive: FeedAdapter = {
  provider: 'remotive',
  secrets: [],
  defaultTerms: FEED_DEFAULT_TERMS,
  firstRequest: (board) => {
    const params = new URLSearchParams();
    if (board && CATEGORY.test(board)) params.set('category', board);
    const qs = params.toString();
    return { url: `https://remotive.com/api/remote-jobs${qs ? `?${qs}` : ''}`, format: 'json' };
  },
  parse(body) {
    if (!isRecord(body) || !Array.isArray(body.jobs)) throw new Error('unexpected remotive list');
    return keep(
      body.jobs.map((job) => {
        if (!isRecord(job)) return null;
        return posting({
          externalId: cleanText(job.id, 80),
          url: httpUrl(job.url),
          title: cleanText(job.title, TITLE_MAX),
          company: cleanText(job.company_name, COMPANY_MAX),
          location: cleanText(job.candidate_required_location, LOCATION_MAX) ?? 'Remote',
          workplaceType: 'remote',
          // Remotive's times have no zone; they are UTC.
          postedAt: iso(
            typeof job.publication_date === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(job.publication_date)
              ? `${job.publication_date}Z`
              : job.publication_date,
          ),
          description: text(job.description),
        });
      }),
    );
  },
};

// ---------------------------------------------------------------------------------------------
// We Work Remotely (RSS)

/** The inner text of the first `<tag>` in an RSS item: CDATA unwrapped, entities and tags left for htmlToText. */
function rssField(item: string, tag: string): string | null {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(item);
  if (!m || m[1] === undefined) return null;
  const inner = m[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(inner);
  return cdata?.[1] ?? inner;
}

const MAX_RSS_ITEMS = 300;

const weworkremotely: FeedAdapter = {
  provider: 'weworkremotely',
  secrets: [],
  defaultTerms: FEED_DEFAULT_TERMS,
  firstRequest: (board) => {
    const slug = board && CATEGORY.test(board) ? board : 'remote-devops-sysadmin-jobs';
    return { url: `https://weworkremotely.com/categories/${slug}.rss`, format: 'text' };
  },
  parse(body) {
    if (typeof body !== 'string' || !/<rss[\s>]/i.test(body))
      throw new Error('unexpected weworkremotely feed');
    const items = body.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
    return keep(
      items.slice(0, MAX_RSS_ITEMS).map((item) => {
        // The item title is "Company: Role".
        const full = cleanText(htmlToText(rssField(item, 'title') ?? ''), TITLE_MAX + COMPANY_MAX);
        const split = full ? /^(.{1,200}?):\s+(.+)$/.exec(full) : null;
        const link = httpUrl(htmlToText(rssField(item, 'link') ?? rssField(item, 'guid') ?? ''));
        const region = cleanText(htmlToText(rssField(item, 'region') ?? ''), LOCATION_MAX);
        return posting({
          externalId: link ? cleanText(link.pathname, 200) : null,
          url: link,
          title: cleanText(split?.[2], TITLE_MAX),
          company: cleanText(split?.[1], COMPANY_MAX),
          location: region ?? 'Remote',
          workplaceType: 'remote',
          postedAt: iso(htmlToText(rssField(item, 'pubDate') ?? '')),
          description: text(rssField(item, 'description')),
        });
      }),
    );
  },
};

// ---------------------------------------------------------------------------------------------
// Hacker News "Who is hiring?" (Algolia HN Search API)

const HIRING_TITLE = /^Ask HN: Who is hiring\? \(/i;
const ROLE_WORD =
  /\b(engineers?|developers?|architects?|sre|devops|programmers?|scientists?|specialists?|consultants?|advocates?|support|success|solutions?|administrators?|analysts?|designers?|managers?|leads?)\b/i;
const NOT_PLACE =
  /(https?:|www\.|\$|€|£|\d+\s*k\b|\bequity\b|\bvisa\b|full[- ]?time|part[- ]?time|contract|intern)/i;

/** The first line of a comment, as plain text: everything before the first paragraph break. */
function firstLine(html: string): string {
  const head = html.split(/<p>|\n/i)[0] ?? '';
  return htmlToText(head);
}

/**
 * Reads the thread's convention, `Company | Role | Place | ...`. Returns null when the first line
 * does not follow it (no pipes, or no segment that names a role); such comments are left alone.
 */
export function parseHiringLine(
  line: string,
): { company: string; title: string; location: string | null } | null {
  const parts = line
    .split('|')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  if (parts.length < 2) return null;
  const company = cleanText(parts[0]?.replace(/\s*\(https?:[^)]*\)\s*$/, ''), COMPANY_MAX);
  const titleIndex = parts.findIndex((p, i) => i > 0 && ROLE_WORD.test(p) && !NOT_PLACE.test(p));
  if (!company || titleIndex < 0) return null;
  const title = cleanText(parts[titleIndex], TITLE_MAX);
  if (!title) return null;
  const places = parts.filter((p, i) => i !== 0 && i !== titleIndex && !NOT_PLACE.test(p) && p.length <= 80);
  return { company, title, location: cleanText(places.join(' | '), LOCATION_MAX) };
}

const ALGOLIA = 'https://hn.algolia.com/api/v1';
const STORY_ID = /^\d{1,12}$/;

const hnHiring: FeedAdapter = {
  provider: 'hn_hiring',
  secrets: [],
  defaultTerms: FEED_DEFAULT_TERMS,
  firstRequest: () => ({
    url: `${ALGOLIA}/search_by_date?tags=story,author_whoishiring&hitsPerPage=10&attributesToRetrieve=title,objectID`,
    format: 'json',
  }),
  nextRequest(body) {
    if (!isRecord(body) || !Array.isArray(body.hits)) throw new Error('unexpected hn story list');
    const story = body.hits.find(
      (h) => isRecord(h) && typeof h.title === 'string' && HIRING_TITLE.test(h.title),
    );
    const id = isRecord(story) ? cleanText(story.objectID, 20) : null;
    if (!id || !STORY_ID.test(id)) return null;
    // Highlighting is turned off and only the fields read here are asked for, to keep the body small.
    return {
      url: `${ALGOLIA}/search?tags=comment,story_${id}&hitsPerPage=1000&attributesToRetrieve=comment_text,parent_id,story_id,created_at&attributesToHighlight=`,
      format: 'json',
    };
  },
  parse(body) {
    if (!isRecord(body) || !Array.isArray(body.hits)) throw new Error('unexpected hn comment list');
    return keep(
      body.hits.map((c) => {
        // Only top-level comments are job posts; replies are conversation.
        if (!isRecord(c) || c.parent_id === undefined || c.parent_id !== c.story_id) return null;
        if (typeof c.comment_text !== 'string') return null;
        const id = cleanText(c.objectID, 20);
        if (!id || !STORY_ID.test(id)) return null;
        const head = parseHiringLine(firstLine(c.comment_text));
        if (!head) return null;
        const firstText = firstLine(c.comment_text);
        return posting({
          externalId: id,
          url: parsePostingUrl(`https://news.ycombinator.com/item?id=${id}`),
          title: head.title,
          company: head.company,
          location: head.location,
          workplaceType: REMOTE.test(firstText) && !/\bno remote\b/i.test(firstText) ? 'remote' : null,
          postedAt: iso(c.created_at),
          description: htmlToText(c.comment_text.replace(/<p>/gi, '\n\n')).slice(0, DESCRIPTION_MAX) || null,
        });
      }),
    );
  },
};

// ---------------------------------------------------------------------------------------------
// Adzuna

/** Distinct words of the terms, for Adzuna's `what_or` (any of these words). */
function anyWords(terms: readonly string[]): string {
  const generic = new Set(['engineer', 'of', 'and', 'the']);
  return [...new Set(terms.flatMap((t) => norm(t).split(' ')).filter((w) => w.length > 1 && !generic.has(w)))]
    .slice(0, 30)
    .join(' ');
}

const adzuna: FeedAdapter = {
  provider: 'adzuna',
  secrets: ['ADZUNA_APP_ID', 'ADZUNA_APP_KEY'],
  defaultTerms: FEED_DEFAULT_TERMS,
  firstRequest: (_board, opts, secrets) => {
    const params = new URLSearchParams({
      app_id: secrets.ADZUNA_APP_ID ?? '',
      app_key: secrets.ADZUNA_APP_KEY ?? '',
      results_per_page: '50',
      max_days_old: '14',
      sort_by: 'date',
    });
    if (opts.place) {
      params.set('where', opts.place);
      params.set('distance', '40');
    }
    if (opts.query) params.set('what', opts.query);
    else params.set('what_or', anyWords(opts.terms));
    return { url: `https://api.adzuna.com/v1/api/jobs/us/search/1?${params.toString()}`, format: 'json' };
  },
  parse(body) {
    if (!isRecord(body) || !Array.isArray(body.results)) throw new Error('unexpected adzuna list');
    return keep(
      body.results.map((job) => {
        if (!isRecord(job)) return null;
        const company = isRecord(job.company) ? job.company : {};
        const loc = isRecord(job.location) ? job.location : {};
        // A salary Adzuna predicted is not the employer's figure: it is left out.
        const stated = job.salary_is_predicted !== '1' && job.salary_is_predicted !== 1;
        const title = text(job.title);
        return posting({
          externalId: cleanText(job.id, 40),
          url: httpUrl(job.redirect_url),
          title: cleanText(title, TITLE_MAX),
          company: cleanText(company.display_name, COMPANY_MAX),
          location: cleanText(loc.display_name, LOCATION_MAX),
          workplaceType: REMOTE.test(`${title ?? ''} ${String(loc.display_name ?? '')}`) ? 'remote' : null,
          postedAt: iso(job.created),
          description: text(job.description),
          salaryMin: stated ? money(job.salary_min) : null,
          salaryMax: stated ? money(job.salary_max) : null,
          salaryCurrency: stated && (money(job.salary_min) ?? money(job.salary_max)) !== null ? 'USD' : null,
        });
      }),
    );
  },
};

// ---------------------------------------------------------------------------------------------
// USAJOBS

/** Federal IT (2210) and computer engineering (0854): the series that hold the owner's kind of work. */
const USAJOBS_SERIES = '2210;0854';

const usajobs: FeedAdapter = {
  provider: 'usajobs',
  secrets: ['USAJOBS_API_KEY', 'USAJOBS_EMAIL'],
  // Federal titles ("IT Specialist (SYSADMIN)") do not use the private-sector words: the job
  // series filter does the narrowing, so every title in it is kept.
  defaultTerms: [],
  firstRequest: (_board, opts, secrets) => {
    const params = new URLSearchParams({
      JobCategoryCode: USAJOBS_SERIES,
      ResultsPerPage: '100',
      DatePosted: '14',
    });
    if (opts.place) {
      params.set('LocationName', opts.place);
      params.set('Radius', '50');
    }
    if (opts.query) params.set('Keyword', opts.query);
    return {
      url: `https://data.usajobs.gov/api/search?${params.toString()}`,
      format: 'json',
      headers: {
        host: 'data.usajobs.gov',
        'user-agent': secrets.USAJOBS_EMAIL ?? '',
        'authorization-key': secrets.USAJOBS_API_KEY ?? '',
      },
    };
  },
  parse(body) {
    const result = isRecord(body) && isRecord(body.SearchResult) ? body.SearchResult : null;
    if (!result || !Array.isArray(result.SearchResultItems)) throw new Error('unexpected usajobs list');
    return keep(
      result.SearchResultItems.map((item) => {
        const d =
          isRecord(item) && isRecord(item.MatchedObjectDescriptor) ? item.MatchedObjectDescriptor : null;
        if (!d) return null;
        const pay = Array.isArray(d.PositionRemuneration) ? d.PositionRemuneration.find(isRecord) : undefined;
        const yearly = isRecord(pay) && pay.RateIntervalCode === 'PA';
        const details = isRecord(d.UserArea) && isRecord(d.UserArea.Details) ? d.UserArea.Details : {};
        const duties = Array.isArray(details.MajorDuties)
          ? details.MajorDuties.filter((x): x is string => typeof x === 'string')
          : [];
        const description = [details.JobSummary, ...duties, d.QualificationSummary]
          .map((x) => (typeof x === 'string' ? htmlToText(x) : ''))
          .filter((x) => x !== '')
          .join('\n\n')
          .slice(0, DESCRIPTION_MAX);
        return posting({
          externalId:
            cleanText(d.PositionID, 80) ?? (isRecord(item) ? cleanText(item.MatchedObjectId, 80) : null),
          url: httpUrl(d.PositionURI),
          title: cleanText(d.PositionTitle, TITLE_MAX),
          company: cleanText(d.OrganizationName, COMPANY_MAX) ?? cleanText(d.DepartmentName, COMPANY_MAX),
          location: cleanText(d.PositionLocationDisplay, LOCATION_MAX),
          workplaceType: details.RemoteIndicator === true ? 'remote' : null,
          postedAt: iso(d.PublicationStartDate),
          description: description || null,
          salaryMin: yearly && isRecord(pay) ? money(pay.MinimumRange) : null,
          salaryMax: yearly && isRecord(pay) ? money(pay.MaximumRange) : null,
          salaryCurrency: yearly ? 'USD' : null,
        });
      }),
    );
  },
};

export const FEEDS: Record<FeedProvider, FeedAdapter> = {
  remoteok,
  remotive,
  weworkremotely,
  hn_hiring: hnHiring,
  adzuna,
  usajobs,
};

export const isFeedProvider = (v: string): v is FeedProvider => Object.hasOwn(FEEDS, v);

/** The secrets this feed still lacks. Empty means it can run. */
export function missingSecrets(adapter: FeedAdapter, secrets: FeedSecrets): string[] {
  return adapter.secrets.filter((k) => !secrets[k] || secrets[k]?.trim() === '');
}
