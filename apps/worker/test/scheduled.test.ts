import { beforeEach, describe, expect, it, vi } from 'vitest';

// The two ticks are replaced by fakes, so this test checks only how the scheduled export calls them.
const mocks = vi.hoisted(() => ({
  runDiscoveryTick: vi.fn(),
  runExtraction: vi.fn(),
  runScoring: vi.fn(),
  readFreePlan: vi.fn(),
  refreshAccountUsage: vi.fn(),
  runCredentialsCheckIfDue: vi.fn(),
}));
vi.mock('../src/credentials/run', () => ({ runCredentialsCheckIfDue: mocks.runCredentialsCheckIfDue }));
vi.mock('../src/usage/freePlan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/usage/freePlan')>()),
  readFreePlan: mocks.readFreePlan,
  refreshAccountUsage: mocks.refreshAccountUsage,
}));
vi.mock('../src/scoring/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/scoring/run')>()),
  runScoring: mocks.runScoring,
}));

vi.mock('../src/discovery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/discovery')>()),
  runDiscoveryTick: mocks.runDiscoveryTick,
}));
vi.mock('../src/extract/run', () => ({ runExtraction: mocks.runExtraction }));

import { DAILY_CRON, FREQUENT_CRON } from '../src/discovery';
import worker from '../src/index';

type Scheduled = NonNullable<typeof worker.scheduled>;

/** The Worker's one Cloudflare config, which lives with the web app (ADR-042). */
async function loadCloudflareConfig() {
  const mod = await import('../../web/cloudflare.config');
  return mod.default as unknown as {
    worker: {
      triggers?: { type: string; schedule?: string }[];
      assets?: { runWorkerFirst?: boolean; notFoundHandling?: string };
      workersDev?: boolean;
      previewUrls?: boolean;
      env?: Record<string, unknown>;
    };
  };
}

/** Runs the scheduled export with a context that collects its waitUntil promises. */
async function fire(cron: string) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {} };
  const event = { cron, scheduledTime: Date.parse('2026-12-10T06:00:00.000Z'), noRetry: () => {} };
  const env = { DB: {} };
  (worker.scheduled as Scheduled)(event as never, env as never, ctx as never);
  const settled = await Promise.allSettled(pending);
  return { settled };
}

