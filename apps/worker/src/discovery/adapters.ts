/**
 * One adapter per documented public job-board API. Each turns a list response into
 * normalised postings. Responses are data (docs/trust.md): fields are read defensively,
 * capped, and never interpreted as instructions.
 *
 * Endpoints (verified 2026-12-09 against the providers' docs):
 * - Greenhouse: GET boards-api.greenhouse.io/v1/boards/{board}/jobs (no auth); one job
 *   at /jobs/{id}. The list omits content, so descriptions come from the detail call.
 * - Lever: GET api.lever.co/v0/postings/{site}?mode=json (no auth). The list includes
 *   descriptionPlain, so no detail call is needed.
 * - Ashby: GET api.ashbyhq.com/posting-api/job-board/{board} (no auth). The response
 *   includes descriptionPlain, and no per-job endpoint is documented.
 *
 * Added 2026-12-10 (docs/runbooks/discovery.md, "Providers"). Each ships with its policy row
 * disabled and its terms unclear, so nothing is fetched until the owner opens it:
 * - SmartRecruiters: GET api.smartrecruiters.com/v1/companies/{company}/postings (the public
 *   Posting API; reads of published postings need no key). 100 a page; the description is in
 *   the per-posting call (jobAd.sections).
 * - Workable: GET apply.workable.com/api/v1/widget/accounts/{account}?details=true, the
 *   careers-widget feed. Not in Workable's API reference, so it is best effort: an unexpected
 *   shape fails the task and is never guessed at.
 * - Recruitee: GET {company}.recruitee.com/api/offers/ (Careers Site API). Recruitee's docs say
 *   these calls need a token issued by the company from 2027-02-10; after that the board answers
 *   401 and the task records the block.
 */
import { parsePostingUrl } from '../lib/canonical';

export type Provider = 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters' | 'workable' | 'recruitee';
export type WorkplaceType = 'remote' | 'hybrid' | 'onsite' | 'unknown';

export interface Posting {
  externalId: string;
  url: URL;
  title: string;
  location: string | null;
  workplaceType: WorkplaceType | null;
  postedAt: string | null;
  /** Changes whenever the posting changes; hashed with the id for change detection. */
  changeKey: string;
  /** Plain-text description when the list already carries it, otherwise null. */
  description: string | null;
}

/** What one list call returned: the postings, and whether that was the board's whole list. */
export interface ListResult {
  postings: Posting[];
  /** False when the board has more postings than one call returns (a later page was not read). */
  complete: boolean;
}

export interface Adapter {
  readonly provider: Provider;
  /** True when descriptions need a separate detail call for new or changed postings. */
  readonly needsDetail: boolean;
  listUrl(board: string): string;
  parseList(json: unknown): Posting[];
  /** Whether the list response held the whole board. Absent means it always does. */
  isComplete?(json: unknown): boolean;
  /** The board token from a careers link, when no board id is stored. Default: the first path segment. */
  boardFromUrl?(url: URL): string | null;
  /** A stricter test of a board token than the shared pattern (a host label, say). */
  acceptsBoard?(board: string): boolean;
  detailUrl(board: string, externalId: string): string;
  parseDetail(json: unknown): string | null;
}

/** Plain-text description cap, matching the job route's cap. */
export const DESCRIPTION_MAX = 20_000;

const TITLE_MAX = 300;
const LOCATION_MAX = 200;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Trims, strips control characters and caps a text field. Empty becomes null. */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const cleaned = v
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control-character strip
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  return cleaned === '' ? null : cleaned;
}

const httpUrl = (v: unknown): URL | null => (typeof v === 'string' ? parsePostingUrl(v) : null);

const isoFromMs = (v: unknown): string | null =>
  typeof v === 'number' && Number.isFinite(v) ? new Date(v).toISOString() : null;

const isoFromString = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

