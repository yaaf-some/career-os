/** The strip on the job sheet: coverage per requirement, the scrub readout, and the filter reason. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type JobFit, type StripItem } from '@/api/api';
import { stripCounts } from '@/app/Strip';
import { detail, job, openJobList } from './harness';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LIST = { jobs: [job({ id: 'o1', title: 'Platform Engineer' })], total: 1 };

/** Opens the one job's sheet, as the wet note's "Read the posting" does. */
async function openStrip(data: Parameters<typeof openJobList>[0] = {}) {
  const spies = openJobList({ jobs: LIST, ...data });
  fireEvent.click(await screen.findByRole('button', { name: /Platform Engineer/ }));
  await screen.findByRole('heading', { name: 'Platform Engineer' });
  return spies;
}

const item = (
  skill: string,
  coverage: StripItem['coverage'],
  level: StripItem['level'] = 'must',
): StripItem => ({
  skill,
  level,
  years: null,
  quote: `we use ${skill}`,
  tags: coverage === 'unknown' ? [] : [skill.toLowerCase()],
  coverage,
});

const scored = (strip: StripItem[]): JobFit => ({
  profileLoaded: true,
  overriddenRule: null,
  fit: {
    verdict: 'score',
    score: 64,
    primaryRule: null,
    matchedRules: [],
    parts: [],
    gaps: [],
    flags: [],
    engineVersion: 1,
    createdAt: '2026-12-10T00:00:00.000Z',
  },
  strip,
  brief: null,
});

const STRIP = [
  item('Kubernetes', 'covered'),
  item('Terraform', 'stretch'),
  item('Go', 'missing', 'nice'),
  item('Teamwork', 'unknown'),
];

describe('stripCounts', () => {
  it('leaves unknown labels out of the bars and counts the covered ones', () => {
    const c = stripCounts(STRIP);
    expect(c.scored.map((s) => s.skill)).toEqual(['Kubernetes', 'Terraform', 'Go']);
    expect(c.covered).toBe(1);
    expect(c.unknown).toBe(1);
  });
});

