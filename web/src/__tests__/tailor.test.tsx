import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { careerApi, isDemoModeActive } from '@/api/client';
import { JobPageHarness } from './jobPageHarness';
import { ToastProvider } from '@/components/ui';
import apiFixtures from './fixtures/jobs.json';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <ToastProvider>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </ToastProvider>,
  );
}

const emptyDetail = {
  ...apiFixtures.detail,
  drive_artifacts: [],
  latest_tailor: null,
};

const version = {
  id: 'tr-1',
  number: 1,
  tier: 'deep',
  provider: 'claude',
  model: 'opus',
  created_at: '2026-11-28T20:00:00Z',
  label: null,
  instructions: null,
  standing_instructions: null,
  resume_title: 'Resume',
  resume_doc_url: 'https://docs.google.com/document/d/d1/edit' as string | null,
  cover_letter_title: 'Cover Letter',
  cover_letter_doc_url: 'https://docs.google.com/document/d/d2/edit' as string | null,
  prompt_version: 'tailor/v1',
  exported: true,
  grounding_flags: [] as { doc: string; item: string; reason: string }[],
};

const versionDetail = {
  ...version,
  resume_markdown: '# Candidate Resume\n<img src=x onerror=alert(1)> [site](javascript:alert(1))',
  cover_letter_markdown: 'Dear Hiring Team,',
  grounded_bullets: [
    {
      id: 'b1',
      source_file: 'profile/experience.md',
      section: 'Experience',
      text: 'Cut p99 API latency by 40%.',
      relevance_note: 'Directly matches reliability goal.',
    },
  ],
};

