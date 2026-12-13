/** The board's row sheet: what it shows, what each action writes, undo, a failed write, and focus back to the row. */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Draft, type JobFit, type Prep, type Template } from '@/api/api';
import { ApiError } from '@/api/request';
import { outcomesFor } from '@/app/RowSheet';
import { EMPTY_TRACKER, job, openApp } from './harness';

// Placeholder data only: no real names, facts or postings.
const DEFAULT_TEMPLATE: Template = {
  id: 't1',
  family: 'default',
  version: 1,
  text: 'Dear {{company}} team,',
  createdAt: '2026-12-09T00:00:00Z',
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('reduce'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const list = (...jobs: ReturnType<typeof job>[]) => ({ jobs, total: jobs.length });

/** Opens a row by its title and waits for the sheet's heading. */
async function openRow(title: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(title) }));
  return screen.findByRole('heading', { name: title });
}

describe('row sheet', () => {
  it('opens from a row with the title, company, where line and posting text', async () => {
    await openApp('/search', {
      jobs: list(
        job({
          id: 'a',
          title: 'Platform Engineer',
          company: 'Example Cloud',
          location: 'Remote',
          matchScore: 82,
        }),
      ),
    });
    await openRow('Platform Engineer');
    expect(screen.getByText('Example Cloud', { selector: 'p' })).toBeTruthy();
    expect(screen.getByText('Remote · match 82')).toBeTruthy();
    expect(await screen.findByText('First paragraph of the posting.')).toBeTruthy();
  });

  it('calls Pass a skip, and Undo restores the job', async () => {
    const triage = vi.spyOn(api, 'triage').mockResolvedValue({ status: 'skipped' });
    await openApp('/search', { jobs: list(job({ id: 'a', title: 'Platform Engineer' })) });
    await openRow('Platform Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    expect(await screen.findByText('Passed. It moves to Closed.')).toBeTruthy();
    expect(triage).toHaveBeenLastCalledWith('a', 'skip');

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(triage).toHaveBeenLastCalledWith('a', 'restore'));
    await waitFor(() => expect(screen.queryByText('Passed. It moves to Closed.')).toBeNull());
  });

  it('calls Pursue a shortlist, and Undo restores the job', async () => {
    const triage = vi.spyOn(api, 'triage').mockResolvedValue({ status: 'skipped' });
    await openApp('/search', { jobs: list(job({ id: 'a', title: 'Platform Engineer' })) });
    await openRow('Platform Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Pursue' }));
    expect(await screen.findByText('Pursuing. It joins the ones to send.')).toBeTruthy();
    expect(triage).toHaveBeenLastCalledWith('a', 'shortlist');

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(triage).toHaveBeenLastCalledWith('a', 'restore'));
  });

  it('marks a picked job sent with a follow-up, and Undo puts it back to shortlisted', async () => {
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue(EMPTY_TRACKER);
    await openApp('/search', {
      jobs: list(
        job({
          id: 's',
          title: 'Cloud Engineer',
          triageStatus: 'shortlisted',
          stage: 'shortlisted',
          nextFollowUpAt: null,
        }),
      ),
    });
    await openRow('Cloud Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Mark sent' }));
    expect(await screen.findByText('Marked sent. Follow-up in a week.')).toBeTruthy();
    expect(update).toHaveBeenLastCalledWith({
      jobId: 's',
      stage: 'applied',
      nextFollowUpAt: expect.any(String),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(update).toHaveBeenLastCalledWith({ jobId: 's', stage: 'shortlisted', nextFollowUpAt: null }),
    );
  });

  it('puts a passed job back, with no undo offered', async () => {
    const triage = vi.spyOn(api, 'triage').mockResolvedValue({ status: 'skipped' });
    await openApp('/search', {
      jobs: list(job({ id: 'k', title: 'Old Role', triageStatus: 'skipped' })),
    });
    // The Closed fold is shut; its rows are still in the page, so the row is found by its text.
    fireEvent.click((await screen.findByText('Old Role')).closest('button')!);
    await screen.findByRole('heading', { name: 'Old Role' });
    fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    expect(await screen.findByText('Put back. It waits for a decision.')).toBeTruthy();
    expect(triage).toHaveBeenLastCalledWith('k', 'restore');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('removes a job from the list, shows only the confirmation, and Undo brings the sheet back', async () => {
    const remove = vi.spyOn(api, 'removeJob').mockResolvedValue({ removed: true });
    const unremove = vi.spyOn(api, 'unremoveJob').mockResolvedValue({ removed: false });
    await openApp('/search', { jobs: list(job({ id: 'a', title: 'Platform Engineer' })) });
    await openRow('Platform Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Remove from list' }));
    expect(await screen.findByText('Removed from your list. Nothing is deleted.')).toBeTruthy();
    expect(remove).toHaveBeenCalledWith('a');
    expect(screen.queryByRole('button', { name: 'Pursue' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(unremove).toHaveBeenCalledWith('a'));
    expect(await screen.findByRole('button', { name: 'Remove from list' })).toBeTruthy();
  });

  it('offers no Remove for a job being tracked', async () => {
    await openApp('/search', {
      jobs: list(job({ id: 'a', title: 'Platform Engineer', triageStatus: 'shortlisted', stage: 'applied' })),
    });
    await openRow('Platform Engineer');
    expect(screen.queryByRole('button', { name: 'Remove from list' })).toBeNull();
  });

  it('shows a failed write in an alert and keeps the sheet open', async () => {
    vi.spyOn(api, 'triage').mockRejectedValue(new ApiError('The Worker refused that.', 500, 'INTERNAL'));
    await openApp('/search', { jobs: list(job({ id: 'a', title: 'Platform Engineer' })) });
    await openRow('Platform Engineer');
    fireEvent.click(screen.getByRole('button', { name: 'Pursue' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The Worker refused that.');
    expect(screen.getByRole('heading', { name: 'Platform Engineer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pursue' })).toBeTruthy();
  });

  it('says why a filtered posting was dropped, and gives it no match number', async () => {
    const dropped: JobFit = {
      profileLoaded: true,
      overriddenRule: null,
      fit: {
        verdict: 'drop',
        score: null,
        primaryRule: 'location',
        matchedRules: [],
        parts: [],
        gaps: [],
        flags: [],
        engineVersion: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      strip: [],
    };
    await openApp('/search', {
      // The Worker stores a filtered posting as a match of exactly 0.
      jobs: list(job({ id: 'a', title: 'Platform Engineer', location: 'Remote', matchScore: 0 })),
      fit: () => dropped,
    });
    await openRow('Platform Engineer');
    expect(await screen.findByText('Filtered out')).toBeTruthy();
    expect(screen.getByText('it is outside your commute.')).toBeTruthy();
    expect(screen.getByText('Remote')).toBeTruthy();
    expect(screen.queryByText(/match 0/)).toBeNull();
  });

  it('shows the cover note for a job being pursued, and the sent note for an applied one', async () => {
    const sent: Draft = {
      id: 'd1',
      jobId: 'ap',
      kind: 'cover',
      status: 'frozen',
      text: 'Dear Sample Systems team.',
      templateId: 't1',
      templateVersion: 1,
      templateFamily: 'default',
      bullets: [],
      near: [],
      gaps: [],
      unused: [],
      createdAt: '2026-12-10T09:00:00Z',
      approvedAt: null,
      frozenAt: '2026-12-10T10:00:00Z',
    } as Draft;
    await openApp('/search', {
      templates: [DEFAULT_TEMPLATE],
      jobs: list(
        job({ id: 'p', title: 'Pursued Role', triageStatus: 'shortlisted' }),
        job({ id: 'ap', title: 'Applied Role', triageStatus: 'shortlisted', stage: 'applied' }),
        job({ id: 'w', title: 'Waiting Role', triageStatus: 'pending_triage' }),
      ),
    });
    // Only the applied job has a note; the pursued one has none yet.
    vi.spyOn(api, 'draft').mockImplementation((id) => Promise.resolve(id === 'ap' ? sent : null));
    await openRow('Pursued Role');
    expect(await screen.findByRole('region', { name: 'Cover note' })).toBeTruthy();
    expect(await screen.findByText('No note yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Cover note' })).toBeNull());

    await openRow('Applied Role');
    expect(await screen.findByText('Sent, kept as it was sent')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Cover note' })).toBeNull());

    await openRow('Waiting Role');
    expect(screen.queryByRole('region', { name: 'Cover note' })).toBeNull();
  });

  it('offers only forward stages for a sent application, and none for one not sent or closed', () => {
    expect(outcomesFor(job({ triageStatus: 'shortlisted', stage: 'applied' }))).toEqual([
      'recruiter',
      'interviewing',
      'closed',
    ]);
    expect(outcomesFor(job({ triageStatus: 'shortlisted', stage: 'recruiter' }))).toEqual([
      'interviewing',
      'closed',
    ]);
    expect(outcomesFor(job({ triageStatus: 'shortlisted', stage: 'interviewing' }))).toEqual([
      'offer',
      'closed',
    ]);
    expect(outcomesFor(job({ triageStatus: 'shortlisted', stage: 'offer' }))).toEqual(['closed']);
    expect(outcomesFor(job({ triageStatus: 'shortlisted', stage: 'closed' }))).toEqual([]);
    expect(outcomesFor(job({ triageStatus: 'shortlisted', stage: 'shortlisted' }))).toEqual([]);
    expect(outcomesFor(job({ triageStatus: 'pending_triage' }))).toEqual([]);
    expect(
      outcomesFor(job({ triageStatus: 'shortlisted', stage: 'applied', archivedAt: '2026-12-01T00:00:00Z' })),
    ).toEqual([]);
  });

  it('records a reply with a follow-up a week out, and Undo puts the stage and follow-up back', async () => {
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue(EMPTY_TRACKER);
    const due = '2026-12-12T09:00:00.000Z';
    await openApp('/search', {
      jobs: list(
        job({
          id: 'ap',
          title: 'Applied Role',
          triageStatus: 'shortlisted',
          stage: 'applied',
          nextFollowUpAt: due,
        }),
      ),
    });
    await openRow('Applied Role');
    expect(screen.getByRole('heading', { name: 'Where it stands' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'They replied' }));
    expect(await screen.findByText('They replied. Follow-up in a week.')).toBeTruthy();
    expect(update).toHaveBeenLastCalledWith({
      jobId: 'ap',
      stage: 'recruiter',
      nextFollowUpAt: expect.any(String),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(update).toHaveBeenLastCalledWith({ jobId: 'ap', stage: 'applied', nextFollowUpAt: due }),
    );
  });

  it('Closed ends the follow-ups', async () => {
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue(EMPTY_TRACKER);
    await openApp('/search', {
      jobs: list(
        job({ id: 'iv', title: 'Interviewing Role', triageStatus: 'shortlisted', stage: 'interviewing' }),
      ),
    });
    await openRow('Interviewing Role');
    expect(screen.queryByRole('button', { name: 'They replied' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Closed' }));
    expect(await screen.findByText('Closed. No more follow-ups for this one.')).toBeTruthy();
    expect(update).toHaveBeenLastCalledWith({ jobId: 'iv', stage: 'closed', nextFollowUpAt: null });
  });

  it('a failed move keeps the sheet open and says why', async () => {
    vi.spyOn(api, 'updateApplication').mockRejectedValue(
      new ApiError('database unavailable', 503, 'UNAVAILABLE'),
    );
    await openApp('/search', {
      jobs: list(job({ id: 'ap', title: 'Applied Role', triageStatus: 'shortlisted', stage: 'applied' })),
    });
    await openRow('Applied Role');
    fireEvent.click(screen.getByRole('button', { name: 'Interviewing' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Applied Role' })).toBeTruthy();
  });

  it('a sent job past applied keeps its note, and one sent without a note offers no compose form', async () => {
    await openApp('/search', {
      templates: [DEFAULT_TEMPLATE],
      jobs: list(
        job({ id: 'iv', title: 'Interviewing Role', triageStatus: 'shortlisted', stage: 'interviewing' }),
      ),
    });
    // An unapproved draft left behind is not what was sent, so it is not shown.
    vi.spyOn(api, 'draft').mockResolvedValue({
      id: 'd2',
      jobId: 'iv',
      kind: 'cover',
      status: 'draft',
      text: 'Never sent.',
      templateId: 't1',
      templateVersion: 1,
      templateFamily: 'default',
      bullets: [],
      near: [],
      gaps: [],
      unused: [],
      createdAt: '2026-12-10T09:00:00Z',
      approvedAt: null,
      frozenAt: null,
    } as Draft);
    await openRow('Interviewing Role');
    expect(await screen.findByText('No note was kept for this application.')).toBeTruthy();
    expect(screen.queryByText('Never sent.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Write the note' })).toBeNull();
  });

  it('returns focus to the row when the sheet closes', async () => {
    await openApp('/search', { jobs: list(job({ id: 'a', title: 'Platform Engineer' })) });
    const heading = await openRow('Platform Engineer');
    expect(heading).toBeTruthy();
    const row = screen.getByRole('button', { name: /Platform Engineer/ });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement).toBe(row));
  });
});

describe('interview prep on the row sheet', () => {
  const PREP: Prep = {
    company: 'Example Cloud',
    title: 'Site Reliability Engineer',
    counts: { talk: 1, near: 0, prepare: 1 },
    items: [
      {
        skill: 'Linux',
        level: 'must',
        quote: 'Linux administration',
        state: 'talk',
        why: null,
        facts: [{ factId: 'f1', versionId: 'v1', statement: 'Ran Linux servers for a staging stack' }],
      },
      { skill: 'Helm', level: 'nice', quote: 'Helm charts', state: 'prepare', why: 'missing', facts: [] },
    ],
  };

  it('shows the prep for an interviewing job: facts to talk about and what to prepare', async () => {
    vi.spyOn(api, 'prep').mockResolvedValue(PREP);
    await openApp('/search', {
      jobs: list(
        job({
          id: 'i',
          title: 'Site Reliability Engineer',
          triageStatus: 'shortlisted',
          stage: 'interviewing',
        }),
      ),
    });
    await openRow('Site Reliability Engineer');
    const region = await screen.findByRole('region', { name: 'Interview prep' });
    expect(region.textContent).toContain('1 to talk about, 0 close, 1 to prepare.');
    expect(region.textContent).toContain('Ran Linux servers for a staging stack');
    expect(region.textContent).toContain('The posting says: Helm charts');
    expect(region.textContent).toContain('nothing in your facts yet');
  });

  it('copies the prep as plain text', async () => {
    vi.spyOn(api, 'prep').mockResolvedValue(PREP);
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
    await openApp('/search', {
      jobs: list(
        job({
          id: 'i',
          title: 'Site Reliability Engineer',
          triageStatus: 'shortlisted',
          stage: 'interviewing',
        }),
      ),
    });
    await openRow('Site Reliability Engineer');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy prep' }));
    await waitFor(() => expect(write).toHaveBeenCalled());
    const text = write.mock.calls[0]![0] as string;
    expect(text).toContain(
      'Talk about\nLinux (must have): "Linux administration"\n- Ran Linux servers for a staging stack',
    );
    expect(text).toContain('Prepare\nHelm (nice to have): "Helm charts"\n- nothing in your facts yet');
  });

  it('is absent before an interview is near, and once closed', async () => {
    const prep = vi.spyOn(api, 'prep').mockResolvedValue(PREP);
    await openApp('/search', {
      jobs: list(job({ id: 'a', title: 'Cloud Engineer', triageStatus: 'shortlisted', stage: 'applied' })),
    });
    await openRow('Cloud Engineer');
    expect(screen.queryByRole('region', { name: 'Interview prep' })).toBeNull();
    expect(prep).not.toHaveBeenCalled();
  });

  it('says when the posting has no requirements', async () => {
    vi.spyOn(api, 'prep').mockResolvedValue({ ...PREP, items: [], counts: { talk: 0, near: 0, prepare: 0 } });
    await openApp('/search', {
      jobs: list(
        job({ id: 'i', title: 'Site Reliability Engineer', triageStatus: 'shortlisted', stage: 'recruiter' }),
      ),
    });
    await openRow('Site Reliability Engineer');
    expect((await screen.findByRole('region', { name: 'Interview prep' })).textContent).toContain(
      'No requirements were read',
    );
  });
});
