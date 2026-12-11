/** The cover note on the send card (ADR-026): the template ask, compose, approve, copy, refusals and the sent re-check. */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Draft, type Template } from '@/api/api';
import { ApiError } from '@/api/request';
import { TEMPLATE_LINE } from '@/app/refusals';
import { application, openApp } from './harness';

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

// Placeholder data only: no real names, facts or postings.
const DEFAULT_TEMPLATE: Template = {
  id: 't1',
  family: 'default',
  version: 1,
  text: 'Dear {{company}} team,\n{{why_company}}\n- {{bullets}}\n{{closing}}\nApplying for {{title}}.',
  createdAt: '2026-12-09T00:00:00Z',
};

const DRAFT: Draft = {
  id: 'd1',
  jobId: 's1',
  kind: 'cover',
  status: 'draft',
  text: 'Dear Sample Systems team,\nWhy we fit.\n- Statement one.\n- Statement two.\nThanks.\nApplying for Associate SRE.',
  templateId: 't1',
  templateVersion: 1,
  templateFamily: 'default',
  bullets: [
    {
      factId: 'f1',
      versionId: 'v1',
      statement: 'Statement one.',
      answers: { skill: 'kubernetes', level: 'must', quote: 'Kubernetes' },
    },
    { factId: 'f2', versionId: 'v2', statement: 'Statement two.', answers: null },
  ],
  near: [{ skill: 'terraform', level: 'nice', quote: 'Terraform' }],
  gaps: [{ skill: 'rust', level: 'must', quote: 'Rust', reason: 'missing', reasons: [] }],
  unused: [],
  createdAt: '2026-12-10T09:00:00Z',
  approvedAt: null,
  frozenAt: null,
};

const SEND = {
  entries: [application({ jobId: 's1', title: 'Associate SRE', stage: 'shortlisted', nextFollowUpAt: null })],
};
const REFUSAL_LINE = (el: HTMLElement | null) => el?.textContent;

describe('no default template', () => {
  it('shows one plain line and nothing else, and sending still works', async () => {
    const update = vi.spyOn(api, 'updateApplication').mockResolvedValue({ entries: [] });
    await openApp('/session', { tracker: SEND, templates: [] });
    expect(await screen.findByText(TEMPLATE_LINE)).toBeTruthy();
    expect(screen.queryByLabelText('Why this company')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Write the note' })).toBeNull();

    const hold = await screen.findByRole('button', { name: 'Hold to mark sent' });
    fireEvent.pointerDown(hold);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(update.mock.calls[0][0]).toMatchObject({ jobId: 's1', stage: 'applied' });
  });

  it('a template that is not the default does not count', async () => {
    const platform: Template = { ...DEFAULT_TEMPLATE, id: 't2', family: 'platform' };
    await openApp('/session', { tracker: SEND, templates: [platform] });
    expect(await screen.findByText(TEMPLATE_LINE)).toBeTruthy();
  });
});

describe('writing a note', () => {
  it('composes from the two paragraphs and shows the note, its bullets, near and gaps', async () => {
    const compose = vi.spyOn(api, 'composeDraft').mockResolvedValue(DRAFT);
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE] });
    fireEvent.change(await screen.findByLabelText('Why this company'), {
      target: { value: 'A short reason.' },
    });
    fireEvent.change(screen.getByLabelText('Closing'), { target: { value: 'A short close.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Write the note' }));

    await waitFor(() => expect(screen.getByText('Draft')).toBeTruthy());
    expect(compose).toHaveBeenCalledWith('s1', { whyCompany: 'A short reason.', closing: 'A short close.' });
    expect(document.querySelector('.cn-text')?.textContent).toBe(DRAFT.text);
    expect(screen.getByText('Statement one.')).toBeTruthy();
    expect(screen.getByText('Answers kubernetes, must have')).toBeTruthy();
    expect(screen.getByText('From your baseline')).toBeTruthy();
    expect(screen.getByText('terraform, nice to have, close but not claimed')).toBeTruthy();
    expect(screen.getByText('rust, must have, missing from your facts')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('shows the note as text, never as markup', async () => {
    vi.spyOn(api, 'composeDraft').mockResolvedValue({ ...DRAFT, text: 'Hi <img src=x onerror="alert(1)">' });
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE] });
    fireEvent.click(await screen.findByRole('button', { name: 'Write the note' }));
    expect(await screen.findByText(/<img src=x/)).toBeTruthy();
    expect(document.querySelector('.cn-note img')).toBeNull();
  });

  it('an existing draft is shown on open, with its status', async () => {
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE], draft: DRAFT });
    expect(await screen.findByText('Draft')).toBeTruthy();
    expect(document.querySelector('.cn-text')?.textContent).toBe(DRAFT.text);
  });
});

