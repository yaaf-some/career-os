import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { canUseAshbyEmbed, plainScanError, searchLinks, webLink } from '@/features/sources/describe';
import { SourcesView } from '@/features/sources/SourcesView';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const source = {
  id: 's1',
  company: 'Example One',
  provider: 'ashby',
  careers_url: 'https://jobs.ashbyhq.com/exampleone',
  board_id: null,
  enabled: true,
  notes: null,
  last_scanned_at: '2026-11-28T10:00:00Z',
  last_error: 'HTTP 404 Not Found',
  matched_count: 2,
  ashby_embed: false,
  last_result: null,
  board_url: 'https://jobs.ashbyhq.com/exampleone',
};

const posting = {
  id: 'f1',
  url: 'https://jobs.example.com/1',
  company: 'Example One',
  title: '<img src=x onerror=alert(1)> Seller',
  location: 'Remote',
  reason_code: 'TITLE_NOT_TARGET',
  reason_detail: null,
  created_at: '2026-11-28T10:00:00Z',
  job_id: null,
};

type Call = { url: string; method: string; body: unknown };

function setup(filtered = [posting]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (url === '/api/sources' && method === 'GET') {
        return json({ sources: [source], filtered_audit: filtered });
      }
      if (url === '/api/search-presets') return json({ presets: [] });
      if (url === '/api/sources/scan') {
        return json({
          sources_scanned: 1,
          results: [
            {
              source_id: 's1',
              company: 'Example One',
              counts: { fetched: 3, ingested: 1, duplicates: 0, filtered: 2 },
              error: null,
            },
          ],
        });
      }
      if (url.endsWith('/add')) return json({ job_id: 'j9', created: true });
      if (method === 'DELETE') return json({ deleted: true, id: 's1', jobs_kept: 2 });
      return json(source);
    }),
  );
  const onOpenJob = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ToastProvider>
      <QueryClientProvider client={client}>
        <SourcesView onOpenJob={onOpenJob} />
      </QueryClientProvider>
    </ToastProvider>,
  );
  return { calls, onOpenJob };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('sources manager', () => {
  it('shows the error in plain words and scans one source', async () => {
    const { calls } = setup();
    expect(await screen.findByText("The job board wasn't found. Check the board address.")).toBeTruthy();
    expect(screen.getByText(/Read the embedded board/)).toBeTruthy();
    const board = screen.getByRole('link', { name: 'Job board' });
    expect(board.getAttribute('href')).toBe('https://jobs.ashbyhq.com/exampleone');

    fireEvent.click(screen.getByRole('button', { name: 'Scan Example One now' }));
    await waitFor(() =>
      expect(calls.find((c) => c.url === '/api/sources/scan')?.body).toEqual({ source_id: 's1' }),
    );
    expect(await screen.findByText(/Example One: 3 found · 1 new · 2 filtered out/)).toBeTruthy();
  });

  it('says what happens to saved jobs before deleting', async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Example One' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Its 2 saved jobs stay in your jobs/)).toBeTruthy();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete source' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/sources/s1'),
    );
  });

  it('keeps the embed option off until it is turned on', async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Example One' }));
    const dialog = await screen.findByRole('dialog');
    const toggle = within(dialog).getByRole('switch', { name: 'Read the embedded board' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ ashby_embed: true }),
    );
  });

  it('shows filtered postings as plain text and adds one anyway', async () => {
    const { calls, onOpenJob } = setup([
      posting,
      { ...posting, id: 'f2', title: 'Bad link', url: 'javascript:alert(1)' },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: /Filtered out by scans/ }));
    expect(screen.getByText(posting.title)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    // A non-web address gets neither a link nor the add button.
    expect(screen.getAllByRole('link', { name: 'View posting' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Add Bad link anyway' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: `Add ${posting.title} anyway` }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open job' }));
    expect(onOpenJob).toHaveBeenCalledWith('j9');
    expect(calls.some((c) => c.url === '/api/sources/filtered/f1/add')).toBe(true);
  });

  it('adds the starter searches', async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Add starter searches' }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.url === '/api/search-presets' && c.method === 'POST').length,
      ).toBe(3),
    );
  });
});

describe('source wording', () => {
  it('explains scan errors', () => {
    expect(plainScanError('HTTP 429 Too Many Requests')).toMatch(/slow down/);
    expect(plainScanError('upstream service error: scanner sidecar returned 500: HTTP 404')).toMatch(
      /scanner service/,
    );
    expect(plainScanError('no provider matched')).toMatch(/can't read/);
    expect(plainScanError('something odd')).toBe('The last scan of this board failed.');
  });

  it('only links to web addresses and encodes search text', () => {
    expect(webLink('javascript:alert(1)')).toBeNull();
    expect(webLink('not a url')).toBeNull();
    for (const { href } of searchLinks('a&b=c #d')) {
      const url = new URL(href);
      expect(url.protocol).toBe('https:');
      expect(url.searchParams.get('q') ?? url.searchParams.get('keywords')).toBe('a&b=c #d');
    }
    expect(canUseAshbyEmbed('lever', 'https://jobs.ashbyhq.com/x')).toBe(false);
    expect(canUseAshbyEmbed('auto', 'https://jobs.ashbyhq.com/x')).toBe(true);
  });
});
