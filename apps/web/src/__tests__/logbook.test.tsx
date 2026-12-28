/** The logbook: the index with its marks, a job's page, the letter (your own words), sealing, and a due nudge. */
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Application, api, type Cv, type Draft, type Template } from '@/api/api';
import { ApiError } from '@/api/request';
import { Logbook } from '../app/world/Logbook';
import { logbookOf, markOf, shoreCounts } from '../app/world/scene';
import { application, detail, job } from './harness';

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Placeholder data only: no real names, facts or postings.
const TEMPLATE: Template = {
  id: 't1',
  family: 'default',
  version: 1,
  text: 'x',
  createdAt: '2026-12-09T00:00:00Z',
};
const draft = (over: Partial<Draft> = {}): Draft => ({
  id: 'd1',
  jobId: 'j-kept',
  kind: 'cover',
  status: 'draft',
  text: 'Dear Sample Systems team,\n\nWhy we fit.\n\n- Statement one.\n\nThanks.',
  templateId: 't1',
  templateVersion: 1,
  templateFamily: 'default',
  bullets: [{ factId: 'f1', versionId: 'v1', statement: 'Statement one.', answers: null }],
  near: [],
  gaps: [],
  unused: [],
  createdAt: '2026-12-10T09:00:00Z',
  approvedAt: null,
  frozenAt: null,
  ...over,
});
const cvDraft = (over: Partial<Cv> = {}): Cv => ({
  id: 'c1',
  jobId: 'j-kept',
  kind: 'cv',
  status: 'draft',
  text: 'A tailored CV.',
  templateId: 't2',
  templateVersion: 1,
  templateFamily: 'default',
  sections: [],
  near: [],
  gaps: [],
  unused: [],
  createdAt: '2026-12-10T09:00:00Z',
  approvedAt: null,
  frozenAt: null,
  ...over,
});

const KEPT = application({
  applicationId: 'a-kept',
  jobId: 'j-kept',
  title: 'Associate SRE',
  company: 'Sample Systems',
  stage: 'shortlisted',
  lastActivityAt: '2026-12-09T09:00:00Z',
});
const SENT = application({
  applicationId: 'a-sent',
  jobId: 'j-sent',
  title: 'Cloud Engineer',
  company: 'Fixture Labs',
  stage: 'applied',
  lastActivityAt: '2026-12-08T09:00:00Z',
  nextFollowUpAt: '2026-12-10T09:00:00Z',
});
const JOBS = [
  job({
    id: 'j-kept',
    title: 'Associate SRE',
    company: 'Sample Systems',
    url: 'https://www.example.com/jobs/1',
  }),
  job({
    id: 'j-sent',
    title: 'Cloud Engineer',
    company: 'Fixture Labs',
    url: 'https://www.example.com/jobs/2',
  }),
];

function stubApi(over: { draft?: Draft | null; cv?: Cv | null; templates?: Template[] } = {}) {
  vi.spyOn(api, 'templates').mockResolvedValue({ templates: over.templates ?? [TEMPLATE] });
  vi.spyOn(api, 'cvTemplates').mockResolvedValue({ templates: over.templates ?? [TEMPLATE] });
  vi.spyOn(api, 'draft').mockResolvedValue(over.draft ?? null);
  vi.spyOn(api, 'cv').mockResolvedValue(over.cv ?? null);
  vi.spyOn(api, 'fit').mockRejectedValue(new Error('no fit in this test'));
}

function open(
  entries: Application[],
  at: string | null = null,
  extra: Partial<{ onClose: () => void; onSealed: () => void }> = {},
) {
  const props = { onClose: vi.fn(), onSealed: vi.fn(), ...extra };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Logbook open at={at} entries={entries} jobs={JOBS} {...props} />
    </QueryClientProvider>,
  );
  return props;
}

