/** The plain-word rules behind You's controls: when scans are on, what a summary says, and the usage caps. */
import { describe, expect, it } from 'vitest';
import type { ExtractionSummary, ProviderPolicy, Source, Usage } from '@/api/api';
import {
  capShare,
  countedRows,
  dollars,
  extractionCostWords,
  extractionWords,
  policyWords,
  providerName,
  scanAllowed,
  scanContext,
  scanWords,
} from '@/app/controls';
import { EMPTY_USAGE } from './harness';

const policy = (over: Partial<ProviderPolicy> = {}): ProviderPolicy => ({
  provider: 'lever',
  enabled: false,
  terms_status: 'unclear',
  ...over,
});

const source = (over: Partial<Source> = {}): Source => ({
  id: 's',
  company: 'Example Cloud',
  provider: 'lever',
  careers_url: 'https://jobs.lever.co/example-co',
  enabled: true,
  last_scanned_at: null,
  last_error: null,
  matched_count: 0,
  ...over,
});

const summary = (over: Partial<ExtractionSummary> = {}): ExtractionSummary => ({
  processed: 0,
  signalRows: 0,
  aiCalls: 0,
  requirementsKept: 0,
  droppedMalformed: 0,
  droppedUnsupported: 0,
  failed: 0,
  stoppedFor: null,
  guarded: 0,
  prefiltered: 0,
  scoring: { scored: 0, dropped: 0, stoppedFor: null },
  ...over,
});

describe('scanAllowed', () => {
  it('allows a provider only when it is on and its terms are read', () => {
    expect(scanAllowed(policy({ enabled: true, terms_status: 'read' }))).toBe(true);
    expect(scanAllowed(policy({ enabled: true, terms_status: 'unclear' }))).toBe(false);
    expect(scanAllowed(policy({ enabled: false, terms_status: 'read' }))).toBe(false);
    expect(scanAllowed(policy({ enabled: false, terms_status: 'forbidden' }))).toBe(false);
    expect(scanAllowed(undefined)).toBe(false);
  });
});

describe('policyWords', () => {
  it('says what is on and why a provider is not', () => {
    expect(policyWords(policy({ enabled: true, terms_status: 'read' }))).toBe('Scanning on.');
    expect(policyWords(policy())).toBe('Off until you read its terms.');
    expect(policyWords(policy({ enabled: false, terms_status: 'read' }))).toBe('Off.');
    expect(policyWords(policy({ enabled: true, terms_status: 'forbidden' }))).toBe(
      'Off. Its terms do not allow scans.',
    );
    expect(policyWords(undefined)).toBe('No scans for this provider.');
  });
});

describe('scanContext and scanWords', () => {
  const on = [policy({ enabled: true, terms_status: 'read' })];

  it('reports the scans as off while no provider is on', () => {
    const ctx = scanContext([source()], [policy()]);
    expect(ctx).toEqual({ anyAllowed: false, anyBoardOn: false });
    expect(scanWords({ queued: 0, status: 'queued' }, ctx)).toBe(
      'Board scans are off until you turn a provider on.',
    );
  });

  it('needs a switched-on board on an allowed provider to say a board is on', () => {
    expect(scanContext([source()], on)).toEqual({ anyAllowed: true, anyBoardOn: true });
    expect(scanContext([source({ enabled: false })], on)).toEqual({ anyAllowed: true, anyBoardOn: false });
    expect(scanContext([source({ provider: 'ashby' })], on)).toEqual({ anyAllowed: true, anyBoardOn: false });
  });

  it('words the queued count, singular and plural', () => {
    const ctx = { anyAllowed: true, anyBoardOn: true };
    expect(scanWords({ queued: 1, status: 'queued' }, ctx)).toBe(
      'Queued 1 board scan. Scans run one at a time, every 15 minutes.',
    );
    expect(scanWords({ queued: 3, status: 'queued' }, ctx)).toBe(
      'Queued 3 board scans. Scans run one at a time, every 15 minutes.',
    );
  });
});

