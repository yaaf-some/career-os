#!/usr/bin/env node
/**
 * Design tokens (primitives) codemod. Rewrites `web/src/**\/*.{ts,tsx}` in place and prints
 * every change it could not make. Deterministic: only exact matches change.
 *
 *   node scripts/tokens-codemod.mjs tokens   # -[var(--wp-x)] -> utility, var(--wp-x) -> var(--new)
 *   node scripts/tokens-codemod.mjs grid     # .5 spacing, [Npx] spacing, radii, font sizes
 *
 * Kept for later tickets: extend the maps rather than hand-editing classes.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../src/', import.meta.url).pathname;

/** Old `--wp-*` name -> [utility color name, CSS custom property]. */
const TOKENS = {
  canvas: ['canvas', '--bg-canvas'],
  paper: ['canvas', '--bg-canvas'],
  surface: ['surface', '--bg-surface'],
  raised: ['raised', '--bg-raised'],
  sidebar: ['sidebar', '--bg-sidebar'],
  hairline: ['hairline', '--border-hairline'],
  ink: ['primary', '--text-primary'],
  secondary: ['secondary', '--text-secondary'],
  muted: ['muted', '--text-muted'],
  accent: ['accent', '--accent'],
  'accent-ink': ['accent-ink', '--accent-ink'],
  'accent-soft': ['accent-soft', '--accent-soft'],
  'btn-bg': ['accent-strong', '--accent-strong'],
  'btn-ink': ['accent-ink', '--accent-ink'],
  good: ['good', '--status-good'],
  'good-soft': ['good-soft', '--status-good-soft'],
  bad: ['bad', '--status-bad'],
  'bad-soft': ['bad-soft', '--status-bad-soft'],
  warn: ['warn', '--status-warn'],
  'warn-soft': ['warn-soft', '--status-warn-soft'],
};

const SHADOWS = { 'shadow-sm': '', 'shadow-lg': 'shadow-overlay' };

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (/\.(tsx?|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

function tokens(src) {
  // Old shadow classes first: removed or mapped to the overlay shadow.
  // (Don't quote a wildcard class here: Tailwind scans this file and emits invalid CSS.)
  src = src.replace(
    /(\s?)([\w:-]*:)?shadow-\[var\(--wp-(shadow-sm|shadow-lg)\)\]/g,
    (m, space, variant, name) => {
      const to = SHADOWS[name];
      return to ? `${space}${variant ?? ''}${to}` : '';
    },
  );
  // Utility classes: <prefix>-[var(--wp-x)] -> <prefix>-<name>. Accent *text* uses
  // the stronger accent so it keeps 4.5:1.
  src = src.replace(
    /\b((?:[\w-]+:)*)([a-z]+(?:-[a-z]+)*)-\[var\(--wp-([a-z-]+)\)\]/g,
    (m, variants, prefix, name) => {
      const entry = TOKENS[name];
      if (!entry) return m;
      let util = entry[0];
      if (util === 'accent' && prefix === 'text') util = 'accent-strong';
      return `${variants}${prefix}-${util}`;
    },
  );
  // Bare var(--wp-x) in style props and color props.
  src = src.replace(/var\(--wp-([a-z-]+)\)/g, (m, name) => (TOKENS[name] ? `var(${TOKENS[name][1]})` : m));
  return src;
}

const SPACING =
  '(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|ms|me|gap|gap-x|gap-y|space-x|space-y|inset|inset-x|inset-y|top|bottom|left|right)';

function radius(px) {
  if (px <= 5) return 'rounded-sm';
  if (px <= 10) return 'rounded-md';
  return 'rounded-lg';
}

function grid(src) {
  // .5 steps -> next whole step (2px multiples -> 4px multiples).
  src = src.replace(
    new RegExp(`(^|[\\s"'\`:(])(-?)(${SPACING})-(\\d+)\\.5(?![\\d\\w])`, 'g'),
    (m, lead, neg, prop, n) => {
      return `${lead}${neg}${prop}-${Number(n) + 1}`;
    },
  );
  // [Npx] spacing -> nearest 4px step.
  src = src.replace(
    new RegExp(`(^|[\\s"'\`:(])(-?)(${SPACING})-\\[(\\d+(?:\\.\\d+)?)px\\]`, 'g'),
    (m, lead, neg, prop, px) => {
      return `${lead}${neg}${prop}-${Math.max(0, Math.round(Number(px) / 4))}`;
    },
  );
  // rounded-[Npx] and rounded-t-[Npx] -> sm / md / lg.
  src = src.replace(/\brounded(-[trblse]{1,2})?-\[(\d+)px\]/g, (m, side, px) =>
    radius(Number(px)).replace('rounded', `rounded${side ?? ''}`),
  );
  // Arbitrary font sizes.
  src = src.replace(/\btext-\[(10|11)px\]/g, 'text-2xs').replace(/\btext-\[15px\]/g, 'text-sm');
  return src;
}

const mode = process.argv[2];
const fn = { tokens, grid }[mode];
if (!fn) {
  console.error('usage: tokens-codemod.mjs tokens|grid');
  process.exit(2);
}
let changed = 0;
for (const file of files(ROOT)) {
  if (file.endsWith('index.css')) continue;
  const before = readFileSync(file, 'utf8');
  const after = fn(before);
  if (after !== before) {
    writeFileSync(file, after);
    changed += 1;
  }
}
console.log(`${mode}: ${changed} files changed`);
const leftover = files(ROOT)
  .flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line, i) => [file, i + 1, line]),
  )
  .filter(([file, , line]) =>
    mode === 'tokens'
      ? /--wp-/.test(line)
      : new RegExp(`${SPACING}-\\d+\\.5\\b|${SPACING}-\\[\\d|rounded[\\w-]*-\\[|text-\\[\\d`).test(line),
  );
for (const [file, n, line] of leftover) {
  if (/__tests__|\.test\./.test(file)) continue;
  console.log(`left: ${relative(ROOT, file)}:${n}: ${line.trim()}`);
}