describe('the index and its marks', () => {
  it('lists each kept and sent job with a word for where it stands, never a closed one', () => {
    stubApi();
    open([
      KEPT,
      SENT,
      application({ applicationId: 'a-r', jobId: 'j-r', stage: 'recruiter', title: 'Replied Role' }),
      application({ applicationId: 'a-c', jobId: 'j-c', stage: 'interviewing', title: 'Call Role' }),
      application({ applicationId: 'a-o', jobId: 'j-o', stage: 'offer', title: 'Offer Role' }),
      application({ applicationId: 'a-x', jobId: 'j-x', stage: 'closed', title: 'Closed Role' }),
    ]);
    const lines = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(lines.some((l) => l?.includes('Associate SRE') && l.includes('Kept'))).toBe(true);
    expect(lines.some((l) => l?.includes('Cloud Engineer') && l.includes('Sent'))).toBe(true);
    expect(lines.some((l) => l?.includes('Replied Role') && l.includes('Replied'))).toBe(true);
    expect(lines.some((l) => l?.includes('Call Role') && l.includes('Call'))).toBe(true);
    expect(lines.some((l) => l?.includes('Offer Role') && l.includes('Offer'))).toBe(true);
    expect(screen.queryByText(/Closed Role/)).toBeNull();
  });

  it('agrees with the Shore: the marks and the stakes are read from the same stages', () => {
    const entries = [
      application({ applicationId: '1', stage: 'shortlisted' }),
      application({ applicationId: '2', stage: 'applied' }),
      application({ applicationId: '3', stage: 'recruiter' }),
      application({ applicationId: '4', stage: 'interviewing' }),
      application({ applicationId: '5', stage: 'offer' }),
      application({ applicationId: '6', stage: 'closed' }),
    ];
    const marks = logbookOf(entries).map(markOf);
    const sentOrFurther = marks.filter((m) => m !== 'kept').length;
    const [sent, replied, call, offer] = shoreCounts(entries);
    expect(sent).toBe(sentOrFurther);
    expect(replied).toBe(marks.filter((m) => m === 'replied' || m === 'call' || m === 'offer').length);
    expect(call).toBe(marks.filter((m) => m === 'call' || m === 'offer').length);
    expect(offer).toBe(marks.filter((m) => m === 'offer').length);
  });
});

describe("a job's page", () => {
  it('turns from the index to the role, the fit in words, a safe posting link and the letter', async () => {
    stubApi();
    open([KEPT]);
    fireEvent.click(screen.getByRole('button', { name: /Associate SRE/ }));
    expect(await screen.findByRole('heading', { name: 'Associate SRE' })).toBeTruthy();
    expect(screen.getByText('Sample Systems', { exact: false })).toBeTruthy();
    const link = screen.getByRole('link', { name: /Open the posting/ });
    expect(link.getAttribute('href')).toBe('https://www.example.com/jobs/1');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(screen.getByRole('button', { name: 'Write the letter' })).toBeTruthy();
    // Back to the index.
    fireEvent.click(screen.getByRole('button', { name: 'Back to the index' }));
    expect(await screen.findByRole('heading', { name: 'Your logbook' })).toBeTruthy();
  });
});

