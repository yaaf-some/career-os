/**
 * The evidence check (ADR-022, docs/trust.md): a quote counts only if it occurs in the
 * posting after whitespace normalisation. Matching is case-sensitive. The stored quote and
 * offset always point into the raw posting text, never the normalised copy.
 */

export interface IndexedText {
  raw: string;
  /** Whitespace runs collapsed to one space, with leading and trailing whitespace removed. */
  norm: string;
  /** For each character of `norm`, its index in `raw`. */
  map: number[];
}

export function indexText(raw: string): IndexedText {
  let norm = '';
  const map: number[] = [];
  let pendingSpace = -1;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charAt(i);
    if (/\s/.test(ch)) {
      // Only a space between two words counts; the first whitespace index stands for the run.
      if (norm.length > 0 && pendingSpace < 0) pendingSpace = i;
      continue;
    }
    if (pendingSpace >= 0) {
      norm += ' ';
      map.push(pendingSpace);
      pendingSpace = -1;
    }
    norm += ch;
    map.push(i);
  }
  return { raw, norm, map };
}

export interface VerifiedQuote {
  /** The exact text from the posting, as it appears in `raw`. */
  quote: string;
  charOffset: number;
}

/** Returns the raw span for `quote`, or null when it does not occur in the posting. */
export function verifyQuote(text: IndexedText, quote: string): VerifiedQuote | null {
  const needle = indexText(quote).norm;
  if (needle.length === 0) return null;
  const idx = text.norm.indexOf(needle);
  if (idx < 0) return null;
  const start = text.map[idx];
  if (start === undefined) return null;
  const endNorm = idx + needle.length;
  const end = endNorm < text.map.length ? (text.map[endNorm] as number) : text.raw.length;
  const span = text.raw.slice(start, end).trimEnd();
  // Belt and braces: the raw span must normalise back to exactly the needle.
  if (indexText(span).norm !== needle) return null;
  return { quote: span, charOffset: start };
}
