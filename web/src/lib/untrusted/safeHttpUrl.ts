/**
 * The one check for links built from untrusted or user-entered text (CSP / Trusted Types).
 * Returns the trimmed address when it parses as an absolute `http(s)` URL, else
 * `null`. `javascript:`, `data:`, protocol-relative and relative addresses are
 * refused.
 */
export function safeHttpUrl(
  raw: string | null | undefined,
  { httpsOnly = false }: { httpsOnly?: boolean } = {},
): string | null {
  const value = raw?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const allowed = httpsOnly ? url.protocol === 'https:' : url.protocol === 'https:' || url.protocol === 'http:';
  return allowed && url.host ? value : null;
}
