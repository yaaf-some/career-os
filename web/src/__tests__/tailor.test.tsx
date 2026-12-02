import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { careerApi } from '@/api/client';
import { ApiError } from '@/api/core';
import type { JobDetail } from '@/api/types';
import { ToastProvider, TooltipProvider } from '@/components/ui';
import { DocumentsTab } from '@/features/job/documents/DocumentsTab';
import type { TailorVersion } from '@/features/job/documents/api';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const SAMPLE_JOB: JobDetail = {
  id: 'job-1',
  title: 'Platform Engineer',
  company: 'Example Co',
  location: 'Remote',
  remotePolicy: 'Remote',
  compensation: null,
  source: 'manual',
  url: 'https://jobs.example.com/1',
  triageStatus: 'shortlisted',
  stage: 'saved',
  matchScore: 86,
  scoreBreakdown: null,
  matchSummary: 'Strong match',
  inPipeline: false,
  tags: [],
  postedAt: null,
  archivedAt: null,
  hasDescription: true,
  hasDeepEval: true,
  gmailStatus: 'none',
  nextFollowUpAt: null,
  discoveredAt: '2026-11-22T00:00:00Z',
  descriptionText: 'Kubernetes and Rust.',
  requirements: [],
  deepEval: null,
  tailor: {
    tailorRunId: null,
    generatedAt: null,
    groundedBullets: [],
  },
  gmailDraft: null,
  calendarReminders: [],
  gmailThreads: [],
};

