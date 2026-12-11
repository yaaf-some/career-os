import { beforeEach, describe, expect, it, vi } from 'vitest';

// The two ticks are replaced by fakes, so this test checks only how the scheduled export calls them.
const mocks = vi.hoisted(() => ({
  runDiscoveryTick: vi.fn(),
  runExtraction: vi.fn(),
  runScoring: vi.fn(),
  runMailTick: vi.fn(),
  readFreePlan: vi.fn(),
  refreshAccountUsage: vi.fn(),
  runAuditExport: vi.fn(),
}));
vi.mock('../src/audit/export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/audit/export')>()),
  runAuditExport: mocks.runAuditExport,
}));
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
vi.mock('../src/mail/inbound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/mail/inbound')>()),
  runMailTick: mocks.runMailTick,
}));

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import worker from '../src/index';
import { DAILY_CRON, FREQUENT_CRON } from '../src/discovery';
import { MAIL_CRON } from '../src/mail/inbound';
import { AUDIT_CRON } from '../src/audit/export';

type Scheduled = NonNullable<typeof worker.scheduled>;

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
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  const rowsWritten = (value: number) => [
    { key: 'd1_rows_written', label: 'Database rows written', limit: 100_000, value, source: 'account', percent: Math.floor(value / 1000) },
  ];

  it('past 80% of a free-plan allowance, the scans, extraction and scoring wait; the log names only the metric', async () => {
    mocks.readFreePlan.mockResolvedValue(rowsWritten(85_000));
    const { settled } = await fire(FREQUENT_CRON);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled']);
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
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(mocks.runDiscoveryTick).toHaveBeenCalledWith(expect.anything(), FREQUENT_CRON, expect.any(Date));
    expect(mocks.runExtraction).toHaveBeenCalledTimes(1);
    expect(mocks.runExtraction).toHaveBeenCalledWith(expect.anything(), { limit: 2 });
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
    expect(mocks.runScoring).toHaveBeenCalledWith(expect.anything(), { limit: 20 });
    expect(mocks.runScoring.mock.invocationCallOrder[0]!).toBeGreaterThan(mocks.runExtraction.mock.invocationCallOrder[0]!);
  });

  it('a failing discovery tick does not stop extraction', async () => {
    mocks.runDiscoveryTick.mockRejectedValue(new Error('boom'));
    const { settled } = await fire(FREQUENT_CRON);
    expect(mocks.runExtraction).toHaveBeenCalledTimes(1);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled']);
  });

  it('a failing extraction does not stop the discovery tick, and is logged by name only', async () => {
    mocks.runExtraction.mockRejectedValue(new Error('upstream echoed the prompt'));
    const { settled } = await fire(FREQUENT_CRON);
    expect(mocks.runDiscoveryTick).toHaveBeenCalledTimes(1);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled']);
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged).toEqual([JSON.stringify({ event: 'scheduled_task_failed', task: 'extraction' })]);
  });

  it('on the mail cron runs only the mail tick: no discovery, extraction or scoring in that invocation', async () => {
    mocks.runMailTick.mockReset().mockResolvedValue({ step: 'idle' });
    await fire(MAIL_CRON);
    expect(mocks.runMailTick).toHaveBeenCalledTimes(1);
    expect(mocks.runDiscoveryTick).not.toHaveBeenCalled();
    expect(mocks.runExtraction).not.toHaveBeenCalled();
    expect(mocks.runScoring).not.toHaveBeenCalled();
  });

  it('the three cron strings in wrangler.jsonc are the ones the code checks', () => {
    const config = readFileSync(join(import.meta.dirname, '../wrangler.jsonc'), 'utf8');
    const crons = /"crons":\s*\[([^\]]*)\]/.exec(config)?.[1];
    expect(JSON.parse(`[${crons}]`)).toEqual([DAILY_CRON, FREQUENT_CRON, MAIL_CRON, AUDIT_CRON]);
  });

  it('on the audit cron runs only the audit export, even past 80% of an allowance', async () => {
    mocks.runAuditExport.mockReset().mockResolvedValue({ exported: [], stoppedFor: null });
    mocks.readFreePlan.mockResolvedValue([
      { key: 'd1_rows_written', label: 'Database rows written', limit: 100_000, value: 99_000, source: 'account', percent: 99 },
    ]);
    const { settled } = await fire(AUDIT_CRON);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled']);
    expect(mocks.runAuditExport).toHaveBeenCalledWith(expect.anything(), expect.any(Date));
    expect(mocks.refreshAccountUsage).not.toHaveBeenCalled();
    expect(mocks.runDiscoveryTick).not.toHaveBeenCalled();
    expect(mocks.runExtraction).not.toHaveBeenCalled();
  });

  it('a failing audit export is logged by name only', async () => {
    mocks.runAuditExport.mockReset().mockRejectedValue(new Error('r2 said something about a row'));
    const { settled } = await fire(AUDIT_CRON);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled']);
    const logged = (console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(logged).toEqual([JSON.stringify({ event: 'scheduled_task_failed', task: 'audit_export' })]);
  });
});
