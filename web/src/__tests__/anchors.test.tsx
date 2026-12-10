/**
 * Anchors under the owner's line (ADR-029): for each job just under the match floor, the one ask
 * that holds it there, and three honest answers. Synthetic data only.
 */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Reach } from '@/api/api';
import { anchorsFor, readPlan } from '@/app/anchors';
import { job, openApp } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const REACH: Reach = {
  profileLoaded: true,
  floor: 65,
  considered: 5,
  skills: [
    {
      skill: 'go',
      coverage: 'missing',
      opens: 2,
      lifts: 3,
      points: 30,
      jobs: [
        { id: 'x', title: 'Cloud Engineer', company: 'Example Cloud', from: 62.5, to: 76.5, must: true },
        { id: 'y', title: 'Junior SRE', company: null, from: 60, to: 66, must: false },
        { id: 'top', title: 'Platform Engineer', company: 'Example Cloud', from: 80, to: 84, must: true },
      ],
    },
    {
      skill: 'on-call',
      coverage: 'missing',
      opens: 2,
      lifts: 2,
      points: 18,
      jobs: [
        // y clears the floor higher with on-call than with Go, so on-call is its anchor.
        { id: 'y', title: 'Junior SRE', company: null, from: 60, to: 70, must: true },
        { id: 'z', title: 'Operations Engineer', company: 'Fixture Labs', from: 57, to: 66, must: true },
      ],
    },
    {
      skill: 'ci-cd',
      coverage: 'stretch',
      opens: 0,
      lifts: 1,
      points: 3,
      // Raises w, but not over the floor: no anchor.
      jobs: [{ id: 'w', title: 'Build Engineer', company: 'Fixture Labs', from: 55, to: 58, must: false }],
    },
  ],
};

describe('anchorsFor', () => {
  it('anchors each shallow job to the one skill that lifts it highest over the floor', () => {
    const { anchors, heldBy } = anchorsFor(REACH, new Set(['x', 'y', 'z', 'w']));
    expect(Object.fromEntries(heldBy)).toEqual({ x: 'go', y: 'on-call', z: 'on-call' });
    expect(anchors.map((a) => [a.skill, a.jobs.map((j) => j.id), a.musts])).toEqual([
      ['on-call', ['y', 'z'], 2],
      ['go', ['x'], 1],
    ]);
  });

  it('leaves out jobs that are not in the shallows, and jobs already over the floor', () => {
    const { anchors, heldBy } = anchorsFor(REACH, new Set(['top', 'z']));
    expect([...heldBy.keys()]).toEqual(['z']);
    expect(anchors).toHaveLength(1);
  });

  it('breaks a tie on height by must, then by name', () => {
    const one = (skill: string, must: boolean) => ({
      ...REACH.skills[0]!,
      skill,
      jobs: [{ id: 'q', title: 'Q', company: null, from: 60, to: 70, must }],
    });
    const tie: Reach = { ...REACH, skills: [one('b', false), one('c', true), one('a', true)] };
    expect(anchorsFor(tie, new Set(['q'])).heldBy.get('q')).toBe('a');
  });
});

const shallow = {
  jobs: [
    job({ id: 'x', title: 'Cloud Engineer', company: 'Example Cloud', matchScore: 62.5 }),
    job({ id: 'y', title: 'Junior SRE', matchScore: 60 }),
    job({ id: 'z', title: 'Operations Engineer', company: 'Fixture Labs', matchScore: 57 }),
  ],
  total: 3,
};

describe('anchors on Search', () => {
  it('names what holds each shallow job under, the most jobs first', async () => {
    await openApp('/search', { jobs: shallow, reach: REACH });
    const first = await screen.findByRole('region', { name: 'Held under by on-call' });
    expect(within(first).getByText(/holds two jobs under your line\. All of them call it a must\./)).toBeTruthy();
    expect(within(first).getByText('Junior SRE')).toBeTruthy();
    const go = screen.getByRole('region', { name: 'Held under by Go' });
    expect(within(go).getByText(/holds one job under your line\. The posting calls it a must\./)).toBeTruthy();

    const rows = screen.getByRole('region', { name: 'Shallows' });
    expect(within(rows).getAllByText('Held by on-call')).toHaveLength(2);
    expect(within(rows).getByText('Held by Go')).toBeTruthy();
    expect(screen.getByText('3 jobs. Nothing above your line yet, three just under it.')).toBeTruthy();
  });

  it('shows no anchors when no profile is loaded', async () => {
    await openApp('/search', { jobs: shallow });
    expect(await screen.findByRole('region', { name: 'Shallows' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: /Held under by/ })).toBeNull();
  });

  it('says how to add proof, and changes nothing', async () => {
    const triage = vi.spyOn(api, 'triage');
    await openApp('/search', { jobs: shallow, reach: REACH });
    const go = await screen.findByRole('region', { name: 'Held under by Go' });
    fireEvent.click(within(go).getByRole('button', { name: 'I have proof' }));
    expect(within(go).getByRole('status').textContent).toBe(
      'Add Go to your facts with a link to the proof, like a repo or a service you ran. Once it is in, this job rises on its own.',
    );
    expect(triage).not.toHaveBeenCalled();
  });

  it('keeps a plan on this device, and takes it off again', async () => {
    await openApp('/search', { jobs: shallow, reach: REACH });
    const go = await screen.findByRole('region', { name: 'Held under by Go' });
    fireEvent.click(within(go).getByRole('button', { name: "I'll work on it" }));
    expect(readPlan()).toEqual(['go']);
    const planned = within(go).getByRole('button', { name: 'On my plan' });
    expect(planned.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(planned);
    expect(readPlan()).toEqual([]);
    expect(within(go).getByRole('status').textContent).toBe('Go is off your plan.');
  });

  it('lets the held jobs sink only after a confirm, and passes on each one', async () => {
    const triage = vi.spyOn(api, 'triage').mockResolvedValue({ status: 'skip' });
    await openApp('/search', { jobs: shallow, reach: REACH });
    const held = await screen.findByRole('region', { name: 'Held under by on-call' });
    fireEvent.click(within(held).getByRole('button', { name: 'Let them sink' }));
    expect(triage).not.toHaveBeenCalled();
    expect(within(held).getByRole('status').textContent).toBe(
      'Pass on these two jobs? They go to the seabed, and you can put them back from there.',
    );
    fireEvent.click(within(held).getByRole('button', { name: 'Let them sink' }));
    expect(await within(held).findByText('Passed. They sank to the seabed.')).toBeTruthy();
    expect(triage.mock.calls).toEqual([
      ['y', 'skip'],
      ['z', 'skip'],
    ]);
  });

  it('keeps them when the confirm is turned down', async () => {
    const triage = vi.spyOn(api, 'triage');
    await openApp('/search', { jobs: shallow, reach: REACH });
    const held = await screen.findByRole('region', { name: 'Held under by on-call' });
    fireEvent.click(within(held).getByRole('button', { name: 'Let them sink' }));
    fireEvent.click(within(held).getByRole('button', { name: 'Keep them' }));
    expect(within(held).getByRole('button', { name: 'I have proof' })).toBeTruthy();
    expect(triage).not.toHaveBeenCalled();
  });
});
