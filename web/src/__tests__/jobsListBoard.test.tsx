import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '@/api/types';
import { ToastProvider } from '@/components/ui';
import { planBulk } from '@/features/jobs/BulkBar';
import { TrackerView } from '@/features/jobs/PipelineView';
import { BULK_CHUNK, runBulk } from '@/features/jobs/api';
import {
  matchesFilters,
  matchesStatus,
  parseJobsSearch,
  searchKey,
  sortJobs,
} from '@/features/jobs/filters';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function job(over: Partial<JobSummary>): JobSummary {
  return {
    id: 'a',
    title: 'Platform Engineer',
    company: 'Example Co',
    location: 'Remote - US',
    remotePolicy: 'unknown',
    compensation: null,
    source: 'ats_board',
    url: 'https://jobs.example.com/a',
    triageStatus: 'pending',
    stage: 'saved',
    inPipeline: false,
    tags: [],
    postedAt: null,
    archivedAt: null,
    matchScore: 80,
    scoreBreakdown: null,
    matchSummary: '',
    hasDescription: true,
    hasDeepEval: false,
    gmailStatus: 'none',
    nextFollowUpAt: null,
    discoveredAt: '2026-11-01T00:00:00Z',
    ...over,
  };
}

describe('job list filters', () => {
  it('keeps only well-formed URL values', () => {
    expect(
      parseJobsSearch({
        view: 'grid',
        q: 123,
        status: 'nope',
        stage: 'applied',
        min: '70',
        max: 400,
        remote: 'moon',
        tags: 'dream',
        sort: 'score',
        archived: 'true',
        extra: 'x',
      }),
    ).toEqual({ q: '123', stage: 'applied', min: 70, max: 100, tags: ['dream'], archived: true });
    expect(searchKey({ tags: ['b', 'a'], q: 'x' })).toBe(searchKey({ q: 'x', tags: ['a', 'b'] }));
  });

  it('combines search, score, workplace and tags', () => {
    const j = job({ tags: ['Dream', 'referral'] });
    expect(matchesFilters(j, { q: 'platform example', remote: 'remote', tags: ['dream'] })).toBe(true);
    expect(matchesFilters(j, { q: 'platform nowhere' })).toBe(false);
    expect(matchesFilters(j, { tags: ['dream', 'other'] })).toBe(false);
    expect(matchesFilters(job({ matchScore: null }), { max: 90 })).toBe(false);
    expect(matchesFilters(j, { stage: 'saved' })).toBe(false);
    expect(matchesStatus(job({ triageStatus: 'rejected' }), 'skipped')).toBe(true);
  });

  it('sorts with unscored and undated jobs last', () => {
    const jobs = [
      job({ id: 'none', matchScore: null, company: 'alpha' }),
      job({ id: 'low', matchScore: 10, company: 'Zed', nextFollowUpAt: '2026-12-01T00:00:00Z' }),
      job({ id: 'high', matchScore: 90, company: 'Mid' }),
    ];
    const ids = (list: JobSummary[]) => list.map((j) => j.id);
    expect(ids(sortJobs(jobs))).toEqual(['high', 'low', 'none']);
    expect(ids(sortJobs(jobs, 'company'))).toEqual(['none', 'high', 'low']);
    expect(ids(sortJobs(jobs, 'followup'))[0]).toBe('low');
  });
});

describe('bulk changes', () => {
  it('leaves pipeline jobs alone when skipping', () => {
    const plan = planBulk({ type: 'skip' }, [
      job({ id: 'a' }),
      job({ id: 'b', inPipeline: true }),
      job({ id: 'c', triageStatus: 'skipped' }),
    ]);
    expect(plan.ids).toEqual(['a']);
    expect(plan.leftAlone).toBe(2);
  });

  it('never returns a blacklisted job to review in bulk', () => {
    const plan = planBulk({ type: 'restore' }, [
      job({ id: 'a', triageStatus: 'skipped' }),
      job({ id: 'b', triageStatus: 'rejected' }),
    ]);
    expect(plan.ids).toEqual(['a']);
  });

  it('reports server failures, unconfirmed requests and unsent jobs', async () => {
    const ids = Array.from({ length: BULK_CHUNK * 2 + 1 }, (_, i) => `job-${i}`);
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const sent = (JSON.parse(String(init.body)) as { job_ids: string[] }).job_ids;
        if (++call === 2) throw new TypeError('offline');
        return json({
          updated: sent.slice(1),
          failed: [{ job_id: sent[0], error: 'job not found' }],
        });
      }),
    );
    const out = await runBulk({ type: 'archive' }, ids);
    expect(call).toBe(2);
    expect(out.updated).toHaveLength(BULK_CHUNK - 1);
    expect(out.failed[0]).toEqual({ id: 'job-0', error: 'job not found' });
    expect(out.failed.filter((f) => f.error.startsWith('Not confirmed'))).toHaveLength(BULK_CHUNK);
    expect(out.failed.at(-1)).toEqual({ id: ids.at(-1), error: 'Not sent' });
  });
});

describe('board', () => {
  it('puts a card back and says why when a move fails', async () => {
    const entry = {
      applicationId: 'app-1',
      jobId: 'job-1',
      company: 'Example Co',
      title: 'Platform Engineer',
      stage: 'applied',
      matchScore: 80,
      threadSubject: null,
      threadCount: 0,
      threadsNeedReply: false,
      lastActivityAt: '2026-11-01T00:00:00Z',
      nextFollowUpAt: null,
      notes: '',
    };
    let finishPatch: (res: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit = {}) =>
        init.method === 'PATCH'
          ? new Promise<Response>((resolve) => {
              finishPatch = resolve;
            })
          : Promise.resolve(json({ entries: [entry] })),
      ),
    );
    render(
      <ToastProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <TrackerView onSelectRole={() => {}} />
        </QueryClientProvider>
      </ToastProvider>,
    );
    const menu = () =>
      screen.getByRole<HTMLSelectElement>('combobox', {
        name: 'Change stage for Platform Engineer at Example Co',
      });
    await waitFor(() => expect(menu().value).toBe('applied'));

    fireEvent.change(menu(), { target: { value: 'offer' } });
    // Moved before the server answers.
    await waitFor(() => expect(menu().value).toBe('offer'));
    finishPatch(json({ error: 'database is busy', code: 'DATABASE_ERROR' }, 500));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('database is busy'));
    expect(menu().value).toBe('applied');
  });
});
