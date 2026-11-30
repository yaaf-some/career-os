/**
 * UI design contract (EVO-22; see AGENTS.md "UI Design Contract"). Walks
 * `web/src` and fails on raw colors, inline token classes, off-grid spacing,
 * stray shadows or glass and nested bordered cards.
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

/** The deck's swipe stamps until EVO-22 PR 4 replaces them with an edge glow. */
const deckStamps = (rel: string, line: string) =>
  rel === 'features/triage/TriageCard.tsx' && line.includes('border-[3px]');

/** The shell may use the canvas and floating elevation and the glass. */
const uiOrShell = (rel: string) => rel.startsWith('components/ui/') || rel === 'components/AppShell.tsx';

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
  { name: 'radius outside sm/md/lg/xl/full', pattern: /(?<![\w-])rounded(?:-[trblse]{1,2})?-(?:xs|2xl|3xl|4xl)(?![\w-])/ },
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
    // Content sizes: text-2xl (serif titles), text-base (lead lines), text-sm,
    // text-xs. The score figure is text-2xl, or a rem size computed by ScoreRing.
    name: 'font size outside the content sizes',
    pattern: /(?<![\w-])text-(?:lg|xl|[3-9]xl)(?![\w-])/,
    allow: deckStamps,
  },
  {
    // Named exception: tab-bar (dock) labels. Keycaps use the .keycap class.
    name: 'text-2xs outside the tab bar',
    pattern: /(?<![\w-])text-2xs(?![\w-])/,
    allow: (rel, line) => rel === 'components/AppShell.tsx' && line.includes('flex-col'),
  },
  {
    name: 'font weight other than 400, 500 or 600',
    pattern: /(?<![\w-])font-(?:thin|extralight|light|bold|extrabold|black)(?![\w-])/,
    allow: deckStamps,
  },
  {
    name: 'uppercase label',
    pattern: /(?<![\w:-])uppercase(?![\w-])/,
    allow: deckStamps,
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
    // Raw shadows are for small details inside primitives (a switch thumb).
    name: 'raw shadow outside components/ui',
    pattern: /(?<![\w-])shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner|none)|-\[[^\]]+\])?(?=["'`\s]|$)/,
    allow: (rel) => rel.startsWith('components/ui/'),
  },
  {
    // Cards get their elevation from the Card/PaperSheet primitive.
    name: 'card elevation outside components/ui',
    pattern: /(?<![\w-])shadow-card(?![\w-])/,
    allow: (rel) => rel.startsWith('components/ui/'),
  },
  {
    name: 'canvas, floating or overlay elevation outside components/ui and the shell',
    pattern: /(?<![\w-])shadow-(?:canvas|floating|overlay)(?![\w-])/,
    allow: uiOrShell,
  },
  {
    // Frosted glass only on floating chrome, so scrolling content stays fast.
    name: 'glass outside components/ui and the shell',
    pattern: /(?<![\w-])(?:backdrop-blur(?:-[\w[\]]+)?|glass)(?=["'`\s]|$)/,
    allow: uiOrShell,
  },
];

/** Strings each rule must catch, so a loosened rule can't pass silently. */
const MUST_CATCH: Record<string, string[]> = {
  'radius outside sm/md/lg/xl/full': ['rounded-2xl', 'rounded-t-3xl', 'rounded-xs'],
  'font size outside the content sizes': ['text-lg', 'text-xl', 'text-3xl'],
  'font weight other than 400, 500 or 600': ['font-bold', 'font-light', 'font-black'],
  'raw shadow outside components/ui': ['shadow-lg', 'shadow-sm', 'shadow', 'shadow-[0_1px_2px_red]'],
  'card elevation outside components/ui': ['shadow-card'],
  'canvas, floating or overlay elevation outside components/ui and the shell': [
    'shadow-floating',
    'shadow-canvas',
  ],
  'glass outside components/ui and the shell': ['backdrop-blur-md', 'glass', 'backdrop-blur'],
};

/** Neighbours the contract allows, which no rule may catch. */
const MUST_ALLOW = ['rounded-xl', 'rounded-lg', 'text-base', 'font-semibold', 'shadow-card-x', 'glassy'];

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

  it.each(Object.entries(MUST_CATCH))('rule "%s" catches its banned neighbours', (name, samples) => {
    const rule = RULES.find((r) => r.name === name);
    expect(rule, name).toBeDefined();
    for (const sample of samples) expect(rule!.pattern.test(`className="${sample}"`), sample).toBe(true);
  });

  it('allows the classes the contract allows', () => {
    for (const sample of MUST_ALLOW) {
      const caught = RULES.filter((r) => r.pattern.test(`className="${sample}"`)).map((r) => r.name);
      expect(caught, sample).toEqual([]);
    }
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