function workplaceFrom(v: unknown): WorkplaceType | null {
  if (typeof v !== 'string') return null;
  switch (v.toLowerCase().replace(/[\s_-]/g, '')) {
    case 'remote':
      return 'remote';
    case 'hybrid':
      return 'hybrid';
    case 'onsite':
      return 'onsite';
    default:
      return null;
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/**
 * Escaped HTML from an API becomes plain text: decode to HTML, strip the tags, then decode
 * the text's own entities (an escaped `&nbsp;` in the HTML is a second layer).
 */
export function htmlToText(input: string): string {
  const html = decodeEntities(input);
  const stripped = html.replace(/<[^>]*>/g, ' ');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_MAX);
}

const BOARD_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const isValidBoard = (board: string): boolean => BOARD_PATTERN.test(board);

const greenhouse: Adapter = {
  provider: 'greenhouse',
  needsDetail: true,
  listUrl: (board) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`,
  detailUrl: (board, externalId) =>
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(externalId)}`,
  parseList(json) {
    if (!isRecord(json) || !Array.isArray(json.jobs)) throw new Error('unexpected greenhouse list');
    const out: Posting[] = [];
    for (const job of json.jobs) {
      if (!isRecord(job)) continue;
      const url = httpUrl(job.absolute_url);
      const title = cleanText(job.title, TITLE_MAX);
      const externalId = cleanText(job.id, 40);
      if (!url || !title || !externalId) continue;
      const location = isRecord(job.location) ? cleanText(job.location.name, LOCATION_MAX) : null;
      const workplaceType = /\bremote\b/i.test(location ?? '') ? 'remote' : null;
      out.push({
        externalId,
        url,
        title,
        location,
        workplaceType,
        postedAt: null,
        changeKey: `${cleanText(job.updated_at, 40) ?? ''}|${title}|${location ?? ''}`,
        description: null,
      });
    }
    return out;
  },
  parseDetail(json) {
    if (!isRecord(json) || typeof json.content !== 'string') return null;
    return htmlToText(json.content) || null;
  },
};

const lever: Adapter = {
  provider: 'lever',
  needsDetail: false,
  listUrl: (board) => `https://api.lever.co/v0/postings/${encodeURIComponent(board)}?mode=json&limit=100`,
  detailUrl: () => {
    throw new Error('lever lists descriptions; no detail call');
  },
  parseDetail: () => null,
  parseList(json) {
    if (!Array.isArray(json)) throw new Error('unexpected lever list');
    const out: Posting[] = [];
    for (const job of json) {
      if (!isRecord(job)) continue;
      const url = httpUrl(job.hostedUrl);
      const title = cleanText(job.text, TITLE_MAX);
      const externalId = cleanText(job.id, 80);
      if (!url || !title || !externalId) continue;
      const categories = isRecord(job.categories) ? job.categories : {};
      const location = cleanText(categories.location, LOCATION_MAX);
      const workplaceType = workplaceFrom(job.workplaceType);
      const description = cleanText(job.descriptionPlain, DESCRIPTION_MAX);
      out.push({
        externalId,
        url,
        title,
        location,
        workplaceType,
        postedAt: isoFromMs(job.createdAt),
        // The description is deliberately left out of the change key: hashing a full
        // description for every posting on every scan costs CPU (ADR-025 5c). Lever has
        // no documented updated_at, so a text-only edit is caught on the next title,
        // location or length change.
        changeKey: `${title}|${location ?? ''}|${workplaceType ?? ''}|${description?.length ?? 0}`,
        description,
      });
    }
    return out;
  },
};

const ashby: Adapter = {
  provider: 'ashby',
  needsDetail: false,
  listUrl: (board) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`,
  detailUrl: () => {
    throw new Error('ashby lists descriptions; no detail call');
  },
  parseDetail: () => null,
  parseList(json) {
    if (!isRecord(json) || !Array.isArray(json.jobs)) throw new Error('unexpected ashby list');
    const out: Posting[] = [];
    for (const job of json.jobs) {
      if (!isRecord(job) || job.isListed === false) continue;
      const url = httpUrl(job.jobUrl);
      const title = cleanText(job.title, TITLE_MAX);
      if (!url || !title) continue;
      const externalId = cleanText(job.id, 80) ?? url.toString();
      const location = cleanText(job.location, LOCATION_MAX);
      const workplaceType = workplaceFrom(job.workplaceType);
      const publishedAt = isoFromString(job.publishedAt);
      const description = cleanText(job.descriptionPlain, DESCRIPTION_MAX);
      out.push({
        externalId,
        url,
        title,
        location,
        workplaceType,
        postedAt: publishedAt,
        changeKey: `${publishedAt ?? ''}|${title}|${location ?? ''}`,
        description,
      });
    }
    return out;
  },
};

const SMARTRECRUITERS_PAGE = 100;

const joinPlace = (...parts: unknown[]): string | null =>
  cleanText(
    parts
      .map((p) => cleanText(p, LOCATION_MAX))
      .filter((p): p is string => p !== null)
      .join(', '),
    LOCATION_MAX,
  );

const smartrecruiters: Adapter = {
  provider: 'smartrecruiters',
  needsDetail: true,
  listUrl: (board) =>
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings?limit=${SMARTRECRUITERS_PAGE}&offset=0`,
  detailUrl: (board, externalId) =>
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings/${encodeURIComponent(externalId)}`,
  isComplete(json) {
    if (!isRecord(json) || !Array.isArray(json.content)) return false;
    const total = typeof json.totalFound === 'number' ? json.totalFound : Infinity;
    return json.content.length >= total;
  },
  parseList(json) {
    if (!isRecord(json) || !Array.isArray(json.content)) throw new Error('unexpected smartrecruiters list');
    const out: Posting[] = [];
    for (const job of json.content) {
      if (!isRecord(job)) continue;
      const externalId = cleanText(job.id, 80);
      const title = cleanText(job.name, TITLE_MAX);
      const company = isRecord(job.company) ? job.company : {};
      const companyId = cleanText(company.identifier, 100);
      if (!externalId || !title || !companyId || !isValidBoard(companyId)) continue;
      // The list carries no public link; this is the documented shape of the posting page.
      const url = httpUrl(
        `https://jobs.smartrecruiters.com/${encodeURIComponent(companyId)}/${encodeURIComponent(externalId)}`,
      );
      if (!url) continue;
      const loc = isRecord(job.location) ? job.location : {};
      const location =
        cleanText(loc.fullLocation, LOCATION_MAX) ?? joinPlace(loc.city, loc.region, loc.country);
      const workplaceType: WorkplaceType | null =
        loc.remote === true ? 'remote' : loc.hybrid === true ? 'hybrid' : null;
      const releasedDate = isoFromString(job.releasedDate);
      out.push({
        externalId,
        url,
        title,
        location,
        workplaceType,
        postedAt: releasedDate,
        changeKey: `${releasedDate ?? ''}|${title}|${location ?? ''}|${workplaceType ?? ''}`,
        description: null,
      });
    }
    return out;
  },
  parseDetail(json) {
    if (!isRecord(json) || !isRecord(json.jobAd) || !isRecord(json.jobAd.sections)) return null;
    const sections = json.jobAd.sections;
    const parts: string[] = [];
    for (const name of ['companyDescription', 'jobDescription', 'qualifications', 'additionalInformation']) {
      const section = sections[name];
      if (!isRecord(section) || typeof section.text !== 'string') continue;
      const title = cleanText(section.title, 200);
      const text = htmlToText(section.text);
      if (text) parts.push(title ? `${title}: ${text}` : text);
    }
    const joined = parts.join('\n\n').slice(0, DESCRIPTION_MAX);
    return joined || null;
  },
};