describe('the strip on the job sheet', () => {
  it('shows one bar per scored requirement and how many are covered', async () => {
    await openStrip({
      fit: () => scored(STRIP),
      detail: (id) => detail({ id, matchScore: 64 }),
    });
    const group = await screen.findByRole('group', { name: /Requirements/ });
    const bars = within(group).getAllByRole('button');
    expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Kubernetes: covered',
      'Terraform: stretch',
      'Go: missing',
    ]);
    expect(screen.getByText('1 of 3')).toBeTruthy();
    expect(screen.getByText(/and 1 more the app cannot match to a skill/)).toBeTruthy();
    // The readout sits above the bars and opens on the count in words.
    const readout = document.querySelector('.readout')!;
    expect(readout.textContent).toMatch(/^1 covered, 1 stretch, 1 missing\. Run a finger along the bars/);
    expect(readout.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('reads a bar from the keyboard, quoting the posting as text', async () => {
    await openStrip({
      fit: () =>
        scored([
          item('Kubernetes', 'covered'),
          { ...item('Go', 'missing', 'nice'), quote: '<b>Go</b> a plus' },
        ]),
    });
    const group = await screen.findByRole('group', { name: /Requirements/ });
    const go = within(group).getByRole('button', { name: 'Go: missing' });
    fireEvent.click(go, { detail: 0 });
    expect(go.getAttribute('aria-pressed')).toBe('true');
    const readout = screen.getByText(/Missing: nothing in your facts backs this yet/).closest('p')!;
    expect(readout.textContent).toContain('(nice to have)');
    // The quote is shown as literal text, never parsed as markup.
    expect(readout.textContent).toContain('“<b>Go</b> a plus”');
    expect(readout.querySelector('b b')).toBeNull();
  });

  it('a finger drag picks the bar under it', async () => {
    await openStrip({
      fit: () => scored([item('A', 'covered'), item('B', 'stretch')]),
    });
    const group = await screen.findByRole('group', { name: /Requirements/ });
    group.getBoundingClientRect = () => ({
      left: 0,
      width: 200,
      top: 0,
      height: 80,
      right: 200,
      bottom: 80,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(group, { clientX: 20, pointerId: 1 });
    expect(within(group).getByRole('button', { name: 'A: covered' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.pointerMove(group, { clientX: 150, pointerId: 1 });
    expect(within(group).getByRole('button', { name: 'B: stretch' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByText(/A stretch: only lab or unfinished work backs it/)).toBeTruthy();
  });

  it('says why a posting was filtered, with no match number', async () => {
    await openStrip({
      detail: (id) => detail({ id, matchScore: 0 }),
      fit: () => ({
        profileLoaded: true,
        overriddenRule: null,
        fit: {
          verdict: 'drop',
          score: null,
          primaryRule: 'level_title',
          matchedRules: ['level_title'],
          parts: [],
          gaps: [],
          flags: [],
          engineVersion: 1,
          createdAt: '2026-12-10T00:00:00.000Z',
        },
        strip: [],
        brief: null,
      }),
    });
    expect(await screen.findByText('Filtered out')).toBeTruthy();
    expect(screen.getByText('its title is more senior than you target.')).toBeTruthy();
    expect(screen.queryByText(/match 0/)).toBeNull();
    expect(document.querySelector('.score')).toBeNull();
  });

  it('treats the previous drop as provisional when the score inputs changed', async () => {
    const previous = scored(STRIP);
    if (!previous.fit) throw new Error('expected a score fixture');
    const fit: JobFit = {
      ...previous,
      fit: { ...previous.fit, verdict: 'drop', score: null, primaryRule: 'level_title' },
      brief: {
        checked: 1,
        unchecked: [],
        point: null,
        gap: null,
        also: [],
        near: null,
        unquotable: false,
        findings: {
          version: 1,
          jobId: 'o1',
          sourceUrl: 'https://example.com/job',
          evidenceState: 'ready',
          scoreState: 'stale',
          verifiedRequirements: 1,
          staleRequirements: 0,
          strength: null,
          gap: null,
          angle: null,
        },
      },
    };
    await openStrip({ fit: () => fit, detail: (id) => detail({ id, matchScore: 0 }) });
    expect(await screen.findByText('Previous filter result — fit needs another look.')).toBeTruthy();
    expect(screen.queryByText('Filtered out')).toBeNull();
    expect(screen.queryByRole('button', { name: 'The filter was wrong' })).toBeNull();
  });

  it('"The filter was wrong" unfilters the job and refetches its fit; "Filter it again" undoes it', async () => {
    const dropped: JobFit = {
      profileLoaded: true,
      overriddenRule: null,
      fit: {
        verdict: 'drop',
        score: null,
        primaryRule: 'dealbreakers',
        matchedRules: ['dealbreakers'],
        parts: [],
        gaps: [],
        flags: [],
        engineVersion: 1,
        createdAt: '2026-12-10T00:00:00.000Z',
      },
      strip: [],
      brief: null,
    };
    const through: JobFit = { ...scored([item('Kubernetes', 'covered')]), overriddenRule: 'dealbreakers' };
    let state = dropped;
    const unfilter = vi.spyOn(api, 'unfilter').mockImplementation(async () => {
      state = through;
      return { unfiltered: true };
    });
    const refilter = vi.spyOn(api, 'refilter').mockImplementation(async () => {
      state = dropped;
      return { unfiltered: false };
    });
    await openStrip({ fit: () => state });
    fireEvent.click(await screen.findByRole('button', { name: 'The filter was wrong' }));
    expect(unfilter).toHaveBeenCalledWith('o1');
    expect(
      await screen.findByText(/You let this one through, though its title is in a field you ruled out/),
    ).toBeTruthy();
    expect(screen.getByRole('group', { name: /Requirements/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Filter it again' }));
    expect(refilter).toHaveBeenCalledWith('o1');
    expect(await screen.findByText('Filtered out')).toBeTruthy();
  });

  it('shows a failed overrule as an alert and keeps the card', async () => {
    vi.spyOn(api, 'unfilter').mockRejectedValue(new Error('offline'));
    await openStrip({
      fit: () => ({
        profileLoaded: true,
        overriddenRule: null,
        fit: {
          verdict: 'drop',
          score: null,
          primaryRule: 'pay',
          matchedRules: ['pay'],
          parts: [],
          gaps: [],
          flags: [],
          engineVersion: 1,
          createdAt: '2026-12-10T00:00:00.000Z',
        },
        strip: [],
        brief: null,
      }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'The filter was wrong' }));
    expect((await screen.findByRole('alert')).textContent).toContain('offline');
    expect(screen.getByText('Filtered out')).toBeTruthy();
  });

  it('shows nothing when no profile is loaded, and a note when requirements are not read yet', async () => {
    await openStrip();
    expect(screen.queryByRole('group', { name: /Requirements/ })).toBeNull();
    cleanup();
    vi.restoreAllMocks();
    await openStrip({ fit: () => scored([]) });
    expect(await screen.findByText('Its requirements are not read yet.')).toBeTruthy();
  });
});

it('does not count a non-selected ten-year requirement as fully covered by a skill fact', async () => {
  const rows = [
    item('Linux', 'covered'),
    { ...item('Terraform', 'covered'), years: 10, quote: 'Ten years of Terraform' },
  ];
  expect(stripCounts(rows)).toMatchObject({ covered: 1, yearsUnchecked: 1 });
  await openStrip({ fit: () => scored(rows), detail: (id) => detail({ id, matchScore: 80 }) });
  const bar = await screen.findByRole('button', { name: 'Terraform: skill evidence, years unchecked' });
  fireEvent.click(bar, { detail: 0 });
  expect(screen.getByText(/Skill evidence is present; requested duration not checked/)).toBeTruthy();
  expect(screen.getByText(/Ten years of Terraform/)).toBeTruthy();
});
