/**
 * A job's identity for deduplication: the posting URL with everything that does
 * not change which posting it is removed (scheme case, `www.`, fragment, tracking
 * parameters, trailing slash). Two links to one posting give one key.
 */

const TRACKING_PARAMS = new Set([
  'gclid',
  'fbclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'referrer',
  'source',
  'src',
  'trk',
]);

const isTracking = (name: string): boolean =>
  name.startsWith('utm_') || TRACKING_PARAMS.has(name.toLowerCase());

/** Returns a normalized http(s) URL, or null when the input is not an acceptable posting URL. */
export function parsePostingUrl(input: string): URL | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  // Credentials in a URL are never needed and are a phishing and leak risk.
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '') return null;
  return url;
}

export function canonicalKey(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const params = [...url.searchParams.entries()]
    .filter(([name]) => !isTracking(name))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : '';
  return `${host}${path}${query}`;
}

/** `https://www.acme.com/jobs/1` → `acme.com`, used as a company name when none is given. */
export function hostLabel(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, '');
}