beforeEach(() => {
  vi.stubEnv('VITE_DEMO_MODE', 'false');
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('JOB-12 tailor API & job page', () => {
  it('tailorJob rejects 500 and 409 without falling back to demo data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'profile missing', code: 'PROFILE_NOT_LOADED' }, 409)),
    );
    await expect(careerApi.tailorJob('job-1')).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'PROFILE_NOT_LOADED',
    });
    expect(isDemoModeActive()).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'boom', code: 'INTERNAL_ERROR' }, 500)),
    );
    await expect(careerApi.tailorJob('job-1')).rejects.toMatchObject({
      name: 'ApiError',
      status: 500,
    });
    expect(isDemoModeActive()).toBe(false);
  });

  it('triggers POST /api/jobs/{id}/tailor and renders returned Docs + grounded bullets', async () => {
    let tailored = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        if (url === '/api/jobs/job-1' && (init.method ?? 'GET') === 'GET') {
          return json(
            tailored
              ? {
                  ...emptyDetail,
                  drive_artifacts: [
                    {
                      id: 'a1',
                      job_id: 'job-1',
                      kind: 'resume_doc',
                      drive_file_id: 'd1',
                      drive_url: 'https://docs.google.com/document/d/d1/edit',
                      title: 'Resume',
                      created_at: '2026-11-28T20:00:00Z',
                    },
                    {
                      id: 'a2',
                      job_id: 'job-1',
                      kind: 'cover_doc',
                      drive_file_id: 'd2',
                      drive_url: 'https://docs.google.com/document/d/d2/edit',
                      title: 'Cover Letter',
                      created_at: '2026-11-28T20:00:00Z',
                    },
                  ],
                  latest_tailor: {
                    id: 'tr-1',
                    tier: 'deep',
                    provider: 'claude',
                    model: 'opus',
                    created_at: '2026-11-28T20:00:00Z',
                    grounded_bullets: [
                      {
                        id: 'b1',
                        source_file: 'profile/experience.md',
                        section: 'Experience',
                        text: 'Cut p99 API latency by 40%.',
                        relevance_note: 'Directly matches reliability goal.',
                      },
                    ],
                  },
                }
              : emptyDetail,
          );
        }
        if (url === '/api/jobs/job-1/tailor/runs') {
          return json({ versions: tailored ? [version] : [], leftovers: [] });
        }
        if (url === '/api/jobs/job-1/tailor/runs/tr-1') return json(versionDetail);
        if (url === '/api/jobs/job-1/tailor' && init.method === 'POST') {
          tailored = true;
          return json({
            job_id: 'job-1',
            tailor_run_id: 'tr-1',
            provider: 'ollama',
            model: 'qwen3.5:9b',
            prompt_version: 'tailor/v1',
            exported: true,
            grounding_flags: [],
            resume_doc_url: 'https://docs.google.com/document/d/d1/edit',
            cover_letter_doc_url: 'https://docs.google.com/document/d/d2/edit',
            generated_at: '2026-11-28T20:00:00Z',
            grounded_bullets: [
              {
                id: 'b1',
                source_file: 'profile/experience.md',
                section: 'Experience',
                text: 'Cut p99 API latency by 40%.',
                relevance_note: 'Directly matches reliability goal.',
              },
            ],
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithQuery(<JobPageHarness jobId="job-1" />);
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Documents' })).toBeTruthy());
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }));

    const btn = await screen.findByRole('button', { name: /Tailor to Google Docs/ });
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(btn);
    // JOB-15: Docs are created only after confirming.
    fireEvent.click(await screen.findByRole('button', { name: 'Create Docs' }));

    await waitFor(() =>
      expect(screen.getByRole('link', { name: /Open Tailored Resume Doc/ })).toBeTruthy(),
    );
    expect(screen.getByRole('link', { name: /Open Tailored Cover Letter Doc/ })).toBeTruthy();
    expect(await screen.findByText('Cut p99 API latency by 40%.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Regenerate Docs/ })).toBeTruthy();

    // The preview is text only: nothing generated becomes markup or a link.
    const preview = screen.getByTestId('doc-preview');
    expect(preview.querySelector('img, a')).toBeNull();
    expect(preview.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(screen.getByText(/Edits you make in Google Docs are not shown here/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Cover letter' }));
    expect(preview.textContent).toContain('Dear Hiring Team,');
  });

  it('shows a run still working on the server and blocks a second one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/jobs/job-1') return json(emptyDetail);
        if (url === '/api/jobs/job-1/tailor/runs') {
          return json({ versions: [], leftovers: [], generating: true });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithQuery(<JobPageHarness jobId="job-1" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }));

    const btn = await screen.findByRole('button', { name: /Generating Docs/ });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows inline error alert when tailor returns 409 GOOGLE_NOT_CONNECTED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        if (url === '/api/jobs/job-1') return json(emptyDetail);
        if (url === '/api/jobs/job-1/tailor' && init.method === 'POST') {
          return json({ error: 'Google not connected', code: 'GOOGLE_NOT_CONNECTED' }, 409);
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithQuery(<JobPageHarness jobId="job-1" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }));
    fireEvent.click(await screen.findByRole('button', { name: /Tailor to Google Docs/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create Docs' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Connect Google in Settings first/i);
  });

  it('sends instructions, saves standing ones, and manages versions', async () => {
    const older = { ...version, id: 'tr-0', instructions: 'Shorter letter.', model: 'sonnet' };
    let leftovers = [
      {
        artifact_id: 'orphan-1',
        kind: 'resume_doc',
        title: 'Resume left behind',
        url: 'https://docs.google.com/document/d/orphan/edit',
        created_at: '2026-11-28T19:00:00Z',
      },
    ];
    let label: string | null = null;
    const sent: { method: string; url: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        if (method !== 'GET') {
          sent.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : null });
        }
        if (url === '/api/jobs/job-1') return json(emptyDetail);
        if (url === '/api/jobs/job-1/tailor/runs') {
          return json({
            versions: [{ ...version, number: 2 }, { ...older, label }],
            leftovers,
          });
        }
        if (url.startsWith('/api/jobs/job-1/tailor/runs/') && method === 'PATCH') {
          label = 'Sent copy';
          return json({ ...older, label });
        }
        if (url.startsWith('/api/jobs/job-1/tailor/runs/')) return json(versionDetail);
        if (url === '/api/jobs/job-1/tailor/leftovers/orphan-1') {
          leftovers = [];
          return json({ versions: [], leftovers });
        }
        if (url === '/api/tailor/preferences') {
          return json({
            standing_instructions: method === 'PUT' ? 'Plain language.' : '',
            updated_at: null,
          });
        }
        if (url === '/api/jobs/job-1/tailor') {
          return json(
            {
              error: 'No version was saved: delete the Doc \u201cResume\u201d in Drive.',
              code: 'TAILOR_INCOMPLETE',
            },
            409,
          );
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithQuery(<JobPageHarness jobId="job-1" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }));

    // Older version: its instructions can be reused.
    fireEvent.click(await screen.findByRole('button', { name: /Version 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reuse these instructions' }));
    const box = screen.getByRole('textbox', { name: 'Instructions for this version' });
    expect((box as HTMLTextAreaElement).value).toBe('Shorter letter.');

    fireEvent.click(screen.getByRole('button', { name: 'Name this version' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Version name' }), {
      target: { value: 'Sent copy' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await screen.findByRole('heading', { name: 'Sent copy' });

    fireEvent.click(screen.getByText('Standing instructions'));
    const standing = screen.getByRole('textbox', { name: 'Standing instructions' });
    await waitFor(() => expect((standing as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(standing, { target: { value: 'Plain language.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save standing instructions' }));
    await screen.findByText('On for every job');

    // Over the limit blocks generating.
    fireEvent.change(box, { target: { value: 'x'.repeat(2001) } });
    const generate = screen.getByRole('button', { name: /Regenerate Docs/ });
    expect((generate as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: 'Warmer.' } });
    fireEvent.click(generate);
    fireEvent.click(await screen.findByRole('button', { name: 'Create Docs' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'No version was saved: delete the Doc \u201cResume\u201d in Drive.',
    );

    expect(screen.getByRole('link', { name: /Resume left behind/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this list' }));
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: /Resume left behind/ })).toBeNull(),
    );

    expect(sent).toEqual([
      { method: 'PATCH', url: '/api/jobs/job-1/tailor/runs/tr-0', body: { label: 'Sent copy' } },
      {
        method: 'PUT',
        url: '/api/tailor/preferences',
        body: { standing_instructions: 'Plain language.' },
      },
      {
        method: 'POST',
        url: '/api/jobs/job-1/tailor',
        body: { instructions: 'Warmer.' },
      },
      { method: 'DELETE', url: '/api/jobs/job-1/tailor/leftovers/orphan-1', body: null },
    ]);
  });

  it('holds a flagged version back until Export anyway is confirmed', async () => {
    const flag = { doc: 'resume', item: 'At Globex since 2019.', reason: 'not in the cited facts: 2019, Globex' };
    const held = {
      ...version,
      resume_doc_url: null,
      cover_letter_doc_url: null,
      exported: false,
      grounding_flags: [flag],
    };
    let exported = false;
    const posts: { url: string; headers: Record<string, string> }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const now = exported ? { ...version, grounding_flags: [flag] } : held;
        if (url === '/api/jobs/job-1') return json(emptyDetail);
        if (url === '/api/jobs/job-1/tailor/runs') {
          return json({ versions: [now], leftovers: [] });
        }
        if (url === '/api/jobs/job-1/tailor/runs/tr-1/export' && init.method === 'POST') {
          posts.push({ url, headers: init.headers as Record<string, string> });
          exported = true;
          return json({ ...version, grounding_flags: [flag] });
        }
        if (url === '/api/jobs/job-1/tailor/runs/tr-1') return json({ ...versionDetail, ...now });
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithQuery(<JobPageHarness jobId="job-1" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }));

    await screen.findByRole('heading', { name: 'Held back for review' });
    expect(screen.getByText('No Docs yet')).toBeTruthy();
    expect(screen.getByText('Resume: not in the cited facts: 2019, Globex')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Open Tailored Resume Doc/ })).toBeNull();

    // The first click only opens the confirm, which lists the flags again.
    fireEvent.click(screen.getByRole('button', { name: 'Export anyway' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('At Globex since 2019.');
    expect(posts).toEqual([]);
    // The safe action has the focus, so a stray Enter exports nothing.
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'));

    const confirm = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent === 'Export anyway',
    )!;
    fireEvent.click(confirm);

    await screen.findByRole('heading', { name: 'Exported with flagged claims' });
    expect(screen.getByRole('link', { name: /Open Tailored Resume Doc/ })).toBeTruthy();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.headers['X-CareerOS-Confirm']).toBe('true');
    expect(posts[0]!.headers['Idempotency-Key']).toBeTruthy();
  });
});