describe('the scheduled export', () => {
  beforeEach(() => {
    mocks.runDiscoveryTick.mockReset().mockResolvedValue(null);
    mocks.runExtraction.mockReset().mockResolvedValue({ processed: 0 });
    mocks.runScoring.mockReset().mockResolvedValue({ scored: 0 });
    mocks.readFreePlan.mockReset().mockResolvedValue([]);
    mocks.refreshAccountUsage.mockReset().mockResolvedValue(false);
    mocks.runCredentialsCheckIfDue.mockReset().mockResolvedValue(null);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('offers every tick to the key check, even while the meter pauses the background work', async () => {
    mocks.readFreePlan.mockResolvedValue(rowsWritten(95_000));
    await fire(DAILY_CRON);
    await fire(FREQUENT_CRON);
    expect(mocks.runCredentialsCheckIfDue.mock.calls.map((c) => c[1])).toEqual([DAILY_CRON, FREQUENT_CRON]);
  });

  it('a failing key check is logged by name only and stops nothing else', async () => {
    mocks.runCredentialsCheckIfDue.mockRejectedValue(new Error('token value echoed'));
    const { settled } = await fire(FREQUENT_CRON);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(mocks.runExtraction).toHaveBeenCalledTimes(1);
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged).toContain(JSON.stringify({ event: 'scheduled_task_failed', task: 'credentials' }));
    expect(logged.join('\n')).not.toContain('echoed');
  });

  const rowsWritten = (value: number) => [
    {
      key: 'd1_rows_written',
      label: 'Database rows written',
      limit: 100_000,
      value,
      source: 'account',
      percent: Math.floor(value / 1000),
    },
  ];

  it('past 80% of a free-plan allowance, the scans, extraction and scoring wait; the log names only the metric', async () => {
    mocks.readFreePlan.mockResolvedValue(rowsWritten(85_000));
    const { settled } = await fire(FREQUENT_CRON);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(mocks.refreshAccountUsage).toHaveBeenCalledWith(expect.anything(), '2026-12-10');
    expect(mocks.runDiscoveryTick).not.toHaveBeenCalled();
    expect(mocks.runExtraction).not.toHaveBeenCalled();
    expect(mocks.runScoring).not.toHaveBeenCalled();
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged).toEqual([JSON.stringify({ event: 'background_paused', for: ['d1_rows_written'] })]);
  });

  it('below 80% the work runs as usual', async () => {
    mocks.readFreePlan.mockResolvedValue(rowsWritten(79_999));
    await fire(FREQUENT_CRON);
    expect(mocks.runDiscoveryTick).toHaveBeenCalledTimes(1);
    expect(mocks.runExtraction).toHaveBeenCalledTimes(1);
  });

  it('a meter that cannot be read lets the work run', async () => {
    mocks.readFreePlan.mockRejectedValue(new Error('d1 down'));
    await fire(FREQUENT_CRON);
    expect(mocks.runDiscoveryTick).toHaveBeenCalledTimes(1);
    expect(mocks.runExtraction).toHaveBeenCalledTimes(1);
  });

  it('on the frequent cron runs the discovery tick and extraction, with a small limit', async () => {
    const { settled } = await fire(FREQUENT_CRON);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(mocks.runDiscoveryTick).toHaveBeenCalledWith(expect.anything(), FREQUENT_CRON, expect.any(Date));
    expect(mocks.runExtraction).toHaveBeenCalledTimes(1);
    expect(mocks.runExtraction).toHaveBeenCalledWith(expect.anything(), {
      limit: 2,
      profile: expect.any(Function),
    });
  });

  it('on the daily cron runs only the discovery tick', async () => {
    await fire(DAILY_CRON);
    expect(mocks.runDiscoveryTick).toHaveBeenCalledWith(expect.anything(), DAILY_CRON, expect.any(Date));
    expect(mocks.runExtraction).not.toHaveBeenCalled();
    expect(mocks.runScoring).not.toHaveBeenCalled();
  });

  it('scores after extraction on the frequent cron, even when extraction failed', async () => {
    mocks.runExtraction.mockRejectedValue(new Error('boom'));
    await fire(FREQUENT_CRON);
    expect(mocks.runScoring).toHaveBeenCalledWith(expect.anything(), {
      limit: 20,
      profile: expect.any(Function),
    });
    // Both steps share one profile read.
    expect(mocks.runScoring.mock.calls[0]![1].profile).toBe(mocks.runExtraction.mock.calls[0]![1].profile);
    expect(mocks.runScoring.mock.invocationCallOrder[0]!).toBeGreaterThan(
      mocks.runExtraction.mock.invocationCallOrder[0]!,
    );
  });

  it('a failing discovery tick does not stop extraction', async () => {
    mocks.runDiscoveryTick.mockRejectedValue(new Error('boom'));
    const { settled } = await fire(FREQUENT_CRON);
    expect(mocks.runExtraction).toHaveBeenCalledTimes(1);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
  });

  it('a failing extraction does not stop the discovery tick, and is logged by name only', async () => {
    mocks.runExtraction.mockRejectedValue(new Error('upstream echoed the prompt'));
    const { settled } = await fire(FREQUENT_CRON);
    expect(mocks.runDiscoveryTick).toHaveBeenCalledTimes(1);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged[0]).toBe(JSON.stringify({ event: 'scheduled_task_failed', task: 'extraction' }));
    expect(logged.join('\n')).not.toContain('echoed');
    expect(JSON.parse(logged[1] ?? 'null')).toMatchObject({ event: 'extraction_tick', extraction: null });
  });

  it('logs one summary line per frequent tick, with counts and stop reasons only', async () => {
    mocks.runExtraction.mockResolvedValue({
      processed: 2,
      signalRows: 9,
      aiCalls: 0,
      requirementsKept: 0,
      droppedMalformed: 0,
      droppedUnsupported: 0,
      failed: 0,
      guarded: 0,
      prefiltered: 1,
      stoppedFor: 'allowance_used_up',
      // Anything else a summary might carry stays out of the log.
      title: 'Platform Engineer at Example',
    });
    mocks.runScoring.mockResolvedValue({ scored: 3, dropped: 1, stoppedFor: null });
    await fire(FREQUENT_CRON);
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged).toEqual([
      JSON.stringify({
        event: 'extraction_tick',
        extraction: {
          processed: 2,
          aiCalls: 0,
          requirementsKept: 0,
          failed: 0,
          guarded: 0,
          prefiltered: 1,
          stoppedFor: 'allowance_used_up',
        },
        scoring: { scored: 3, dropped: 1, stoppedFor: null },
      }),
    ]);
  });

  it('a failing scoring step is logged by name and the summary still goes out', async () => {
    mocks.runScoring.mockRejectedValue(new Error('d1 echoed a title'));
    const { settled } = await fire(FREQUENT_CRON);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged[0]).toBe(JSON.stringify({ event: 'scheduled_task_failed', task: 'scoring' }));
    expect(JSON.parse(logged[1] ?? 'null')).toMatchObject({ event: 'extraction_tick', scoring: null });
  });

  it('the two cron strings in cloudflare.config.ts are the ones the code checks', async () => {
    const { worker: config } = await loadCloudflareConfig();
    const crons = config.triggers?.flatMap((t) => (t.type === 'scheduled' ? [t.schedule] : []));
    expect(crons).toEqual([DAILY_CRON, FREQUENT_CRON]);
  });

  // The release rests on these (ADR-035, ADR-042): every request, assets included, passes the
  // Worker's Access check; workers.dev stays off; Version URLs stay on for the release check.
  it('cloudflare.config.ts keeps the Worker first, workers.dev off and Version URLs on', async () => {
    const { worker: config } = await loadCloudflareConfig();
    expect(config.assets?.runWorkerFirst).toBe(true);
    expect(config.assets?.notFoundHandling).toBe('single-page-application');
    expect(config.workersDev).toBe(false);
    expect(config.previewUrls).toBe(true);
    expect(Object.keys(config.env ?? {})).toEqual(
      expect.arrayContaining([
        'ASSETS',
        'DB',
        'ENVIRONMENT',
        'ACCESS_TEAM_DOMAIN',
        'ACCESS_AUD',
        'ALLOWED_EMAIL',
      ]),
    );
  });
});
