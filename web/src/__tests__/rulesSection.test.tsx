import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import type { RulesResponse } from '@/features/settings/rules/api';
import { RulesSection } from '@/features/settings/rules/RulesSection';
import { balanceWeights, weightTotal } from '@/features/settings/rules/weights';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const status = { source: 'files', updatedAt: null, fileFound: true, problem: null } as const;
const weights = {
  role_stack: 35,
  level_reachability: 25,
  vibe_culture: 25,
  logistics_comp: 15,
};
const rules: RulesResponse = {
  targeting: {
    status,
    rules: {
      schema_version: 1,
      status: 'verified',
      updated_at: null,
      use_in: [],
      candidate: {
        years_of_experience: 2,
        authorized_in: [],
        needs_sponsorship: null,
        home_location: null,
        timezone: 'Etc/UTC',
      },
      roles: {
        primary: ['Example Engineer'],
        secondary: [],
        level_band: { label: null, min_yoe: null, max_yoe: 3 },
      },
      compensation: { currency: null, target_range: null, minimum: null, status: null },
      location_policy: {
        remote_us: null,
        metro_hybrid_or_onsite: [],
        strict_5day_nonlocal_onsite: null,
        max_commute_minutes: null,
      },
      scoring_weights: weights,
      scanner_filters: {
        max_yoe: null,
        max_posting_age_days: null,
        strict_location: null,
        target_title_keywords: [],
        excluded_seniority: [],
        excluded_domains: [],
      },
      hard_dealbreakers: [],
      positive_boosts: [],
      tbd_topics: [],
    },
  },
  skills: {
    status: { ...status, source: 'none', fileFound: false },
    rules: {
      status: null,
      updated_at: null,
      use_in: [],
      strong_production: [],
      working_hands_on: [],
      active_learning_wip: [],
      not_my_lane: [],
    },
  },
  scannerDefaults: {
    maxYoe: 4,
    maxPostingAgeDays: 45,
    strictLocation: true,
    remoteUs: true,
    targetTitleKeywords: ['Built-in keyword'],
    excludedSeniority: ['Built-in level'],
    excludedDomains: ['Built-in field'],
    metroAreas: ['Built-in metro'],
  },
  defaultWeights: weights,
};

describe('Scoring and search rules', () => {
  it('saves a half-typed entry without blurring the field on mouse-down', async () => {
    let saved: RulesResponse['targeting']['rules'] | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/rules') return json(rules);
        if (url === '/api/rules/targeting' && init?.method === 'PUT') {
          saved = JSON.parse(init.body as string);
          return json({
            ...rules,
            targeting: { status: { ...status, source: 'app' }, rules: saved },
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ToastProvider>
          <RulesSection />
        </ToastProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /search filters/i }));
    const keyword = screen.getByLabelText('Target title keywords');
    fireEvent.change(keyword, { target: { value: 'First entry' } });
    fireEvent.keyDown(keyword, { key: 'Enter' });
    const fields = screen.getByLabelText('Excluded fields');
    fields.focus();
    fireEvent.change(fields, { target: { value: 'Half typed' } });

    const save = screen.getByRole('button', { name: 'Save targeting' });
    // A blur here would move the button before the click: mouse-down is cancelled.
    expect(fireEvent.mouseDown(save)).toBe(false);
    expect(document.activeElement).toBe(fields);

    fireEvent.click(save);
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved!.scanner_filters.excluded_domains).toEqual(['Half typed']);
    expect(saved!.scanner_filters.target_title_keywords).toEqual(['First entry']);
  });

  it('shows defaults, holds Save until weights total 100, and keeps unedited settings', async () => {
    let saved: RulesResponse['targeting']['rules'] | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/rules') return json(rules);
        if (url === '/api/rules/targeting' && init?.method === 'PUT') {
          saved = JSON.parse(init.body as string);
          return json({
            ...rules,
            targeting: { status: { ...status, source: 'app' }, rules: saved },
          });
        }
        return json({ error: 'not found' }, 404);
      }),
    );
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ToastProvider>
          <RulesSection />
        </ToastProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /search filters/i }));
    expect(screen.getByText('Built-in keyword')).toBeTruthy();
    expect(screen.getByText('From targeting.yml')).toBeTruthy();
    expect(screen.queryByTestId('rules-save-bar')).toBeNull();

    // A typed entry counts as soon as the field loses focus.
    const keyword = screen.getByLabelText('Target title keywords');
    fireEvent.change(keyword, { target: { value: '  Product   Designer ' } });
    fireEvent.blur(keyword);
    expect(
      screen.getByRole('button', { name: 'Remove Product Designer from Target title keywords' }),
    ).toBeTruthy();
    expect(screen.queryByText('Built-in keyword')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /score weights/i }));
    const slider = screen.getByLabelText('Role and stack weight');
    fireEvent.change(slider, { target: { value: '60' } });
    const save = screen.getByRole('button', { name: 'Save targeting' });
    expect(save).toHaveProperty('disabled', true);
    expect(screen.getByText('Score weights total 125; they must total 100')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Balance to 100' }));
    expect(save).toHaveProperty('disabled', false);
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByTestId('rules-save-bar')).toBeNull());

    const body = saved!;
    expect(body.scanner_filters.target_title_keywords).toEqual(['Product Designer']);
    expect(weightTotal(body.scoring_weights)).toBe(100);
    expect(body.candidate.timezone).toBe('Etc/UTC');
    expect(body.location_policy.remote_us).toBeNull();
    expect(screen.getByText('Saved in the app')).toBeTruthy();
  });

  it('balances any weights to exactly 100', () => {
    for (const values of [
      [0, 0, 0, 0],
      [1, 1, 1, 0],
      [100, 100, 100, 100],
      [33, 33, 33, 33],
    ]) {
      const [role_stack, level_reachability, vibe_culture, logistics_comp] = values;
      const out = balanceWeights({ role_stack, level_reachability, vibe_culture, logistics_comp });
      expect(weightTotal(out)).toBe(100);
      expect(Object.values(out).every((v) => Number.isInteger(v) && v >= 0)).toBe(true);
    }
  });
});
