import type { ExtractionCost, ExtractionSummary, ProviderPolicy, ScanResult, Source, Usage } from '@/api/api';

/** Provider names as the owner reads them. Unknown ones show as they are. */
const PROVIDER_NAMES: Record<string, string> = {
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  smartrecruiters: 'SmartRecruiters',
  workable: 'Workable',
  recruitee: 'Recruitee',
  remoteok: 'Remote OK',
  remotive: 'Remotive',
  weworkremotely: 'We Work Remotely',
  hn_hiring: 'Hacker News hiring',
  adzuna: 'Adzuna',
  usajobs: 'USAJOBS',
  reddit: 'Reddit',
  auto: 'Automatic',
};

export const providerName = (provider: string): string => PROVIDER_NAMES[provider] ?? provider;

/**
 * A provider scans only when the owner has switched it on and its terms are read. This is the same
 * test the Worker makes before it queues or fetches anything (`GATE_WHERE` in `worker/src/discovery`).
 */
export function scanAllowed(policy: ProviderPolicy | undefined): boolean {
  return policy !== undefined && policy.enabled && policy.terms_status === 'read';
}

/** The plain line under a provider: what is on, and why it is not. */
export function policyWords(policy: ProviderPolicy | undefined): string {
  if (!policy) return 'No scans for this provider.';
  if (policy.terms_status === 'forbidden') return 'Off. Its terms do not allow scans.';
  if (policy.terms_status === 'unclear') return 'Off until you read its terms.';
  if (!policy.enabled) return 'Off.';
  return 'Scanning on.';
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Whether any provider allows scans, and whether any switched-on board uses one. */
export interface ScanContext {
  anyAllowed: boolean;
  anyBoardOn: boolean;
}

export function scanContext(sources: Source[], policies: ProviderPolicy[]): ScanContext {
  const byProvider = new Map(policies.map((p) => [p.provider, p]));
  const anyAllowed = policies.some(scanAllowed);
  const anyBoardOn = sources.some((s) => s.enabled && scanAllowed(byProvider.get(s.provider)));
  return { anyAllowed, anyBoardOn };
}

/** What "Scan now" says. It never claims a scan ran: the queue only holds the work until the next tick. */
export function scanWords(result: ScanResult, ctx: ScanContext): string {
  if (!ctx.anyAllowed) return 'Board scans are off until you turn a provider on.';
  if (result.queued > 0) {
    const n = result.queued;
    return `Queued ${n} board ${plural(n, 'scan', 'scans')}. Scans run one at a time, every 15 minutes.`;
  }
  if (!ctx.anyBoardOn) return 'No job board is switched on to scan. Switch one on below.';
  return 'Nothing new to queue. Every switched-on board is already waiting for its scan.';
}

const STOP_WORDS: Record<NonNullable<ExtractionSummary['stoppedFor']>, string> = {
  budget: 'Stopped early: today’s model budget is used up. The rest waits for tomorrow.',
  kill_switch: 'Stopped: model calls are switched off.',
  no_ai_binding: 'Stopped: the model is not connected, so only the plain signals were saved.',
  model_unavailable: 'Stopped: the model did not answer. Those postings wait for a later run.',
  allowance_used_up:
    'Stopped: the account’s free AI allowance for today is used up. The next try is in an hour.',
  backoff: 'Waiting: the last model calls got no answer, so the next try is in half an hour.',
};

/** The result of one extraction batch, one plain sentence each. */
export function extractionWords(s: ExtractionSummary): string[] {
  const lines: string[] = [];
  if (s.processed === 0) {
    lines.push('Nothing is waiting for extraction.');
  } else {
    lines.push(`Read ${s.processed} ${plural(s.processed, 'posting', 'postings')}.`);
    lines.push(`Kept ${s.requirementsKept} ${plural(s.requirementsKept, 'requirement', 'requirements')}.`);
  }
  const dropped = s.droppedMalformed + s.droppedUnsupported;
  if (dropped > 0) {
    lines.push(`Dropped ${dropped}: the quote was not in the posting, or the answer was malformed.`);
  }
  if (s.failed > 0) lines.push(`${s.failed} could not be finished.`);
  if (s.guarded) {
    lines.push(
      `Kept ${s.guarded} ${plural(s.guarded, 'posting', 'postings')} from the model: ${s.guarded === 1 ? 'it looked' : 'they looked'} like an attempt to steer it.`,
    );
  }
  if (s.prefiltered) {
    lines.push(
      `Skipped ${s.prefiltered} ${plural(s.prefiltered, 'posting', 'postings')} your filters already rule out, without asking the model.`,
    );
  }
  if (s.stoppedFor) lines.push(STOP_WORDS[s.stoppedFor]);
  const sc = s.scoring;
  if (sc?.stoppedFor) {
    lines.push('Not scored: your profile is not loaded yet.');
  } else if (sc && sc.scored > 0) {
    const kept = sc.scored - sc.dropped;
    lines.push(
      `Scored ${sc.scored} ${plural(sc.scored, 'posting', 'postings')}${sc.dropped ? `; ${sc.dropped} filtered out, ${kept} left to rank` : ''}.`,
    );
  }
  return lines;
}

/** Share of a daily cap used, from 0 to 100. Null when the cap is unset or zero. */
export function capShare(used: number, cap: number | null): number | null {
  if (cap === null || cap <= 0) return null;
  return Math.min(100, Math.round((used / cap) * 100));
}

export const countWords = (n: number): string => n.toLocaleString('en-GB');

/** Micro-dollars as dollars: cents when it is a cent or more, else four decimals so a small cost never reads as $0.00. */
export function dollars(microUsd: number): string {
  if (microUsd === 0) return '$0';
  const usd = microUsd / 1_000_000;
  return `$${usd.toFixed(usd >= 0.01 ? 2 : 4)}`;
}

/** The cost row's words: what the last 7 days of extraction would cost at list price, and per posting. */
export function extractionCostWords(cost: ExtractionCost): string {
  const total = `${countWords(cost.neurons)} Neurons in 7 days, ${dollars(cost.shadowMicroUsd)} at list price`;
  const each =
    cost.perOutcomeMicroUsd === null
      ? 'no postings read yet'
      : `${countWords(cost.outcomes)} ${plural(cost.outcomes, 'posting', 'postings')} read, about ${dollars(cost.perOutcomeMicroUsd)} each`;
  const refused =
    cost.refused > 0
      ? ` ${countWords(cost.refused)} ${plural(cost.refused, 'call was', 'calls were')} refused.`
      : '';
  return `${total}; ${each}. Not charged on the free plan.${refused}`;
}

/** The usage panel's counted rows: only what the Worker counts today. */
export function countedRows(usage: Usage) {
  return {
    boards: usage.boards.map((b) => ({
      provider: b.provider,
      name: providerName(b.provider),
      requests: b.requests,
      cap: b.dailyCap,
      share: capShare(b.requests, b.dailyCap),
    })),
    rowsWritten: usage.scans.rowsWritten,
    aiCalls: usage.ai.calls,
    aiTokens: usage.ai.tokens,
  };
}
