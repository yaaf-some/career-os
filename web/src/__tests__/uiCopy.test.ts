/**
 * UI redesign: the agreed words (docs/design/README.md § Terminology). Old labels
 * must not come back as whole UI strings. Words inside longer phrases ("Not
 * found") are fine, and API values (`triage`, `shortlisted`) are not labels.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const SKIP = new Set(['api/types.ts', 'api/demoData.ts']);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : walk(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** A label is a whole quoted string, a JSX text node or a title/label prop. */
const BANNED: [string, RegExp][] = [
  ...['Triage', 'Files', 'Vibe', 'Culture', 'Interviewing', 'Recruiter screen', 'Found'].map(
    (word) => [word, new RegExp(`(['"\`]|>\\s*)${word}(['"\`]|\\s*<)`)] as [string, RegExp],
  ),
  ['Jobs as a page title', /title="Jobs"/],
  ['Jobs as a nav label', /label: 'Jobs', icon/],
  ['Saved as a stage', /id: 'saved', label: 'Saved'/],
];

const FILES = walk(SRC)
  .map((path) => ({ rel: relative(SRC, path), text: readFileSync(path, 'utf8') }))
  .filter(({ rel }) => !SKIP.has(rel));

describe('agreed UI words', () => {
  it.each(BANNED)('no %s label', (_name, pattern) => {
    const hits = FILES.flatMap(({ rel, text }) =>
      text
        .split('\n')
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && pattern.test(line))
        .map(({ line, i }) => `${rel}:${i + 1}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });

  it('catches the old labels it is meant to', () => {
    const triage = BANNED.find(([n]) => n === 'Triage')![1];
    expect(triage.test(`title="Triage"`)).toBe(true);
    expect(triage.test(`<span>Triage</span>`)).toBe(true);
    expect(triage.test(`'Back to triage'`)).toBe(false);
    expect(BANNED.find(([n]) => n === 'Found')![1].test(`title="Page not found"`)).toBe(false);
  });
});
