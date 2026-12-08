import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { DiscoveredSection } from '@/features/sources/DiscoveredSection';
import type { DiscoveryResponse } from '@/features/sources/discovery';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SAMPLE: DiscoveryResponse = {
  last_run: {
    id: 'run-1',
    status: 'succeeded',
    stop_reason: null,
    counts: {
      board_probe: {
        requests: 12,
        rows: 40,
        new: 1,
        duplicate: 0,
        filtered: 0,
        model_calls: 0,
        model_seconds: 0,
        suggestions: 3,
      },
    },
    started_at: '2026-12-04T02:00:00Z',
    ended_at: '2026-12-04T02:05:00Z',
  },
  sources: [
    {
      source: 'ats_index',
      last_success_at: '2026-12-04T02:01:00Z',
      last_error: null,
      backoff_until: null,
      off_reason: null,
    },
    {
      source: 'board_probe',
      last_success_at: '2026-12-04T02:05:00Z',
      last_error: 'HTTP 503',
      backoff_until: null,
      off_reason: null,
    },
  ],
  suggestions: [
    {
      id: 'sug-board',
      kind: 'board',
      source: 'board_probe',
      credit: null,
      job: null,
      has_description: false,
      board: {
        company: 'Acme Cloud',
        provider: 'greenhouse',
        board_name: 'acmecloud',
        careers_url: 'https://job-boards.greenhouse.io/acmecloud',
        postings: 14,
        matches: 3,
      },
      query: null,
      quotes: [],
      reason: '3 of 14 postings matched your target rules',
      possible_duplicate_job_id: null,
      created_at: '2026-12-04T02:04:00Z',
    },
    {
      id: 'sug-job',
      kind: 'job',
      source: 'himalayas',
      credit: { label: 'Powered by Himalayas', url: 'https://himalayas.app' },
      job: {
        url: 'javascript:alert(1)',
        company: '<script>alert(1)</script> Corp',
        title: 'Platform Engineer <img src=x onerror=alert(1)>',
        location: 'Remote',
        workplace_type: 'remote',
        posted_at: null,
        guard_flags_json: '["hidden_text"]',
      },
      has_description: true,
      board: null,
      query: null,
      quotes: [{ field: 'title', quote: 'Platform Engineer' }],
      reason: 'Matched role family',
      possible_duplicate_job_id: 'job-existing',
      created_at: '2026-12-04T02:04:01Z',
    },
    {
      id: 'sug-query',
      kind: 'query',
      source: 'searxng',
      credit: null,
      job: null,
      has_description: false,
      board: null,
      query: {
        query_id: 'q-1',
        source: 'searxng',
        text: 'site:jobs.ashbyhq.com "platform engineer" remote',
      },
      quotes: [],
      reason: 'Proposed by planner',
      possible_duplicate_job_id: null,
      created_at: '2026-12-04T02:04:02Z',
    },
  ],
};

function renderSection(onOpenJob?: (id: string) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ToastProvider>
      <QueryClientProvider client={qc}>
        <DiscoveredSection onOpenJob={onOpenJob} />
      </QueryClientProvider>
    </ToastProvider>,
  );
}

describe('DiscoveredSection (AI-led discovery, PR 5)', () => {
  it('renders board, job, and query rows safely with quotes, flags, host, credit, and run state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/discovery') return json(SAMPLE);
        return json({ error: 'not found' }, 404);
      }),
    );

    const onOpenJob = vi.fn();
    renderSection(onOpenJob);

    expect(await screen.findByTestId('discovered-section')).toBeTruthy();
    expect(screen.getByTestId('discovery-last-run').textContent).toContain('40 scanned · 3 suggested');
    expect(screen.getByTestId('discovery-source-states').textContent).toContain('board_probe · HTTP 503');

    // Board row renders safe https link and host.
    const boardLink = screen.getByRole('link', { name: /Acme Cloud \(greenhouse\)/ });
    expect(boardLink.getAttribute('href')).toBe('https://job-boards.greenhouse.io/acmecloud');
    expect(screen.getByText('job-boards.greenhouse.io')).toBeTruthy();

    // Job row: hostile HTML is rendered as literal text; javascript: URL is NOT linked.
    expect(screen.getByText(/<script>alert\(1\)<\/script> Corp/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Platform Engineer/ })).toBeNull();
    expect(screen.getByText(/Flagged by posting guard: hidden_text/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Powered by Himalayas' }).getAttribute('href')).toBe(
      'https://himalayas.app',
    );
    fireEvent.click(screen.getByRole('button', { name: 'View job' }));
    expect(onOpenJob).toHaveBeenCalledWith('job-existing');

    // Query row renders query text.
    expect(screen.getByText('site:jobs.ashbyhq.com "platform engineer" remote')).toBeTruthy();
  });

  it('supports keyboard approve/reject and batch selection', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`);
        if (url === '/api/discovery') return json(SAMPLE);
        if (url.endsWith('/approve')) return json({ id: 'x', status: 'approved', job_id: null, source_id: 's1' });
        if (url.endsWith('/reject')) return json({ id: 'x', status: 'rejected', job_id: null, source_id: null });
        return json({ error: 'not found' }, 404);
      }),
    );

    renderSection();
    const boardRow = await screen.findByTestId('discovery-row-sug-board');
    fireEvent.keyDown(boardRow, { key: 'a' });
    await waitFor(() =>
      expect(calls).toContain('POST /api/discovery/suggestions/sug-board/approve'),
    );

    const queryRow = screen.getByTestId('discovery-row-sug-query');
    fireEvent.keyDown(queryRow, { key: 'r' });
    await waitFor(() =>
      expect(calls).toContain('POST /api/discovery/suggestions/sug-query/reject'),
    );

    // Batch reject on selected row.
    const checkbox = screen.getByRole('checkbox', { name: /Select Acme Cloud/ });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Reject selected' }));
    await waitFor(() =>
      expect(calls).toContain('POST /api/discovery/suggestions/sug-board/reject'),
    );
  });
});