describe('the letter: your own words, written again', () => {
  it('writes from your two paragraphs, keeps them, and a rewrite sends the new words', async () => {
    stubApi();
    const compose = vi.spyOn(api, 'composeDraft').mockResolvedValue(draft());
    open([KEPT], 'j-kept');
    fireEvent.click(await screen.findByRole('button', { name: 'Write the letter' }));
    const write = await screen.findByRole('button', { name: 'Write the letter' });
    // Both paragraphs blank: nothing to write from yet.
    expect((write as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Why this company'), { target: { value: 'I like the work.' } });
    fireEvent.change(screen.getByLabelText('Closing'), { target: { value: 'Thank you.' } });
    fireEvent.click(write);
    await waitFor(() =>
      expect(compose).toHaveBeenCalledWith('j-kept', {
        whyCompany: 'I like the work.',
        closing: 'Thank you.',
      }),
    );
    expect(await screen.findByText('Why we fit.')).toBeTruthy();
    expect(screen.getByText(/lines? (is|are) your own facts/)).toBeTruthy();
    expect(localStorage.getItem('career-os:letter:j-kept')).toContain('I like the work.');

    // Tap a line and type: the words change in place, and writing again sends them.
    fireEvent.change(screen.getByLabelText('Why this company'), { target: { value: 'I like the team.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Write the letter again' }));
    await waitFor(() =>
      expect(compose).toHaveBeenLastCalledWith('j-kept', {
        whyCompany: 'I like the team.',
        closing: 'Thank you.',
      }),
    );
  });

  it('says plainly when the Worker refuses the words, and keeps them', async () => {
    stubApi();
    vi.spyOn(api, 'composeDraft').mockRejectedValue(new ApiError('banned', 422, 'banned_phrase'));
    open([KEPT], 'j-kept');
    fireEvent.click(await screen.findByRole('button', { name: 'Write the letter' }));
    fireEvent.change(await screen.findByLabelText('Why this company'), { target: { value: 'Words.' } });
    fireEvent.change(screen.getByLabelText('Closing'), { target: { value: 'More.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Write the letter' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/banned/i);
    expect((screen.getByLabelText('Why this company') as HTMLTextAreaElement).value).toBe('Words.');
  });

  it('asks for a template when there is none, and does not offer to write', async () => {
    stubApi({ templates: [] });
    open([KEPT], 'j-kept');
    fireEvent.click(await screen.findByRole('button', { name: 'Write the letter' }));
    expect(await screen.findByText(/needs a template/i, { exact: false })).toBeTruthy();
    expect(screen.queryByLabelText('Why this company')).toBeNull();
  });
});

describe('sealing', () => {
  it('cannot seal before a letter is written', async () => {
    stubApi();
    open([KEPT], 'j-kept');
    fireEvent.click(await screen.findByRole('button', { name: 'Write the letter' }));
    const seal = await screen.findByRole('button', { name: 'Fold and seal it' });
    expect((seal as HTMLButtonElement).disabled).toBe(true);
  });

  it('approves the letter and the CV, then marks it sent, and says so', async () => {
    stubApi({ draft: draft(), cv: cvDraft() });
    const calls: string[] = [];
    vi.spyOn(api, 'approveDraft').mockImplementation(async () => {
      calls.push('approve-letter');
      return draft({ status: 'approved' });
    });
    vi.spyOn(api, 'approveCv').mockImplementation(async () => {
      calls.push('approve-cv');
      return cvDraft({ status: 'approved' });
    });
    const update = vi.spyOn(api, 'updateApplication').mockImplementation(async (change) => {
      calls.push(`mark:${change.stage}`);
      return { entries: [] };
    });
    const { onSealed } = open([KEPT], 'j-kept');
    fireEvent.click(await screen.findByRole('button', { name: 'Write the letter' }));
    const seal = await screen.findByRole('button', { name: 'Fold and seal it' });
    await waitFor(() => expect((seal as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(seal);
    expect(await screen.findByText(/Sealed\. Marked sent/)).toBeTruthy();
    expect(calls).toEqual(['approve-letter', 'approve-cv', 'mark:applied']);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'j-kept', stage: 'applied' }));
    expect(onSealed).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Apply at the posting' }).getAttribute('href')).toBe(
      'https://www.example.com/jobs/1',
    );
    // A sealed letter cannot be reopened (the Worker keeps it frozen), so there is no Undo to offer.
    expect(screen.getByText('The letter is kept as it was sealed.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('is not marked sent when the Worker refuses the approval', async () => {
    stubApi({ draft: draft() });
    vi.spyOn(api, 'approveDraft').mockRejectedValue(new ApiError('changed', 409, 'fact_superseded'));
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue({ entries: [] });
    const { onSealed } = open([KEPT], 'j-kept');
    fireEvent.click(await screen.findByRole('button', { name: 'Write the letter' }));
    const seal = await screen.findByRole('button', { name: 'Fold and seal it' });
    await waitFor(() => expect((seal as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(seal);
    expect((await screen.findByRole('alert')).textContent).toMatch(/newer version/);
    expect(update).not.toHaveBeenCalled();
    expect(onSealed).not.toHaveBeenCalled();
  });
});

describe('a due follow-up', () => {
  it('opens on the job with the nudge ready; copying moves the next one a week out, and undoes', async () => {
    stubApi();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue({ entries: [] });
    open([KEPT, SENT], 'j-sent');
    expect(await screen.findByRole('heading', { name: 'Cloud Engineer' })).toBeTruthy();
    const nudge = within(document.body).getByText(/I applied for the Cloud Engineer role at Fixture Labs/);
    expect(nudge).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the nudge' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(nudge.textContent));
    expect(await screen.findByText('Nudge copied. Next follow-up in a week.')).toBeTruthy();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'j-sent', nextFollowUpAt: expect.any(String) }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(update).toHaveBeenLastCalledWith({ jobId: 'j-sent', nextFollowUpAt: SENT.nextFollowUpAt }),
    );
  });

  it('a sent job that is not due yet says when its nudge is, and offers no copy', async () => {
    stubApi();
    open([{ ...SENT, nextFollowUpAt: '2999-01-01T00:00:00Z' }], 'j-sent');
    expect(await screen.findByText(/A nudge is due on/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy the nudge' })).toBeNull();
  });
});

it('a held report cannot say Kept after an older valid receipt arrives after a newer catch read', async () => {
  stubApi();
  const role = job({ id: 'held-role', triageStatus: 'pending_triage' });
  vi.spyOn(api, 'job').mockResolvedValue(detail({ id: role.id, triageStatus: 'pending_triage' }));
  type Reply = Awaited<ReturnType<typeof api.resolveCatch>>;
  let settle = (_: Reply) => {};
  const reply = new Promise<Reply>((resolve) => {
    settle = resolve;
  });
  const resolve = vi.spyOn(api, 'resolveCatch').mockImplementation(() => reply);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const before = { ids: [role.id], catches: [{ jobId: role.id, occurrence: 'old-held' }] };
  const newest = {
    ids: [role.id, 'other-role'],
    catches: [
      { jobId: role.id, occurrence: 'fresh-held' },
      { jobId: 'other-role', occurrence: 'other-fresh' },
    ],
  };
  client.setQueryData(['catch-box'], before);
  const close = vi.fn(),
    conflict = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <Logbook
        open
        at={role.id}
        entries={[]}
        jobs={[role]}
        catchOccurrence="old-held"
        onClose={close}
        onCatchConflict={conflict}
        onSealed={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Keep it in the logbook' }));
  await waitFor(() => expect(resolve).toHaveBeenCalledWith(role.id, 'old-held', 'shortlist'));
  await act(async () => {
    await client.fetchQuery({ queryKey: ['catch-box'], queryFn: async () => newest, staleTime: 0 });
  });
  await act(async () =>
    settle({ ids: [], catches: [], status: 'shortlisted', currentStatus: 'shortlisted' }),
  );
  await waitFor(() => expect(conflict).toHaveBeenCalledTimes(1));
  expect(client.getQueryData(['catch-box'])).toEqual(newest);
  expect(screen.queryByText('Kept in the logbook.')).toBeNull();
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

function HeldReportHost({
  client,
  first,
  second,
  dismiss,
  conflict,
}: {
  client: QueryClient;
  first: ReturnType<typeof job>;
  second: ReturnType<typeof job>;
  dismiss: () => void;
  conflict: () => void;
}) {
  const [at, setAt] = useState<string | null>(first.id);
  return (
    <QueryClientProvider client={client}>
      <button type="button" onClick={() => setAt(second.id)}>
        Open next held report
      </button>
      <Logbook
        open={at !== null}
        at={at}
        jobs={[first, second]}
        entries={[]}
        catchOccurrence={at === first.id ? 'old-held' : 'new-held'}
        onClose={() => {
          dismiss();
          setAt(null);
        }}
        onCatchConflict={conflict}
        onSealed={vi.fn()}
      />
    </QueryClientProvider>
  );
}

it.each(['valid', 'conflicting', '409'] as const)(
  'a dismissed held page cannot close or mutate the reopened logbook on a delayed %s reply',
  async (kind) => {
    stubApi();
    const first = job({ id: 'held-first', title: 'First held role', triageStatus: 'pending_triage' });
    const second = job({ id: 'held-second', title: 'New held role', triageStatus: 'pending_triage' });
    vi.spyOn(api, 'job').mockImplementation(async (id) => detail({ id }));
    type Reply = Awaited<ReturnType<typeof api.resolveCatch>>;
    let settle = (_: Reply) => {};
    let reject = (_: Error) => {};
    const resolve = vi.spyOn(api, 'resolveCatch').mockImplementation(
      () =>
        new Promise<Reply>((yes, no) => {
          settle = yes;
          reject = no;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    let box = { ids: [first.id], catches: [{ jobId: first.id, occurrence: 'old-held' }] };
    client.setQueryData(['catch-box'], box);
    const fetchBox = vi.fn(async () => box);
    const boxObserver = new QueryObserver(client, { queryKey: ['catch-box'], queryFn: fetchBox });
    const unsubscribe = boxObserver.subscribe(() => {});
    const dismiss = vi.fn();
    const conflict = vi.fn();
    try {
      render(
        <HeldReportHost
          client={client}
          first={first}
          second={second}
          dismiss={dismiss}
          conflict={conflict}
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Keep it in the logbook' }));
      await waitFor(() => expect(resolve).toHaveBeenCalledWith(first.id, 'old-held', 'shortlist'));
      fireEvent.click(screen.getByRole('button', { name: 'Close the logbook' }));
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).toBeNull();
      const newest = { ids: [second.id], catches: [{ jobId: second.id, occurrence: 'new-held' }] };
      box = newest;
      await act(async () => {
        await client.fetchQuery({ queryKey: ['catch-box'], queryFn: fetchBox, staleTime: 0 });
      });
      fireEvent.click(screen.getByRole('button', { name: 'Open next held report' }));
      expect(await screen.findByRole('heading', { name: 'New held role' })).toBeTruthy();
      const readsBefore = fetchBox.mock.calls.length;
      await act(async () => {
        if (kind === '409') reject(new ApiError('changed', 409, 'catch_changed'));
        else
          settle({
            ids: [],
            catches: [],
            status: 'shortlisted',
            currentStatus: kind === 'valid' ? 'shortlisted' : 'skipped',
          });
      });
      await waitFor(() => expect(fetchBox.mock.calls.length).toBeGreaterThan(readsBefore));
      expect(client.getQueryData(['catch-box'])).toEqual(newest);
      expect(screen.getByRole('heading', { name: 'New held role' })).toBeTruthy();
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(screen.queryByText('Kept in the logbook.')).toBeNull();
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(conflict).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      client.clear();
    }
  },
);

it.each([
  ['shortlist', 'present'],
  ['skip', 'present'],
  ['shortlist', 'omitted-kept'],
  ['shortlist', 'omitted-skipped'],
  ['shortlist', 'omitted-failed'],
  ['shortlist', 'omitted-newer-box'],
  ['shortlist', 'omitted-dismissed'],
] as const)(
  'a current mounted held page checks the %s receipt with %s list status',
  async (action, variant) => {
    stubApi();
    const role = job({ id: 'held-role', triageStatus: 'pending_triage' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const boxKey = ['catch-box'];
    const trackerKey = ['tracker'];
    const jobsKey = ['jobs'];
    const before = { ids: [role.id], catches: [{ jobId: role.id, occurrence: 'current' }] };
    const empty = { ids: [], catches: [] };
    client.setQueryData(boxKey, before);
    client.setQueryData(trackerKey, { entries: [] });
    client.setQueryData(jobsKey, { jobs: [role] });
    const kept = application({ jobId: role.id, stage: 'shortlisted' });
    let committed = false;
    let settleDetail = (_: Awaited<ReturnType<typeof api.job>>) => {};
    const readDetail = vi.spyOn(api, 'job').mockImplementation(async () => {
      if (!committed) return detail({ id: role.id, triageStatus: 'pending_triage' });
      if (variant === 'omitted-failed') throw new Error('offline');
      if (variant === 'omitted-newer-box' || variant === 'omitted-dismissed')
        return new Promise((resolve) => {
          settleDetail = resolve;
        });
      return detail({ id: role.id, triageStatus: variant === 'omitted-skipped' ? 'skipped' : 'shortlisted' });
    });
    const observers = [
      new QueryObserver(client, { queryKey: boxKey, queryFn: async () => (committed ? empty : before) }),
      new QueryObserver(client, {
        queryKey: trackerKey,
        queryFn: async () => ({ entries: committed && action === 'shortlist' ? [kept] : [] }),
      }),
      new QueryObserver(client, {
        queryKey: jobsKey,
        queryFn: async () => ({
          jobs:
            committed && variant !== 'present'
              ? []
              : [
                  {
                    ...role,
                    triageStatus: committed
                      ? action === 'shortlist'
                        ? 'shortlisted'
                        : 'skipped'
                      : 'pending_triage',
                  },
                ],
        }),
      }),
    ];
    const unsubscribes = observers.map((observer) => observer.subscribe(() => {}));
    const resolve = vi.spyOn(api, 'resolveCatch').mockImplementation(async () => {
      committed = true;
      const status = action === 'shortlist' ? 'shortlisted' : 'skipped';
      return { ...empty, status, currentStatus: status };
    });
    const close = vi.fn(),
      conflict = vi.fn();
    const page = (open: boolean, occurrence: string) => (
      <QueryClientProvider client={client}>
        <Logbook
          open={open}
          at={role.id}
          jobs={[role]}
          entries={[]}
          catchOccurrence={occurrence}
          onClose={close}
          onCatchConflict={conflict}
          onSealed={vi.fn()}
        />
      </QueryClientProvider>
    );
    try {
      const mounted = render(page(true, 'current'));
      await waitFor(() => expect(readDetail).toHaveBeenCalledTimes(1));
      fireEvent.click(
        await screen.findByRole('button', {
          name: action === 'shortlist' ? 'Keep it in the logbook' : 'Let it go',
        }),
      );
      if (variant === 'omitted-newer-box' || variant === 'omitted-dismissed') {
        await waitFor(() => expect(readDetail).toHaveBeenCalledTimes(2));
        if (variant === 'omitted-dismissed') {
          mounted.rerender(page(false, 'current'));
          mounted.rerender(page(true, 'newer'));
        }
        await act(async () => {
          client.setQueryData(boxKey, { ids: [role.id], catches: [{ jobId: role.id, occurrence: 'newer' }] });
          settleDetail(detail({ id: role.id, triageStatus: 'shortlisted' }));
        });
      }
      const accepted = variant === 'present' || variant === 'omitted-kept';
      if (variant === 'omitted-dismissed') {
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(screen.queryByText('Kept in the logbook.')).toBeNull();
        expect(close).not.toHaveBeenCalled();
      } else if (action === 'shortlist' && accepted) {
        expect(await screen.findByText('Kept in the logbook.')).toBeTruthy();
        expect(close).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('Kept in the logbook.')).toBeNull();
      }
      expect(conflict).toHaveBeenCalledTimes(accepted || variant === 'omitted-dismissed' ? 0 : 1);
      expect(resolve).toHaveBeenCalledExactlyOnceWith(role.id, 'current', action);
      expect(readDetail).toHaveBeenCalledTimes(variant === 'present' ? 1 : 2);
      expect(client.getQueryData(boxKey)).toEqual(
        variant === 'omitted-newer-box' || variant === 'omitted-dismissed'
          ? { ids: [role.id], catches: [{ jobId: role.id, occurrence: 'newer' }] }
          : empty,
      );
    } finally {
      for (const unsubscribe of unsubscribes) unsubscribe();
      client.clear();
    }
  },
);
