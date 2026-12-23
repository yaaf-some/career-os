/** The logbook: the index with its marks, a job's page, the letter (your own words), sealing, and a due nudge. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Application, api, type Cv, type Draft, type Template } from '@/api/api';
import { ApiError } from '@/api/request';
import { Logbook } from '../app/world/Logbook';
import { logbookOf, markOf, shoreCounts } from '../app/world/scene';
import { application, job } from './harness';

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
  vi.spyOn(api, 'chest').mockResolvedValue({ finds: [] });
  vi.spyOn(api, 'setChestState').mockImplementation(async (jobId, state) => ({
    find: { jobId, state, createdAt: '2026-12-08T09:00:00Z', updatedAt: '2026-12-08T09:00:00Z' },
  }));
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
