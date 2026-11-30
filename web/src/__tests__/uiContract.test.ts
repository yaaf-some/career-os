/**
 * EVO-12 UI design contract (see AGENTS.md "UI design contract"). Walks
 * `web/src` and fails on raw colors, inline token classes, off-grid spacing,
 * stray shadows and nested bordered cards.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : walk(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const FILES = walk(SRC).map((path) => ({
  rel: relative(SRC, path),
  lines: readFileSync(path, 'utf8').split('\n'),
}));

const SPACING =
  '(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|ms|me|gap|gap-x|gap-y|space-x|space-y)';
const PALETTE =
  'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|white|black';

interface Rule {
  name: string;
  pattern: RegExp;
  /** Files (relative to src) where the rule doesn't apply. */
  allow?: (rel: string, line: string) => boolean;
}

/** EVO-13 owns the triage verdict dock and the swipe stamps. */
const deckOwned = (rel: string, line: string) =>
  rel === 'features/triage/ActionDock.tsx' ||
  (rel === 'features/triage/TriageCard.tsx' && line.includes('border-[3px]'));

const RULES: Rule[] = [
  { name: 'raw hex color', pattern: /(?<![\w&/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?![\w-])/ },
  { name: 'rgb()/hsl() color', pattern: /\b(?:rgba?|hsla?)\(/ },
  {
    name: 'Tailwind palette color',
    pattern: new RegExp(
      `(?<![\\w-])(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|accent|caret|shadow)-(?:${PALETTE})(?:-\\d{2,3})?(?:/\\d+)?(?![\\w-])`,
    ),
  },
  {
    name: 'inline token class -[var(--…)]',
    pattern: /-\[var\(--(?!fit-)/,
  },
  { name: 'half-step spacing', pattern: new RegExp(`(?<![\\w-])-?${SPACING}-\\d+\\.5(?![\\d\\w])`) },
  { name: 'pixel spacing', pattern: new RegExp(`(?<![\\w-])-?${SPACING}-\\[\\d+(?:\\.\\d+)?px\\]`) },
  { name: 'arbitrary radius', pattern: /(?<![\w-])rounded(?:-[trblse]{1,2})?-\[\d+(?:\.\d+)?px\]/ },
  { name: 'radius outside sm/md/lg/full', pattern: /(?<![\w-])rounded(?:-[trblse]{1,2})?-(?:xs|xl|2xl|3xl|4xl)(?![\w-])/ },
  { name: 'arbitrary font size', pattern: /(?<![\w-])text-\[\d+(?:\.\d+)?(?:px|rem)\]/ },
  {
    // Controls take their height from the density tokens, so the 44px touch
    // floor and compact density reach all of them.
    name: 'per-call control height',
    pattern: /(?<![\w-])min-h-(?:7|8|9|10|11)(?![\w-])/,
  },
  {
    name: 'looping animation without motion-safe:',
    pattern: /(?<![\w:-])animate-(?:spin|pulse|ping|bounce)(?![\w-])/,
  },
  { name: 'transition-all', pattern: /(?<![\w-])transition-all(?![\w-])/ },
  {
    name: 'moving transition without a reduced-motion variant',
    pattern: /^(?!.*motion-reduce:).*(?<![\w-])(?:transition-transform|transition-\[(?:width|height|transform))/,
  },
  {
    // Three content sizes (text-2xl, text-sm, text-xs), so no view can use more.
    // The score figure is text-2xl, or a rem size computed by ScoreRing.
    name: 'font size outside the three content sizes',
    pattern: /(?<![\w-])text-(?:base|lg|xl|[3-9]xl)(?![\w-])/,
    allow: deckOwned,
  },
  {
    // Named exception: tab-bar labels. Keycaps use the .keycap class.
    name: 'text-2xs outside the tab bar',
    pattern: /(?<![\w-])text-2xs(?![\w-])/,
    allow: (rel, line) => rel === 'components/AppShell.tsx' && line.includes('flex-col'),
  },
  {
    name: 'font weight other than 400 or 500',
    pattern: /(?<![\w-])font-(?:thin|extralight|light|semibold|bold|extrabold|black)(?![\w-])/,
    allow: deckOwned,
  },
  {
    name: 'uppercase label',
    pattern: /(?<![\w:-])uppercase(?![\w-])/,
    allow: deckOwned,
  },
  {
    name: 'serif outside a page or job title (text-2xl)',
    pattern: /^(?!.*(?<![\w-])text-2xl(?![\w-])).*(?<![\w-])font-serif-title(?![\w-])/,
  },
  {
    // In Tailwind v4 `outline-none` sets --tw-outline-style: none, which
    // `focus-visible:outline-2` then reads, so the focus ring never shows.
    name: 'outline-none next to a focus-visible outline',
    pattern: /(?<![\w:-])outline-none(?![\w-]).*focus-visible:-?outline-|focus-visible:-?outline-.*(?<![\w:-])outline-none(?![\w-])/,
  },
  {
    name: 'shadow outside components/ui',
    pattern: /(?<![\w-])shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner|none|overlay)|-\[[^\]]+\])?(?=["'`\s]|$)/,
    allow: (rel) => rel.startsWith('components/ui/'),
  },
];

function violations(rule: Rule): string[] {
  const out: string[] = [];
  for (const { rel, lines } of FILES) {
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (rule.pattern.test(line) && !rule.allow?.(rel, line)) out.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}

describe('UI design contract', () => {
  it.each(RULES.map((r) => [r.name, r] as const))('no %s', (_name, rule) => {
    expect(violations(rule)).toEqual([]);
  });

  it('keeps fields at 16px on small screens, above the utilities that size them', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    const utilities = css.slice(css.indexOf('@layer utilities {'));
    expect(utilities).toMatch(
      /:root :is\(input:not\(\[type="checkbox"\], \[type="radio"\]\), select, textarea\) \{\s*font-size: max\(1rem, 16px\);/,
    );
  });

  it('has no bordered card nested inside another card in the same file', () => {
    const nested: string[] = [];
    const tag = /<(\/?)([A-Za-z][\w.]*)((?:[^<>]|=>|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*?)(\/?)>/gs;
    const isCard = (name: string, attrs: string) => {
      if (/^(PaperSheet|InsetGroup)$/.test(name)) return true;
      const cls = attrs.match(/className=(?:"[^"]*"|\{[^}]*\})/s)?.[0] ?? '';
      if (/paper-sheet|paper-floating/.test(cls)) return true;
      // Pills and chips (`rounded-full`) are not cards.
      return /(^|[\s"'`])border([\s"'`]|$)/.test(cls) && /rounded-(?!full)/.test(cls);
    };
    for (const { rel, lines } of FILES) {
      if (!rel.endsWith('.tsx')) continue;
      const src = lines.join('\n');
      const stack: { name: string; card: boolean }[] = [];
      for (const m of src.matchAll(tag)) {
        const [, close, name, attrs, self] = m;
        if (close) {
          while (stack.length && stack.pop()!.name !== name);
          continue;
        }
        const card = isCard(name, attrs);
        if (card && stack.some((s) => s.card)) {
          nested.push(`${rel}:${src.slice(0, m.index).split('\n').length}: <${name}>`);
        }
        if (!self) stack.push({ name, card });
      }
    }
    expect(nested).toEqual([]);
  });
});
