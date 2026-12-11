import type { StripItem } from '@/api/api';

export type MarkKind = 'covered' | 'stretch' | 'missing';

/** A run of posting text, marked when it is a requirement's quote. */
export interface Run {
  text: string;
  mark?: { kind: MarkKind; skill: string };
}

/**
 * Split one paragraph of a posting into runs, marking each scored requirement's quote where it
 * appears. Quotes are verbatim from the raw posting (the extraction keeps only those), so an exact
 * match is the rule; one that is not found here (it spans paragraphs, or the text was cleaned) is
 * simply not marked. Overlaps keep the earlier, then the longer, quote. The result is plain text
 * runs: posting text is external data and is never rendered as markup (docs/trust.md).
 */
export function markParagraph(paragraph: string, items: readonly StripItem[]): Run[] {
  const found: { start: number; end: number; kind: MarkKind; skill: string }[] = [];
  for (const item of items) {
    if (item.coverage === 'unknown') continue;
    const quote = item.quote.trim();
    if (quote.length < 3) continue;
    const start = paragraph.indexOf(quote);
    if (start < 0) continue;
    found.push({ start, end: start + quote.length, kind: item.coverage, skill: item.skill });
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);

  const runs: Run[] = [];
  let at = 0;
  for (const f of found) {
    if (f.start < at) continue;
    if (f.start > at) runs.push({ text: paragraph.slice(at, f.start) });
    runs.push({ text: paragraph.slice(f.start, f.end), mark: { kind: f.kind, skill: f.skill } });
    at = f.end;
  }
  if (at < paragraph.length) runs.push({ text: paragraph.slice(at) });
  return runs;
}

/** How many of the items' quotes were found somewhere in the paragraphs, by kind. */
export function markedCounts(
  paragraphs: readonly string[],
  items: readonly StripItem[],
): Record<MarkKind, number> {
  const counts: Record<MarkKind, number> = { covered: 0, stretch: 0, missing: 0 };
  const skills = new Set<string>();
  for (const p of paragraphs) {
    for (const r of markParagraph(p, items)) {
      if (r.mark && !skills.has(r.mark.skill)) {
        skills.add(r.mark.skill);
        counts[r.mark.kind] += 1;
      }
    }
  }
  return counts;
}