const renderTab = (job = SAMPLE_JOB) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <TooltipProvider>
      <ToastProvider>
        <QueryClientProvider client={client}>
          <DocumentsTab job={job} />
        </QueryClientProvider>
      </ToastProvider>
    </TooltipProvider>,
  );
};

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('tailor & live documents tab', () => {
  it('tailorJob rejects 500 and 409 without falling back to demo data', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: 'LOCAL_AI_UNAVAILABLE', code: 'LOCAL_AI_UNAVAILABLE' }, 500)),
    );
    await expect(careerApi.tailorJob('job-1')).rejects.toMatchObject({
      status: 500,
      code: 'LOCAL_AI_UNAVAILABLE',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ error: 'Mount DATA_DIR/profile before tailoring', code: 'PROFILE_NOT_LOADED' }, 409),
      ),
    );
    await expect(careerApi.tailorJob('job-1')).rejects.toBeInstanceOf(ApiError);
  });

  it('generates locally, supports live Markdown editing, revert, manual blank version, print, and delete', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const printMock = vi.fn();
    vi.stubGlobal('print', printMock);

    let versions: TailorVersion[] = [
      {
        id: 'run-1',
        number: 1,
        tier: 'local',
        provider: 'ollama',
        model: 'qwen3.5:9b',
        prompt_version: 'tailor/v1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
        label: null,
        instructions: 'Short bullets.',
        standing_instructions: null,
        resume_title: 'Resume — Example Co',
        cover_letter_title: 'Cover Letter — Example Co',
        has_resume_edits: false,
        has_cover_letter_edits: false,
        grounding_flags: [
          {
            doc: 'resume',
            item: 'Claimed 99.99% SLA',
            reason: 'not in the cited facts: 99.99%',
          },
        ],
      },
    ];
    let details: Record<string, unknown> = {
      'run-1': {
        ...versions[0],
        resume_markdown: '# AI Resume\n\n- Built Rust pipelines.\n',
        cover_letter_markdown: '# AI Cover\n\nDear Hiring Team,\n',
        ai_resume_markdown: '# AI Resume\n\n- Built Rust pipelines.\n',
        ai_cover_letter_markdown: '# AI Cover\n\nDear Hiring Team,\n',
        grounded_bullets: [
          {
            id: 'f1',
            source_file: 'profile/experience.md',
            section: 'Acme',
            text: 'Built Rust pipelines.',
            relevance_note: 'Direct match.',
          },
        ],
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, url, body });

        if (url === '/api/tailor/preferences') {
          return json({ standing_instructions: '', updated_at: null });
        }
        if (url === '/api/jobs/job-1/tailor/runs' && method === 'GET') {
          return json({ versions, generating: false });
        }
        if (url === '/api/jobs/job-1/tailor/run-1' && method === 'GET') {
          return json(details['run-1']);
        }
        if (url === '/api/jobs/job-1/tailor/run-2' && method === 'GET') {
          return json(details['run-2']);
        }
        if (url === '/api/jobs/job-1/tailor/run-1' && method === 'PATCH') {
          const cur = details['run-1'] as Record<string, unknown>;
          const patch = body as {
            edited_resume_md?: string;
            revert_resume?: boolean;
          };
          const nextResume = patch.revert_resume
            ? (cur.ai_resume_markdown as string)
            : (patch.edited_resume_md ?? (cur.resume_markdown as string));
          const hasEdits = patch.revert_resume ? false : Boolean(patch.edited_resume_md);
          const next = {
            ...cur,
            resume_markdown: nextResume,
            has_resume_edits: hasEdits,
            updated_at: '2026-12-01T11:00:00Z',
          };
          details['run-1'] = next;
          versions = versions.map((v) =>
            v.id === 'run-1' ? { ...v, has_resume_edits: hasEdits } : v,
          );
          return json(next);
        }
        if (url === '/api/jobs/job-1/versions' && method === 'POST') {
          const created = {
            id: 'run-2',
            number: 2,
            tier: 'local',
            provider: 'manual',
            model: 'manual',
            prompt_version: null,
            created_at: '2026-12-01T12:00:00Z',
            updated_at: '2026-12-01T12:00:00Z',
            label: null,
            instructions: null,
            standing_instructions: null,
            resume_title: 'Resume — Example Co (v2)',
            cover_letter_title: 'Cover Letter — Example Co (v2)',
            has_resume_edits: false,
            has_cover_letter_edits: false,
            grounding_flags: [],
            resume_markdown: '# Manual Resume\n',
            cover_letter_markdown: '# Manual Cover\n',
            ai_resume_markdown: '# Manual Resume\n',
            ai_cover_letter_markdown: '# Manual Cover\n',
            grounded_bullets: [],
          };
          versions = [created, ...versions];
          details['run-2'] = created;
          return json(created);
        }
        if (url === '/api/jobs/job-1/tailor/run-2' && method === 'DELETE') {
          versions = versions.filter((v) => v.id !== 'run-2');
          return json({ deleted: true, id: 'run-2' });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderTab();

    // Grounding flags stay visible alongside the live editor.
    expect(await screen.findByTestId('grounding-flags')).toBeTruthy();
    expect(screen.getByText(/Claimed 99.99% SLA/)).toBeTruthy();

    // Switch editor to Markdown, edit text, save, and verify Edited badge + revert.
    fireEvent.click(await screen.findByRole('radio', { name: 'Markdown' }));
    const box = await screen.findByRole('textbox', { name: /Tailored resume Markdown source/i });
    fireEvent.change(box, { target: { value: '# Edited Resume\n\n- Tuned summary.\n' } });

    fireEvent.click(await screen.findByRole('button', { name: /^Save$/i }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PATCH' && c.url === '/api/jobs/job-1/tailor/run-1')).toBe(true),
    );
    expect(await screen.findByRole('button', { name: /Revert to AI draft/i })).toBeTruthy();

    // Print populates #print-root synchronously and invokes window.print().
    fireEvent.click(screen.getByRole('button', { name: /Print \/ Save PDF/i }));
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(document.getElementById('print-root')?.textContent).toContain('Tuned summary.');

    // Revert restores AI text.
    fireEvent.click(screen.getByRole('button', { name: /Revert to AI draft/i }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === 'PATCH' &&
            (c.body as { revert_resume?: boolean })?.revert_resume === true,
        ),
      ).toBe(true),
    );

    // Create a manual blank version and delete it via confirm dialog.
    fireEvent.click(screen.getByRole('button', { name: /New blank version/i }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/jobs/job-1/versions')).toBe(true));

    fireEvent.click(await screen.findByRole('button', { name: /^Delete$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Delete version/i }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/jobs/job-1/tailor/run-2')).toBe(true),
    );
  });
});