const workable: Adapter = {
  provider: 'workable',
  needsDetail: false,
  listUrl: (board) =>
    `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(board)}?details=true`,
  detailUrl: () => {
    throw new Error('workable lists descriptions; no detail call');
  },
  parseDetail: () => null,
  parseList(json) {
    if (!isRecord(json) || !Array.isArray(json.jobs)) throw new Error('unexpected workable list');
    const out: Posting[] = [];
    for (const job of json.jobs) {
      if (!isRecord(job)) continue;
      const url = httpUrl(job.url) ?? httpUrl(job.shortlink);
      const title = cleanText(job.title, TITLE_MAX);
      const externalId = cleanText(job.shortcode, 80) ?? cleanText(job.code, 80);
      if (!url || !title || !externalId) continue;
      const firstPlace = Array.isArray(job.locations)
        ? job.locations.find((l) => isRecord(l) && l.hidden !== true)
        : undefined;
      const location = isRecord(firstPlace)
        ? joinPlace(firstPlace.city, firstPlace.region, firstPlace.country)
        : joinPlace(job.city, job.state, job.country);
      const workplaceType: WorkplaceType | null = job.telecommuting === true ? 'remote' : null;
      const published = isoFromString(job.published_on) ?? isoFromString(job.created_at);
      const description = typeof job.description === 'string' ? htmlToText(job.description) || null : null;
      out.push({
        externalId,
        url,
        title,
        location,
        workplaceType,
        postedAt: published,
        changeKey: `${published ?? ''}|${title}|${location ?? ''}|${workplaceType ?? ''}|${description?.length ?? 0}`,
        description,
      });
    }
    return out;
  },
};

