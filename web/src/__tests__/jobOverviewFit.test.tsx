import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/core';
import { FitHorizon } from '@/components/FitHorizon';
import { ToastProvider } from '@/components/ui';
import { JobPage } from '@/features/job/JobPage';
import { evaluationViews, guardFlagLines, triageDetail } from '@/features/job/fit/api';
import { annotationRequest, errorText, type JobRow } from '@/features/job/overview/api';
import { buildPatch, parseSalary, toForm } from '@/features/job/overview/form';
import { effectiveJobTab, type JobTab } from '@/features/job/tabs';
import { UntrustedMarkdown as ReportMarkdown, parseMarkdown } from '@/lib/untrusted/UntrustedMarkdown';
import jobFixture from './fixtures/jobs.json';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const row = {
  title: 'Platform Engineer',
  company: 'Example Co',
  url: 'https://jobs.example.com/1',
  location: 'Remote',
  workplace_type: null,
  salary_min: 150000,
  salary_max: null,
  salary_currency: null,
  yoe_label: null,
  tier1_json: '{"archetype":" Platform ","scored_without_description":true}',
} as JobRow;

describe('job details form', () => {
  it('sends only what changed, with blank fields cleared', () => {
    const opened = toForm(row);
    expect(buildPatch(opened, opened)).toEqual({ patch: {} });
    expect(
      buildPatch(opened, {
        ...opened,
        title: ' Staff Engineer ',
        location: '',
        workplace_type: 'hybrid',
        salary_min: '',
        salary_max: '180k',
      }),
    ).toEqual({
      patch: {
        title: 'Staff Engineer',
        location: null,
        workplace_type: 'hybrid',
        salary_min: null,
        salary_max: 180000,
      },
    });
  });

  it('explains values it cannot send', () => {
    const opened = toForm(row);
    for (const change of [{ title: ' ' }, { url: 'javascript:alert(1)' }, { salary_max: 'lots' }]) {
      expect(buildPatch(opened, { ...opened, ...change })).toHaveProperty('error');
    }
    expect(parseSalary('150,000')).toBe(150000);
    expect(parseSalary('92.5k')).toBe(92500);
    expect(parseSalary('-1')).toBeUndefined();
    expect(parseSalary('150.000')).toBeUndefined();
    expect(parseSalary('150.000k')).toBeUndefined();
  });

  it('drops the error kind from API messages', () => {
    expect(errorText(new ApiError('bad request: title cannot be empty', 400, 'BAD_REQUEST'))).toBe(
      'title cannot be empty',
    );
  });

  it('keeps ids and tags out of the path structure', () => {
    expect(annotationRequest('job 1', { type: 'removeTag', tag: 'a/b & c' })[0]).toBe(
      '/api/jobs/job%201/tags?tag=a%2Fb+%26+c',
    );
  });
});

describe('fit details', () => {
  it('lists every evaluation, newest first, old ones included', () => {
    const base = {
      model: 'm',
      provider: 'mock',
      overall_score: 4,
      archetype: null,
      blocks_json: null,
      report_md: '  ',
    };
    const views = evaluationViews([
      { ...base, id: 'old', tier: 'balanced', created_at: '2026-01-01T00:00:00Z' },
      { ...base, id: 'new', tier: 'fast', created_at: '2026-01-02T00:00:00Z' },
    ]);
    expect(views.map((v) => v.id)).toEqual(['new', 'old']);
    expect(views[0]).toMatchObject({ verdict: '4.0 / 5', ranBy: 'mock · m', reportMd: null });
  });

  it('reads the archetype and guard flags without trusting their shape', () => {
    expect(triageDetail(row)).toEqual({ archetype: 'Platform', scoredWithoutDescription: true });
    expect(guardFlagLines(null)).toEqual([]);
    expect(guardFlagLines('not json')).toEqual([]);
    expect(guardFlagLines('{"flagged":false,"hiddenBlocks":3}')).toEqual([]);
    expect(guardFlagLines('{"flagged":true,"verdict":"flagged","instructionCount":2}')).toEqual([
      'flagged',
      'Text written as instructions to an AI: 2',
    ]);
  });

  it('parses the report structure', () => {
    expect(
      parseMarkdown('## Title\n\n- one\n  - nested\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\ntext\nmore'),
    ).toEqual([
      { type: 'heading', level: 2, text: 'Title' },
      {
        type: 'list',
        ordered: false,
        items: [
          { text: 'one', depth: 0 },
          { text: 'nested', depth: 1 },
        ],
      },
      { type: 'table', rows: [['a', 'b'], ['1', '2']] },
      { type: 'paragraph', text: 'text more' },
    ]);
  });

  it('never turns report text into HTML or links', () => {
    const { container } = render(
      <ReportMarkdown
        source={
          '<img src=x onerror=alert(1)>\n\n**bold** [click](javascript:alert(1)) ![pic](https://tracker.example.com/p.png) snake_case_name\n\n```\n<script>x</script>'
        }
      />,
    );
    expect(container.querySelector('img, a, script')).toBeNull();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(container.textContent).toContain('click (javascript:alert(1)');
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.textContent).toContain('snake_case_name');
  });
});

