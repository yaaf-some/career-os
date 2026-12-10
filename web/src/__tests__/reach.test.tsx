/** "One skill away" on Search: hidden until it has something to say, then the best skill first. Synthetic data only. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reach } from '@/api/api';
import { job, openApp } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const jobs = { jobs: [job({ id: 'a', title: 'Platform Engineer' })], total: 1 };

const REACH: Reach = {
  profileLoaded: true,
  floor: 65,
  considered: 4,
  skills: [
    {
      skill: 'go',
      coverage: 'missing',
      opens: 2,
      lifts: 2,
      points: 28,
      jobs: [
        { id: 'x', title: 'Cloud Engineer', company: 'Example Cloud', from: 62.5, to: 76.5 },
        { id: 'y', title: 'Junior SRE', company: null, from: 60, to: 66 },
      ],
    },
    {
      skill: 'ci-cd',
      coverage: 'stretch',
      opens: 0,
      lifts: 1,
      points: 4,
      jobs: [{ id: 'z', title: 'Build Engineer', company: 'Fixture Labs', from: 70, to: 74 }],
    },
  ],
};

describe('one skill away', () => {
  it('stays hidden when no profile is loaded', async () => {
    await openApp('/search', { jobs });
    expect(await screen.findByText('Platform Engineer')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'One skill away' })).toBeNull();
  });

  it('leads with the skill that opens the most jobs, and lists the jobs it lifts', async () => {
    await openApp('/search', { jobs, reach: REACH });
    const region = await screen.findByRole('region', { name: 'One skill away' });
    expect(within(region).getByText('Project work in Go would bring two more jobs over 65.')).toBeTruthy();
    const summaries = region.querySelectorAll('summary');
    expect([...summaries].map((s) => s.textContent)).toEqual(['Goopens 2', 'CI/CDraises 1, lab only today']);
    fireEvent.click(summaries[0]!);
    expect(within(region).getByText('Cloud Engineer')).toBeTruthy();
    expect(within(region).getByText('63 to 77').className).toBe('r-match up');
  });

  it('says plainly when no single skill clears the floor', async () => {
    await openApp('/search', { jobs, reach: { ...REACH, skills: [REACH.skills[1]!] } });
    const region = await screen.findByRole('region', { name: 'One skill away' });
    expect(within(region).getByText('No single skill brings a job over 65 yet. CI/CD raises the most matches.')).toBeTruthy();
  });
});