describe('extractionWords', () => {
  it('reads a full batch in plain sentences', () => {
    expect(
      extractionWords(
        summary({ processed: 2, requirementsKept: 7, droppedMalformed: 1, droppedUnsupported: 1, failed: 1 }),
      ),
    ).toEqual([
      'Read 2 postings.',
      'Kept 7 requirements.',
      'Dropped 2: the quote was not in the posting, or the answer was malformed.',
      '1 could not be finished.',
    ]);
  });

  it('uses the singular for one of each', () => {
    expect(extractionWords(summary({ processed: 1, requirementsKept: 1 }))).toEqual([
      'Read 1 posting.',
      'Kept 1 requirement.',
    ]);
  });

  it('says how many postings the filters skipped before the model', () => {
    expect(extractionWords(summary({ processed: 3, prefiltered: 2 }))).toContain(
      'Skipped 2 postings your filters already rule out, without asking the model.',
    );
    expect(extractionWords(summary({ processed: 1, prefiltered: 0 })).join(' ')).not.toContain('Skipped');
  });

  it('names guarded postings and the scoring that followed', () => {
    expect(
      extractionWords(
        summary({
          processed: 3,
          requirementsKept: 4,
          guarded: 1,
          scoring: { scored: 3, dropped: 1, stoppedFor: null },
        }),
      ),
    ).toEqual([
      'Read 3 postings.',
      'Kept 4 requirements.',
      'Kept 1 posting from the model: it looked like an attempt to steer it.',
      'Scored 3 postings; 1 filtered out, 2 left to rank.',
    ]);
    expect(
      extractionWords(
        summary({ processed: 1, scoring: { scored: 0, dropped: 0, stoppedFor: 'no_facts' } }),
      ).at(-1),
    ).toBe('Not scored: your profile is not loaded yet.');
  });

  it('says why it stopped, in each case', () => {
    expect(extractionWords(summary({ processed: 1, stoppedFor: 'budget' })).at(-1)).toBe(
      'Stopped early: today’s model budget is used up. The rest waits for tomorrow.',
    );
    expect(extractionWords(summary({ processed: 1, stoppedFor: 'kill_switch' })).at(-1)).toBe(
      'Stopped: model calls are switched off.',
    );
    expect(extractionWords(summary({ processed: 1, stoppedFor: 'no_ai_binding' })).at(-1)).toBe(
      'Stopped: the model is not connected, so only the plain signals were saved.',
    );
  });

  it('says nothing was waiting when nothing was read', () => {
    expect(extractionWords(summary())).toEqual(['Nothing is waiting for extraction.']);
  });
});

describe('usage', () => {
  it('shares a cap as a percentage, capped at 100, and leaves an unset cap without one', () => {
    expect(capShare(50, 200)).toBe(25);
    expect(capShare(300, 200)).toBe(100);
    expect(capShare(5, null)).toBeNull();
    expect(capShare(5, 0)).toBeNull();
  });

  it('keeps only the counted rows, and gives a bar only to a board with a cap', () => {
    const usage: Usage = {
      ...EMPTY_USAGE,
      freePlan: [],
      boards: [
        { provider: 'lever', requests: 4, dailyCap: 200 },
        { provider: 'reddit', requests: 0, dailyCap: null },
      ],
      scans: { rowsWritten: 9 },
      ai: { calls: 1, tokens: 42, refused: 0 },
    };
    const rows = countedRows(usage);
    expect(rows.boards.map((b) => [b.name, b.share])).toEqual([
      ['Lever', 2],
      ['Reddit', null],
    ]);
    expect(rows).toMatchObject({ rowsWritten: 9, aiCalls: 1, aiTokens: 42 });
  });

  it('words the cost at list price, per posting, and never rounds a small cost to $0.00', () => {
    const cost = {
      from: '2026-12-05',
      to: '2026-12-11',
      calls: 5,
      refused: 2,
      unreported: 0,
      neurons: 1000,
      outcomes: 2,
      shadowMicroUsd: 11000,
      perOutcomeMicroUsd: 5500,
    };
    expect(extractionCostWords(cost)).toBe(
      '1,000 Neurons in 7 days, $0.01 at list price; 2 postings read, about $0.0055 each. Not charged on the free plan. 2 calls were refused.',
    );
    expect(
      extractionCostWords({
        ...cost,
        refused: 0,
        outcomes: 0,
        perOutcomeMicroUsd: null,
        neurons: 0,
        shadowMicroUsd: 0,
      }),
    ).toBe('0 Neurons in 7 days, $0 at list price; no postings read yet. Not charged on the free plan.');
    expect(dollars(206_305)).toBe('$0.21');
  });

  it('names known providers and passes unknown ones through', () => {
    expect(providerName('greenhouse')).toBe('Greenhouse');
    expect(providerName('workday')).toBe('workday');
  });
});