function stubMatchMedia(isDesktop: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: isDesktop && query === '(min-width: 1024px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ToastProvider>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </ToastProvider>,
  );
}

function JobPageControlled({ initialTab = 'overview' }: { initialTab?: JobTab }) {
  const [tab, setTab] = useState<JobTab>(initialTab);
  return <JobPage jobId="job-1" tab={tab} onTabChange={setTab} onBack={() => {}} />;
}

describe('JobPage adaptive layout', () => {
  it('effectiveJobTab maps fit to overview on desktop and keeps fit on mobile', () => {
    expect(effectiveJobTab('fit', true)).toBe('overview');
    expect(effectiveJobTab('fit', false)).toBe('fit');
    expect(effectiveJobTab('overview', true)).toBe('overview');
    expect(effectiveJobTab('activity', true)).toBe('activity');
    expect(effectiveJobTab('documents', true)).toBe('documents');
  });

  it('FitHorizon adapts to custom and zero scoring weights without dividing by zero', () => {
    render(
      <FitHorizon
        score={82}
        breakdown={{ roleStack: 40, levelReachability: 20, vibeCulture: 22, logisticsComp: 0 }}
        weights={{ role_stack: 50, level_reachability: 25, vibe_culture: 25, logistics_comp: 0 }}
      />,
    );
    const horizon = screen.getByTestId('fit-horizon');
    expect(within(horizon).getByText('Role 40/50')).toBeTruthy();
    expect(within(horizon).getByText('Level 20/25')).toBeTruthy();
    expect(within(horizon).getByText('Company 22/25')).toBeTruthy();
    expect(within(horizon).getByText('Logistics 0/0')).toBeTruthy();
  });

  it('renders 3 tabs and sticky right rail on desktop', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    stubMatchMedia(true);
    const detailWithBreakdown = {
      ...jobFixture.detail,
      job: {
        ...jobFixture.detail.job,
        tier1_score: 88,
        tier1_json: JSON.stringify({
          job_id: 'job-1',
          score: 88,
          breakdown: {
            role_stack: 36,
            level_reachability: 18,
            vibe_culture: 21,
            logistics_comp: 13,
          },
          recommended_status: 'pending_triage',
          rationale: 'Strong platform match.',
          archetype: 'Platform',
        }),
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/jobs/job-1') return json(detailWithBreakdown);
        if (url === '/api/jobs/job-1/annotations') return json({ notes: [], tags: [] });
        if (url === '/api/jobs/job-1/tailor/runs') return json({ versions: [], leftovers: [], generating: false });
        if (url === '/api/rules') {
          return json({
            defaultWeights: { role_stack: 35, level_reachability: 25, vibe_culture: 25, logistics_comp: 15 },
            targeting: {
              status: { source: 'files', updatedAt: null, fileFound: true, problem: null },
              rules: {
                scoring_weights: { role_stack: 40, level_reachability: 20, vibe_culture: 25, logistics_comp: 15 },
              },
            },
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithQuery(<JobPageControlled initialTab="fit" />);

    await waitFor(() => expect(screen.getByTestId('job-rail')).toBeTruthy());

    // 3 tabs on desktop; tab="fit" falls back to Overview.
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Overview',
      'Activity',
      'Documents',
    ]);
    expect(screen.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('tab', { name: 'Fit' })).toBeNull();

    // Right rail carries FitHorizon and CompanyScoutCard.
    const rail = screen.getByTestId('job-rail');
    expect(within(rail).getByTestId('company-scout-card')).toBeTruthy();
    expect(within(rail).getByTestId('fit-horizon')).toBeTruthy();
    await waitFor(() => expect(within(rail).getByText('Role 36/40')).toBeTruthy());
    expect(within(rail).getByText('Level 18/20')).toBeTruthy();
    expect(within(rail).getByText('Company 21/25')).toBeTruthy();
    expect(within(rail).getByText('Logistics 13/15')).toBeTruthy();

    // Overview omits duplicate Fit breakdown card and shows Deep analysis inline.
    expect(screen.queryByText('Fit breakdown')).toBeNull();
    expect(screen.getByText('Deep analysis')).toBeTruthy();
  });

  it('renders 4 tabs including Fit and single-column layout on mobile', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    stubMatchMedia(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/jobs/job-1') return json(jobFixture.detail);
        if (url === '/api/jobs/job-1/annotations') return json({ notes: [], tags: [] });
        if (url === '/api/jobs/job-1/tailor/runs') return json({ versions: [], leftovers: [], generating: false });
        return json({ error: 'not found' }, 404);
      }),
    );

    renderWithQuery(<JobPageControlled />);

    await waitFor(() => expect(screen.getByText('Staff Platform Engineer')).toBeTruthy());

    expect(screen.queryByTestId('job-rail')).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Overview',
      'Fit',
      'Activity',
      'Documents',
    ]);
    expect(screen.getByTestId('fit-pill')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Fit' }));
    await waitFor(() => expect(screen.getByTestId('company-scout-card')).toBeTruthy());
  });
});