describe('refusals', () => {
  it.each([
    [
      'banned_phrase',
      422,
      'The note has a phrase you banned. Change the fact or the template that carries it, then write the note again.',
    ],
    ['owner_input_empty', 422, 'A paragraph is blank. Write it, then write the note again.'],
    [
      'slot_empty',
      422,
      'The template cannot be filled: a slot is empty. Fix the template, then write the note again.',
    ],
    ['template_invalid', 422, 'The template cannot make a note yet. Fix it, then write the note again.'],
    ['TEMPLATE_MISSING', 409, TEMPLATE_LINE],
    ['DRAFT_SENT', 409, 'This application was marked sent, so its cover note is kept as sent.'],
  ])('%s shows its plain line', async (code, status, words) => {
    vi.spyOn(api, 'composeDraft').mockRejectedValueOnce(new ApiError('the worker says so', status, code));
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE] });
    fireEvent.click(await screen.findByRole('button', { name: 'Write the note' }));
    expect((await screen.findByRole('alert')).textContent).toBe(words);
  });

  it('an unknown code shows the Worker message, never a hidden error', async () => {
    vi.spyOn(api, 'composeDraft').mockRejectedValueOnce(new ApiError('a new message', 422, 'SOMETHING_NEW'));
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE] });
    fireEvent.click(await screen.findByRole('button', { name: 'Write the note' }));
    expect((await screen.findByRole('alert')).textContent).toBe('a new message');
  });
});

describe('approve', () => {
  it('approves the current note and shows Approved', async () => {
    const approve = vi
      .spyOn(api, 'approveDraft')
      .mockResolvedValue({ ...DRAFT, status: 'approved', approvedAt: '2026-12-10T10:00:00Z' });
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE], draft: DRAFT });
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(document.querySelector('.cn-status')?.textContent).toBe('Approved'));
    expect(approve).toHaveBeenCalledWith('s1');
    expect(document.querySelector('.copy-msg')?.textContent).toBe('Approved');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('a failed re-check shows its line and the note stays a draft', async () => {
    vi.spyOn(api, 'approveDraft').mockRejectedValueOnce(new ApiError('fact retired', 409, 'fact_retired'));
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE], draft: DRAFT });
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'A fact in the note was retired. Write the note again.',
    );
    expect(document.querySelector('.cn-status')?.textContent).toBe('Draft');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  });
});

describe('frozen (sent)', () => {
  it('shows the note as kept, with no compose and no approve', async () => {
    await openApp('/session', {
      tracker: SEND,
      templates: [DEFAULT_TEMPLATE],
      draft: { ...DRAFT, status: 'frozen', frozenAt: '2026-12-10T11:00:00Z' },
    });
    expect(await screen.findByText('Sent, kept as it was sent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write the note' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  });
});

describe('copy', () => {
  it('copies the note text to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE], draft: DRAFT });
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(document.querySelector('.copy-msg')?.textContent).toBe('Copied'));
    expect(writeText).toHaveBeenCalledWith(DRAFT.text);
  });

  it('says so, with a plain fallback, when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    await openApp('/session', { tracker: SEND, templates: [DEFAULT_TEMPLATE], draft: DRAFT });
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Copy failed. Select the note above and copy it yourself.',
    );
  });
});

describe('mark sent after a re-check refusal', () => {
  it('keeps the step, shows the reason in the error line, and the owner can write the note again', async () => {
    const update = vi
      .spyOn(api, 'updateApplication')
      .mockRejectedValueOnce(new ApiError('a banned phrase is in the note', 409, 'banned_phrase'));
    await openApp('/session', {
      tracker: SEND,
      templates: [DEFAULT_TEMPLATE],
      draft: { ...DRAFT, status: 'approved' },
    });
    const hold = await screen.findByRole('button', { name: 'Hold to mark sent' });
    fireEvent.pointerDown(hold);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), { timeout: 2000 });

    const alert = await screen.findByRole('alert');
    expect(REFUSAL_LINE(alert)).toBe(
      'The note has a phrase you banned. Change the fact or the template that carries it, then write the note again.',
    );
    expect(screen.getByText('Send, 1 of 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hold to mark sent' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Write the note' })).toBeTruthy();
  });
});
