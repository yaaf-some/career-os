import type { TemplateFamily } from '@/api/api';

/** The families the owner can write a template for, in the order the page shows them. */
export const FAMILIES: readonly TemplateFamily[] = ['default', 'platform', 'customer_facing'];

/** The name each family goes by on the page. */
export const FAMILY_LABEL: Record<TemplateFamily, string> = {
  default: 'Default',
  platform: 'Platform',
  customer_facing: 'Customer-facing',
};

/** The slots a template may use (docs/runbooks/tailoring.md). Written as plain text, never as markup. */
export const SLOT_LINE =
  'You can use {{company}}, {{title}}, {{bullets}}, {{why_company}} and {{closing}}. Use {{bullets}} once: the template writes the first "- " before it, and each later bullet gets its own line.';

export const MAX_PHRASES = 100;
export const MAX_PHRASE_LENGTH = 100;
export const MIN_BULLETS = 1;
export const MAX_BULLETS = 12;
export const MAX_BASELINE = 50;

/** The phrases typed in the field: one per line, trimmed, blank lines ignored. */
export function parsePhrases(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** The limit on the phrases, or null when they are within it. */
export function phrasesProblem(phrases: readonly string[]): string | null {
  if (phrases.length > MAX_PHRASES) {
    return `Up to ${MAX_PHRASES} phrases. Remove ${phrases.length - MAX_PHRASES} to save.`;
  }
  if (phrases.some((p) => p.length > MAX_PHRASE_LENGTH)) {
    return `Each phrase is up to ${MAX_PHRASE_LENGTH} characters.`;
  }
  return null;
}

/** The bullet limit typed in the field, or null when it is not a whole number from 1 to 12. */
export function parseMaxBullets(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= MIN_BULLETS && n <= MAX_BULLETS ? n : null;
}

/** A copy of the list with the item at `index` moved one place up (-1) or down (+1). Edges stay put. */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const out = [...list];
  const to = index + delta;
  if (index < 0 || index >= out.length || to < 0 || to >= out.length) return out;
  [out[index], out[to]] = [out[to]!, out[index]!];
  return out;
}
