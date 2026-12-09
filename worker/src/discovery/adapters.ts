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
 */
import { parsePostingUrl } from '../lib/canonical';

export type Provider = 'greenhouse' | 'lever' | 'ashby';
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

export interface Adapter {
  readonly provider: Provider;
  /** True when descriptions need a separate detail call for new or changed postings. */
  readonly needsDetail: boolean;
  listUrl(board: string): string;
  parseList(json: unknown): Posting[];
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
  const cleaned = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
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

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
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

export const ADAPTERS: Record<Provider, Adapter> = { greenhouse, lever, ashby };

export const isProvider = (v: string): v is Provider => v === 'greenhouse' || v === 'lever' || v === 'ashby';
