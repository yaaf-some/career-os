import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '@/api/types';
import { searchJobs } from '@/components/paletteTargets';
import { shortcutLabel } from '@/components/shortcutLabel';
import type { FilesJob } from '@/features/files/api';
import { matchJobs } from '@/features/files/generated/GeneratedDocsPanel';
import { ACCENTS, ACCENT_KEY, DENSITY_KEY, readAccent, saveDensity } from '@/features/settings/appearance/prefs';
import { testingWindowLabel, withGoogleAccount } from '@/features/settings/connections/google';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Google links', () => {
  it('adds authuser before the fragment, only when the address is known', () => {
    expect(withGoogleAccount('https://mail.google.com/mail/#drafts', 'you@example.com')).toBe(
      'https://mail.google.com/mail/?authuser=you%40example.com#drafts',
    );
    expect(withGoogleAccount('https://drive.google.com/drive/recent', null)).toBe(
      'https://drive.google.com/drive/recent',
    );
  });

  it('never sends the address anywhere but Google', () => {
    for (const url of ['https://example.com/doc', 'https://google.com.example.com/x', 'https://']) {
      expect(withGoogleAccount(url, 'you@example.com')).toBe(url);
    }
  });

  it('names the time left in the weekly sign-in window', () => {
    expect(testingWindowLabel(null)).toBe('Unknown');
    expect(testingWindowLabel(0)).toBe('Expired or about to');
    expect(testingWindowLabel(1)).toBe('1 hour left');
    expect(testingWindowLabel(23)).toBe('23 hours left');
    expect(testingWindowLabel(30)).toBe('1 day left');
    expect(testingWindowLabel(167)).toBe('6 days left');
  });
});

describe('search', () => {
  const doc = { artifact_id: 'a', kind: 'resume_doc' as const, url: 'https://x', created_at: 'x' };
  const job: FilesJob = {
    job_id: '1',
    company: 'Acme',
    title: 'Platform Engineer',
    archived: false,
    latest_at: 'x',
    versions: [],
    loose_docs: [{ ...doc, title: 'Spare draft' }],
  };

  it('matches documents by company, role or file name', () => {
    expect(matchJobs([job], '')).toHaveLength(1);
    expect(matchJobs([job], 'acme engineer')).toHaveLength(1);
    expect(matchJobs([job], 'spare')).toHaveLength(1);
    expect(matchJobs([job], 'acme designer')).toHaveLength(0);
  });

  it('finds jobs by title and company, and nothing for an empty query', () => {
    const jobs = Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      title: 'Engineer',
      company: i === 3 ? 'Globex' : 'Acme',
    })) as JobSummary[];
    expect(searchJobs(jobs, ' ')).toEqual([]);
    expect(searchJobs(jobs, 'engineer')).toHaveLength(8);
    expect(searchJobs(jobs, 'globex eng').map((j) => j.id)).toEqual(['3']);
  });
});

describe('shortcut label', () => {
  it('shows ⌘ only on Apple platforms', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' });
    expect(shortcutLabel()).toBe('⌘K');
    vi.stubGlobal('navigator', { platform: 'Linux x86_64' });
    expect(shortcutLabel()).toBe('Ctrl K');
  });
});

describe('appearance preferences', () => {
  const css = readFileSync(`${process.cwd()}/src/index.css`, 'utf8');
  const html = readFileSync(`${process.cwd()}/index.html`, 'utf8');
  const boot = readFileSync(`${process.cwd()}/public/boot.js`, 'utf8');

  it('survives blocked storage', () => {
    vi.stubGlobal('localStorage', undefined);
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readAccent()).toBe('terracotta');
    expect(() => saveDensity('compact')).not.toThrow();
    expect(document.documentElement.dataset.density).toBe('compact');
    delete document.documentElement.dataset.density;
  });

  it('is applied before paint with the same storage keys', () => {
    expect(html).toContain('<script src="/boot.js"></script>');
    expect(boot).toContain(`localStorage.getItem('${ACCENT_KEY}')`);
    expect(boot).toContain(`localStorage.getItem('${DENSITY_KEY}')`);
  });

  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const pair = (block: string, token: string) => {
    const match = block.match(new RegExp(`${token}: light-dark\\((#\\w{6}), (#\\w{6})\\)`));
    if (!match) throw new Error(`${token} not found`);
    return [match[1], match[2]];
  };

  it.each(ACCENTS.map((a) => a.value))('%s is readable in light and dark', (accent) => {
    const start = css.indexOf(`[data-accent-swatch="${accent}"] {`);
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf('}', start));
    const root = css.slice(0, css.indexOf('}'));
    const color = pair(block, '--wp-accent');
    const ink = pair(block, '--wp-accent-ink');
    for (const token of ['--wp-surface', '--wp-canvas']) {
      const paper = pair(root, token);
      for (const mode of [0, 1]) expect(contrast(color[mode], paper[mode])).toBeGreaterThanOrEqual(4.5);
    }
    for (const mode of [0, 1]) expect(contrast(color[mode], ink[mode])).toBeGreaterThanOrEqual(4.5);
  });
});
