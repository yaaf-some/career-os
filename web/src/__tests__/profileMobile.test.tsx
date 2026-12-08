import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '@/api/types';
import { searchJobs } from '@/components/paletteTargets';
import { shortcutLabel } from '@/components/shortcutLabel';
import type { FilesJob } from '@/features/profile/api';
import { matchJobs } from '@/features/profile/generated/GeneratedDocsPanel';
import { DENSITY_KEY, readDensity, saveDensity } from '@/features/settings/appearance/prefs';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('search', () => {
  const job: FilesJob = {
    job_id: '1',
    company: 'Acme',
    title: 'Platform Engineer',
    archived: false,
    latest_at: '2026-12-01T00:00:00Z',
    versions: [
      {
        run_id: 'run-1',
        number: 1,
        label: 'Principal pitch',
        tier: 'local',
        provider: 'manual',
        model: 'manual',
        resume_title: 'Resume — Acme',
        cover_letter_title: 'Cover Letter — Acme',
        resume_markdown: '# Resume',
        cover_letter_markdown: '# Cover Letter',
        has_resume_edits: false,
        has_cover_letter_edits: false,
        grounding_flags: [],
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ],
  };

  it('matches documents by company, role or version label', () => {
    expect(matchJobs([job], '')).toHaveLength(1);
    expect(matchJobs([job], 'acme engineer')).toHaveLength(1);
    expect(matchJobs([job], 'principal')).toHaveLength(1);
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
  const html = readFileSync(`${process.cwd()}/index.html`, 'utf8');
  const boot = readFileSync(`${process.cwd()}/public/boot.js`, 'utf8');

  it('survives blocked storage', () => {
    vi.stubGlobal('localStorage', undefined);
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readDensity()).toBe('comfortable');
    expect(() => saveDensity('compact')).not.toThrow();
    expect(document.documentElement.dataset.density).toBe('compact');
    delete document.documentElement.dataset.density;
  });

  it('is applied before paint with the same storage key', () => {
    expect(html).toContain('<script src="/boot.js"></script>');
    expect(boot).toContain(`localStorage.getItem('${DENSITY_KEY}')`);
    // The UI redesign brought the accent back as presets; appearance.test.tsx covers it.
    expect(boot).toContain("localStorage.getItem('career-os-accent')");
  });
});
