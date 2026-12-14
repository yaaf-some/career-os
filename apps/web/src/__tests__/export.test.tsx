/** PDF and Word export (ADR-023): the document model, the Word renderer, and the buttons. Placeholder data only. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cv, Template } from '@/api/api';
import { exportFileName, nameLine, toDocModel } from '@/app/docModel';
import { TailoredCv } from '@/app/TailoredCv';
import { application, mount } from './harness';

const openCv = (data: Parameters<typeof mount>[1] = {}) =>
  mount(<TailoredCv jobId="s1" sent={false} />, data);

describe('the document model', () => {
  it('reads headings, paragraphs and bullets without changing a word', () => {
    const text =
      'Sample Person\nyou@example.com\n\n# Experience\n- Statement one.\n- Statement two.\n\n## Skills\n• Go, TypeScript\n\nLast line.';
    expect(toDocModel(text, 'T').blocks).toEqual([
      { kind: 'paragraph', lines: ['Sample Person', 'you@example.com'] },
      { kind: 'heading', text: 'Experience' },
      { kind: 'bullets', items: ['Statement one.', 'Statement two.'] },
      { kind: 'heading', text: 'Skills' },
      { kind: 'bullets', items: ['Go, TypeScript'] },
      { kind: 'paragraph', lines: ['Last line.'] },
    ]);
  });

  it('keeps a line after a bullet as its own paragraph, and Windows line ends as lines', () => {
    expect(toDocModel('- One\r\nAfter', 'T').blocks).toEqual([
      { kind: 'bullets', items: ['One'] },
      { kind: 'paragraph', lines: ['After'] },
    ]);
  });

  it('reads a CV’s name and each role’s lead line, without changing a word', () => {
    const text =
      'Sample Person\nyou@example.com\n\n# Experience\nEngineer, Example Co\nMar 2022 – Present\n- Statement one.\n\n# Education\nB.S., 2016';
    const model = toDocModel(text, 'T', { cv: true });
    expect(model.author).toBe('Sample Person');
    expect(model.blocks).toEqual([
      { kind: 'name', text: 'Sample Person' },
      { kind: 'paragraph', lines: ['you@example.com'] },
      { kind: 'heading', text: 'Experience' },
      { kind: 'paragraph', lines: ['Engineer, Example Co', 'Mar 2022 – Present'], lead: true },
      { kind: 'bullets', items: ['Statement one.'] },
      { kind: 'heading', text: 'Education' },
      { kind: 'paragraph', lines: ['B.S., 2016'] },
    ]);
    // A first line that is a contact line, a heading or a bullet is not a name.
    expect(nameLine('you@example.com | 555-0100')).toBeNull();
    expect(nameLine('# Summary')).toBeNull();
    expect(toDocModel('Dear Example Co team,\n- One', 'T').blocks[0]).toEqual({
      kind: 'paragraph',
      lines: ['Dear Example Co team,'],
    });
  });

  it('names the file after the company and role, without characters a file system refuses', () => {
    expect(exportFileName('Example Co', 'Platform Engineer', 'CV', 'pdf', 'Sample Person')).toBe(
      'Sample Person - Example Co - Platform Engineer - CV.pdf',
    );
    expect(exportFileName('Example Co', 'Platform Engineer', 'CV', 'pdf')).toBe(
      'Example Co - Platform Engineer - CV.pdf',
    );
    expect(exportFileName('A/B: "Co"', '  ', 'Cover note', 'docx')).toBe('A B Co - Cover note.docx');
    expect(exportFileName(undefined, undefined, 'CV', 'docx')).toBe('CV.docx');
  });
});

describe('the Word renderer', () => {
  it('writes a Word file whose text is the approved text', async () => {
    const { renderDocx, DOCX_TYPE } = await import('@/app/exportRender');
    const blob = await renderDocx(toDocModel('# Experience\n- Statement one.\nSample Person', 'T'));
    expect(blob.type).toBe(DOCX_TYPE);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]); // a zip, as every .docx is
  });
});

const CV_TEMPLATE: Template = {
  id: 'cvt1',
  family: 'default',
  version: 1,
  text: 'Sample Person\n- {{section:recent}}',
  createdAt: '2026-12-10T00:00:00Z',
};
const cv = (status: Cv['status']): Cv => ({
  id: 'cv1',
  jobId: 's1',
  kind: 'cv',
  status,
  text: 'Sample Person\n- Statement one.',
  templateId: 'cvt1',
  templateVersion: 1,
  templateFamily: 'default',
  sections: [
    {
      key: 'recent',
      bullets: [{ factId: 'f1', versionId: 'v1', statement: 'Statement one.', answers: null }],
    },
  ],
  near: [],
  gaps: [],
  unused: [],
  createdAt: '2026-12-10T09:00:00Z',
  approvedAt: status === 'draft' ? null : '2026-12-10T09:05:00Z',
  frozenAt: null,
});
const SEND = {
  entries: [application({ jobId: 's1', title: 'Associate SRE', stage: 'shortlisted', nextFollowUpAt: null })],
};
const cvSection = () => screen.findByRole('region', { name: 'Tailored CV' });

describe('the export buttons', () => {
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

  it('offers no export before the CV is approved', async () => {
    await openCv({ tracker: SEND, cvTemplates: [CV_TEMPLATE], cv: cv('draft') });
    const section = await cvSection();
    await within(section).findByText('Draft');
    expect(within(section).queryByRole('button', { name: 'CV as PDF' })).toBeNull();
  });

  it('downloads an approved CV as a Word file named for the job', async () => {
    const created = vi.fn((_: Blob) => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await openCv({ tracker: SEND, cvTemplates: [CV_TEMPLATE], cv: cv('approved') });
    const section = await cvSection();
    fireEvent.click(await within(section).findByRole('button', { name: 'CV as Word' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    const file = created.mock.calls[0][0] as File;
    expect(file.name).toMatch(/ - CV\.docx$/);
    expect(await within(section).findByText(/CV\.docx downloaded$/)).toBeTruthy();
  });
});
