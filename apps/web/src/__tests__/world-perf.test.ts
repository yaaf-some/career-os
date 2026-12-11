import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_DIR = resolve(__dirname, '..');
const WORLD_DIR = join(SRC_DIR, 'app/world');

function walk(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

describe('WaterLine GPU rendering & lazy bundle invariants', () => {
  it('uses zero Gaussian blur filters, backdrop blurs, or oversized 1950px GPU layers in world/', () => {
    const files = walk(WORLD_DIR, ['.ts', '.tsx', '.css']);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} contains <feGaussianBlur`).not.toMatch(/<feGaussianBlur/i);
      expect(content, `${file} contains CSS filter blur`).not.toMatch(/filter:\s*blur\(/i);
      expect(content, `${file} contains backdrop-filter blur`).not.toMatch(/backdrop-filter:\s*blur\(/i);
      expect(content, `${file} contains hardcoded 1950px layer`).not.toMatch(/width:\s*1950px/i);
    }
  });

  it('keeps motion/react imports strictly isolated inside the lazy world/ chunk', () => {
    const files = walk(SRC_DIR, ['.ts', '.tsx']).filter(
      (f) => !f.startsWith(`${WORLD_DIR}/`) && !f.startsWith(`${join(SRC_DIR, '__tests__')}/`),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} imports motion outside lazy world/`).not.toMatch(
        /from\s+['"]motion(\/react)?['"]/,
      );
    }
  });
});
