/** The tailored CV beside the cover note, and its page in You (ADR-027). Placeholder data only. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Cv, type Fact, type FactList, type Template } from '@/api/api';
import { ApiError } from '@/api/request';
import { buildSections } from '@/app/CvSettings';
import { CV_TEMPLATE_LINE } from '@/app/refusals';
import { application, openApp } from './harness';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CV_TEMPLATE: Template = {
  id: 'cvt1',
  family: 'default',
  version: 1,
  text: 'Sample Person\n- {{section:recent}}\n- {{section:earlier}}',
  createdAt: '2026-12-10T00:00:00Z',
};

const CV: Cv = {
  id: 'cv1',
  jobId: 's1',
  kind: 'cv',
  status: 'draft',
  text: 'Sample Person\n- Statement one.\n- Statement two.\n- Statement three.',
  templateId: 'cvt1',
  templateVersion: 1,
  templateFamily: 'default',
  sections: [
    {
      key: 'recent',
      bullets: [
        { factId: 'f1', versionId: 'v1', statement: 'Statement one.', answers: { skill: 'kubernetes', level: 'must', quote: 'Kubernetes' } },
        { factId: 'f2', versionId: 'v2', statement: 'Statement two.', answers: null },
      ],
    },
    { key: 'earlier_roles', bullets: [{ factId: 'f3', versionId: 'v3', statement: 'Statement three.', answers: null }] },
  ],
  near: [],
  gaps: [{ skill: 'rust', level: 'must', quote: 'Rust', reason: 'missing', reasons: [] }],
  unused: [{ skill: 'terraform', level: 'nice', quote: 'Terraform', reason: 'not_in_cv' }],
  createdAt: '2026-12-10T09:00:00Z',
  approvedAt: null,
  frozenAt: null,
};

const SEND = { entries: [application({ jobId: 's1', title: 'Associate SRE', stage: 'shortlisted', nextFollowUpAt: null })] };
const cvSection = () => screen.findByRole('region', { name: 'Tailored CV' });

describe('the CV on the send step', () => {
  it('asks for a CV template when there is none, and offers nothing else', async () => {
    await openApp('/session', { tracker: SEND });
    const cv = await cvSection();
    expect(within(cv).getByText(CV_TEMPLATE_LINE)).toBeTruthy();
    expect(within(cv).queryByRole('button', { name: 'Write the CV' })).toBeNull();
  });

  it('writes the CV and shows each section with where every line comes from', async () => {
    const compose = vi.spyOn(api, 'composeCv').mockResolvedValue(CV);
    await openApp('/session', { tracker: SEND, cvTemplates: [CV_TEMPLATE] });
    const cv = await cvSection();
    fireEvent.click(within(cv).getByRole('button', { name: 'Write the CV' }));
    await waitFor(() => expect(within(cv).getByText('Draft')).toBeTruthy());
    expect(compose).toHaveBeenCalledWith('s1');
    expect(cv.querySelector('.cn-text')?.textContent).toBe(CV.text);
    expect(within(cv).getByRole('heading', { name: 'earlier roles' })).toBeTruthy();
    expect(within(cv).getByText('Answers kubernetes, must have')).toBeTruthy();
    expect(within(cv).getAllByText('From this section, in your order')).toHaveLength(2);
    expect(within(cv).getByText('rust, must have, missing from your facts')).toBeTruthy();
    expect(within(cv).getByText('terraform, nice to have: its fact is in no section of your CV')).toBeTruthy();
    expect(within(cv).getByRole('button', { name: 'Write the CV again' })).toBeTruthy();
  });

  it('shows the CV as text, never as markup', async () => {
    await openApp('/session', { tracker: SEND, cvTemplates: [CV_TEMPLATE], cv: { ...CV, text: 'Hi <img src=x onerror="alert(1)">' } });
    const cv = await cvSection();
    expect(await within(cv).findByText(/<img src=x/)).toBeTruthy();
    expect(cv.querySelector('img')).toBeNull();
  });

  it('approves after the re-check, and shows a refusal in plain words', async () => {
    const approve = vi
      .spyOn(api, 'approveCv')
      .mockRejectedValueOnce(new ApiError('fact retired', 409, 'fact_retired'))
      .mockResolvedValueOnce({ ...CV, status: 'approved', approvedAt: '2026-12-10T10:00:00Z' });
    await openApp('/session', { tracker: SEND, cvTemplates: [CV_TEMPLATE], cv: CV });
    const cv = await cvSection();
    fireEvent.click(await within(cv).findByRole('button', { name: 'Approve CV' }));
    expect((await within(cv).findByRole('alert')).textContent).toBe('A fact in the CV was retired. Write the CV again.');
    fireEvent.click(within(cv).getByRole('button', { name: 'Approve CV' }));
    await waitFor(() => expect(cv.querySelector('.cn-status')?.textContent).toBe('Approved'));
    expect(approve).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['section_empty', 'A section of your CV has no fact it can use. Add a verified fact allowed on a CV to it, then write the CV again.'],
    ['template_unknown_section', 'The CV template names a section you have not set up. Add it in You, Tailored CV, then write the CV again.'],
  ])('%s shows its plain line', async (code, words) => {
    vi.spyOn(api, 'composeCv').mockRejectedValueOnce(new ApiError('the worker says so', 422, code));
    await openApp('/session', { tracker: SEND, cvTemplates: [CV_TEMPLATE] });
    const cv = await cvSection();
    fireEvent.click(within(cv).getByRole('button', { name: 'Write the CV' }));
    expect((await within(cv).findByRole('alert')).textContent).toBe(words);
  });

  it('a frozen CV is shown as kept, with nothing to write or approve', async () => {
    await openApp('/session', { tracker: SEND, cvTemplates: [CV_TEMPLATE], cv: { ...CV, status: 'frozen', approvedAt: 'x', frozenAt: 'y' } });
    const cv = await cvSection();
    expect(await within(cv).findByText('Sent, kept as it was sent')).toBeTruthy();
    expect(within(cv).queryByRole('button', { name: /Write the CV/ })).toBeNull();
    expect(within(cv).queryByRole('button', { name: 'Approve CV' })).toBeNull();
  });

  it('a refusal at Mark sent that names the CV is said in the CV’s words, and the step stays', async () => {
    const update = vi
      .spyOn(api, 'updateApplication')
      .mockRejectedValueOnce(new ApiError('a cited fact was retired', 409, 'fact_retired', { code: 'fact_retired', document: 'cv' }));
    await openApp('/session', { tracker: SEND, cvTemplates: [CV_TEMPLATE], cv: { ...CV, status: 'approved', approvedAt: 'x' } });
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Hold to mark sent' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect((await screen.findByRole('alert')).textContent).toBe('A fact in the CV was retired. Write the CV again.');
    expect(screen.getByRole('button', { name: 'Hold to mark sent' })).toBeTruthy();
  });
});

const fact = (over: Partial<Fact> = {}): Fact => ({
  id: 'fx-1',
  statement: 'Ran a placeholder cluster for an example team',
  kind: 'production',
  status: 'verified',
  sourceRef: null,
  allowedUses: ['scoring', 'cv'],
  tags: [],
  ...over,
});
const FACTS: FactList = {
  facts: [
    fact(),
    fact({ id: 'fx-2', statement: 'Wrote a placeholder guide', kind: 'project' }),
    fact({ id: 'fx-3', statement: 'A cover-only placeholder claim', allowedUses: ['cover'] }),
  ],
  total: 3,
  counts: { production: 2, project: 1, lab: 0, wip: 0 },
  untagged: 3,
};

const openCvPage = async (data: Parameters<typeof openApp>[1] = {}) => {
  await openApp('/', { facts: FACTS, ...data });
  fireEvent.click(await screen.findByRole('button', { name: 'You' }));
  await screen.findByRole('dialog', { name: 'You' });
  fireEvent.click(screen.getByRole('button', { name: 'Edit tailored CV' }));
  await screen.findByRole('dialog', { name: 'Tailored CV' });
  await screen.findByRole('button', { name: 'Save sections' });
};

describe('the CV page in You', () => {
  it('shows the CV templates with their own names and slot line', async () => {
    await openCvPage({ cvTemplates: [CV_TEMPLATE] });
    expect((screen.getByLabelText('CV Default template') as HTMLTextAreaElement).value).toBe(CV_TEMPLATE.text);
    expect(screen.getAllByText(/\{\{section:key\}\}/).length).toBeGreaterThan(0);
  });

  it('saves a CV template through the CV call, not the cover note’s', async () => {
    const save = vi.spyOn(api, 'saveCvTemplate').mockResolvedValue({ id: 'n', family: 'default', version: 2 });
    const cover = vi.spyOn(api, 'saveTemplate');
    await openCvPage({ cvTemplates: [CV_TEMPLATE] });
    fireEvent.click(screen.getByRole('button', { name: 'Save CV Default template' }));
    expect(await screen.findByText('Saved as version 2.')).toBeTruthy();
    expect(save).toHaveBeenCalledWith('default', CV_TEMPLATE.text);
    expect(cover).not.toHaveBeenCalled();
  });

  it('a section is built from a key, a limit and facts in order; only CV facts are offered', async () => {
    const save = vi.spyOn(api, 'saveCvSettings').mockImplementation((s) => Promise.resolve(s));
    await openCvPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add a section' }));
    fireEvent.change(screen.getByLabelText('Key, as in {{section:key}}'), { target: { value: 'recent' } });
    const pick = screen.getByLabelText('Add a fact to recent') as HTMLSelectElement;
    expect([...pick.options].map((o) => o.value)).toEqual(['', 'fx-1', 'fx-2']);
    fireEvent.change(pick, { target: { value: 'fx-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to section' }));
    fireEvent.change(screen.getByLabelText('Add a fact to recent'), { target: { value: 'fx-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to section' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move up: Ran a placeholder cluster for an example team' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save sections' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(save).toHaveBeenCalledWith({ sections: [{ key: 'recent', factIds: ['fx-1', 'fx-2'], maxBullets: 4 }] });
  });

  it('refuses a bad key in plain words before saving', async () => {
    const save = vi.spyOn(api, 'saveCvSettings');
    await openCvPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add a section' }));
    fireEvent.change(screen.getByLabelText('Key, as in {{section:key}}'), { target: { value: 'Recent Work' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save sections' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Section 1: a key is lower-case letters/);
    expect(save).not.toHaveBeenCalled();
  });

  it('names a retired fact the Worker refuses', async () => {
    vi.spyOn(api, 'saveCvSettings').mockRejectedValueOnce(new ApiError('retired', 400, 'UNKNOWN_FACT', { factId: 'fx-1' }));
    await openCvPage({ cvSections: [{ key: 'recent', factIds: ['fx-1'], maxBullets: 2 }] });
    fireEvent.click(screen.getByRole('button', { name: 'Save sections' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      '"Ran a placeholder cluster for an example team" is not in your facts any more, or it is retired. Remove it, then save again.',
    );
  });
});

describe('buildSections', () => {
  const d = (key: string, maxText = '3') => ({ id: 0, key, factIds: [], maxText });
  it('trims keys and reads limits', () => {
    expect(buildSections([d(' recent ', '2')])).toEqual({ ok: true, value: [{ key: 'recent', factIds: [], maxBullets: 2 }] });
  });
  it.each([
    ['a repeated key', [d('a'), d('a')]],
    ['a key with a capital', [d('Abc')]],
    ['a limit of 0', [d('a', '0')]],
    ['a limit of 13', [d('a', '13')]],
  ])('refuses %s', (_l, drafts) => {
    expect(buildSections(drafts).ok).toBe(false);
  });
});
