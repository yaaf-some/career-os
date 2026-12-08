// @vitest-environment node
/**
 * CSP / Trusted Types: untrusted text is rendered only as React text nodes
 * (`lib/untrusted/UntrustedMarkdown`). This test keeps HTML and script sinks
 * out of the app, and inline scripts and styles out of `index.html`, so the
 * strict CSP and Trusted Types never meet a string sink.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webRoot = fileURLToPath(new URL('../..', import.meta.url));
const srcRoot = join(webRoot, 'src');
const thisFile = fileURLToPath(import.meta.url);

const SINKS: [string, RegExp][] = [
  ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
  ['innerHTML', /\binnerHTML\b/],
  ['outerHTML', /\bouterHTML\b/],
  ['insertAdjacentHTML', /\binsertAdjacentHTML\b/],
  ['document.write', /\bdocument\s*\.\s*write(?:ln)?\b/],
  ['setHTMLUnsafe', /\bsetHTMLUnsafe\b/],
  ['parseHTMLUnsafe', /\bparseHTMLUnsafe\b/],
  ['eval(', /\beval\s*\(/],
  ['new Function', /\bnew\s+Function\b/],
  ['srcdoc', /\bsrcdoc\b/i],
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && path !== thisFile ? [path] : [];
  });
}

function findSinks(text: string): string[] {
  return SINKS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

describe('no HTML sinks', () => {
  it('finds none in web/src', () => {
    const hits = sourceFiles(srcRoot).flatMap((path) =>
      findSinks(readFileSync(path, 'utf8')).map((sink) => `${relative(webRoot, path)}: ${sink}`),
    );
    expect(hits).toEqual([]);
  });

  it('catches a planted sink', () => {
    expect(findSinks('el.innerHTML = untrusted;')).toEqual(['innerHTML']);
    expect(findSinks('<div dangerouslySetInnerHTML={{ __html: x }} />')).toContain(
      'dangerouslySetInnerHTML',
    );
    expect(findSinks('window.eval(code)')).toEqual(['eval(']);
  });

  it('keeps index.html free of inline scripts and styles', () => {
    const html = readFileSync(join(webRoot, 'index.html'), 'utf8');
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/\bsrc=/);
      expect(body?.trim()).toBe('');
    }
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle=/i);
  });
});