/** A DNS label: the company's Recruitee subdomain. */
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Recruitee writes times as `2026-12-04 12:00:00 UTC`; ISO strings pass through. */
const recruiteeTime = (v: unknown): string | null =>
  typeof v === 'string'
    ? isoFromString(v.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/, '$1T$2Z'))
    : null;

const recruitee: Adapter = {
  provider: 'recruitee',
  needsDetail: false,
  acceptsBoard: (board) => HOST_LABEL.test(board),
  boardFromUrl(url) {
    const match = /^([a-z0-9-]+)\.recruitee\.com$/.exec(url.hostname.toLowerCase());
    return match?.[1] ?? null;
  },
  listUrl: (board) => {
    if (!HOST_LABEL.test(board)) throw new Error('recruitee board must be a host label');
    return `https://${board}.recruitee.com/api/offers/`;
  },
  detailUrl: () => {
    throw new Error('recruitee lists descriptions; no detail call');
  },
  parseDetail: () => null,
  parseList(json) {
    if (!isRecord(json) || !Array.isArray(json.offers)) throw new Error('unexpected recruitee list');
    const out: Posting[] = [];
    for (const job of json.offers) {
      if (!isRecord(job)) continue;
      if (typeof job.status === 'string' && job.status !== 'published') continue;
      const url = httpUrl(job.careers_url);
      const title = cleanText(job.title, TITLE_MAX);
      const externalId = cleanText(job.id, 80) ?? cleanText(job.slug, 80);
      if (!url || !title || !externalId) continue;
      const location = cleanText(job.location, LOCATION_MAX) ?? joinPlace(job.city, job.country);
      const workplaceType: WorkplaceType | null =
        job.remote === true
          ? 'remote'
          : job.hybrid === true
            ? 'hybrid'
            : job.on_site === true
              ? 'onsite'
              : null;
      const parts = [job.description, job.requirements]
        .map((h) => (typeof h === 'string' ? htmlToText(h) : ''))
        .filter((t) => t !== '');
      const description = parts.join('\n\n').slice(0, DESCRIPTION_MAX) || null;
      const updated = recruiteeTime(job.updated_at);
      out.push({
        externalId,
        url,
        title,
        location,
        workplaceType,
        postedAt: recruiteeTime(job.published_at),
        changeKey: `${updated ?? ''}|${title}|${location ?? ''}|${workplaceType ?? ''}`,
        description,
      });
    }
    return out;
  },
};

export const ADAPTERS: Record<Provider, Adapter> = {
  greenhouse,
  lever,
  ashby,
  smartrecruiters,
  workable,
  recruitee,
};

export const PROVIDERS = Object.keys(ADAPTERS) as Provider[];

export const isProvider = (v: string): v is Provider => Object.hasOwn(ADAPTERS, v);
