/** Wording and links for the sources screen. */
import { buildXSearchUrl, DEFAULT_X_SEARCH_PRESETS } from '@/lib/twitterSearch';
import type { ScanCounts } from './api';

/** A scan error in plain words. The raw text stays available beside it. */
export function plainScanError(raw: string): string {
  if (/SCANNER_URL/.test(raw)) return "The scanner isn't set up, so boards can't be scanned.";
  if (/scanner sidecar/i.test(raw)) {
    return "Career OS couldn't reach its scanner service. Try again in a minute.";
  }
  const status = Number(/\bHTTP (\d{3})\b/.exec(raw)?.[1] ?? 0);
  if (status === 404 || status === 410 || /no job board at/i.test(raw)) {
    return "The job board wasn't found. Check the board address.";
  }
  if (status === 401 || status === 403) return 'The job board refused the request.';
  if (status === 429) return 'The job board asked us to slow down. Try again later.';
  if (status >= 500) return 'The job board is having problems. Try again later.';
  if (/timed? ?out|abort/i.test(raw)) return 'The job board took too long to answer.';
  if (/no provider matched|unknown provider|cannot derive|untrusted|HTTPS|invalid URL/i.test(raw)) {
    return "Career OS can't read a job board at this address. Check the address and provider.";
  }
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network/i.test(raw)) {
    return "Couldn't connect to the job board.";
  }
  return 'The last scan of this board failed.';
}

const REASONS: Record<string, string> = {
  TITLE_MISSING: 'No job title',
  TITLE_NOT_TARGET: "Title isn't one you're looking for",
  TITLE_EXCLUDED_SENIORITY: 'Seniority you excluded',
  TITLE_EXCLUDED_DOMAIN: 'Field you excluded',
  LOCATION_MISSING_STRICT: 'No location listed',
  LOCATION_NON_US: 'Outside the US',
  LOCATION_NOT_REMOTE_OR_LA_OC: 'Not remote or in your areas',
  YOE_ABOVE_MAX: 'Asks for more experience than your limit',
  SOCIAL_FOR_HIRE: 'Someone looking for work, not a job',
  SOCIAL_NOT_HIRING: 'Not a job posting',
};

export const filterReason = (code: string): string => REASONS[code] ?? 'Rejected by a filter';

export function countsLine(c: ScanCounts): string {
  const parts = [`${c.fetched} found`, `${c.ingested} new`, `${c.filtered} filtered out`];
  if (c.duplicates > 0) parts.push(`${c.duplicates} already saved`);
  return parts.join(' · ');
}

export function timeAgo(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return 'at an unknown time';
  const minutes = Math.round((now - then) / 60_000);
  if (minutes < 1) return 'just now';
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (minutes < 60) return format.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return format.format(-hours, 'hour');
  return format.format(-Math.round(hours / 24), 'day');
}

/** The URL if it is an ordinary web link, else null. For links built from board data. */
export function webLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

export function searchLinks(query: string): { label: string; href: string }[] {
  const q = new URLSearchParams({ q: query }).toString();
  const keywords = new URLSearchParams({ keywords: query }).toString();
  return [
    { label: 'X', href: `https://x.com/search?${q}&src=typed_query&f=live` },
    { label: 'Google', href: `https://www.google.com/search?${q}` },
    { label: 'LinkedIn', href: `https://www.linkedin.com/jobs/search/?${keywords}` },
  ];
}

export const starterSearches = () =>
  DEFAULT_X_SEARCH_PRESETS.map((preset) => ({
    label: preset.label,
    query: new URL(buildXSearchUrl(preset)).searchParams.get('q') ?? '',
  }));

export const PROVIDERS = [
  { value: 'auto', label: 'Detect from the address' },
  { value: 'greenhouse', label: 'Greenhouse' },
  { value: 'ashby', label: 'Ashby' },
  { value: 'lever', label: 'Lever' },
  { value: 'workday', label: 'Workday' },
  { value: 'smartrecruiters', label: 'SmartRecruiters' },
  { value: 'workable', label: 'Workable' },
  { value: 'bamboohr', label: 'BambooHR' },
  { value: 'rippling', label: 'Rippling' },
  { value: 'paylocity', label: 'Paylocity' },
];

export const providerLabel = (provider: string): string =>
  provider === 'auto'
    ? 'Auto'
    : (PROVIDERS.find((p) => p.value === provider)?.label ?? provider);

export function isAshbyAddress(url: string): boolean {
  try {
    return new URL(url.trim()).hostname === 'jobs.ashbyhq.com';
  } catch {
    return false;
  }
}

/** Whether the embedded-board option applies to what is in the form. */
export const canUseAshbyEmbed = (provider: string, url: string): boolean =>
  provider === 'ashby' || ((provider === 'auto' || provider === 'custom') && isAshbyAddress(url));
