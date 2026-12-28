import type { QueryClient } from '@tanstack/react-query';
import type { CatchBox, JobList, Tracker } from '@/api/api';

/** One active authority snapshot, never another store. TanStack replaces query state on every
 * accepted data refresh (including identical data), fetch start and error. A historical mutation
 * reply must not replace a newer accepted or in-flight read. An absent query is distinguishable
 * from a discarded capture, and an already active read is conservatively incompatible. */
export const catchAuthority = (client: QueryClient) => ({
  state: client.getQueryState<CatchBox>(['catch-box']),
});
export function ownsCatchAuthority(
  client: QueryClient,
  captured: ReturnType<typeof catchAuthority> | undefined,
) {
  const current = client.getQueryState<CatchBox>(['catch-box']);
  return !!captured && current === captured.state && (!current || current.fetchStatus === 'idle');
}

/** A Logbook receipt is followed by a real refresh. A failed/disabled/ambiguous refresh may
 * retain old cached data; only a newly accepted successful read can confirm the visible result. */
export const catchRefreshCount = (client: QueryClient) => ({
  box: client.getQueryState<CatchBox>(['catch-box'])?.dataUpdateCount ?? 0,
  tracker: client.getQueryState<Tracker>(['tracker'])?.dataUpdateCount ?? 0,
  jobs: client.getQueryState<JobList>(['jobs'])?.dataUpdateCount ?? 0,
});
export function confirmedCatch(
  client: QueryClient,
  before: ReturnType<typeof catchRefreshCount>,
  jobId: string,
  action: 'shortlist' | 'skip',
) {
  const box = client.getQueryState<CatchBox>(['catch-box']);
  const tracker = client.getQueryState<Tracker>(['tracker']);
  if (
    box?.status !== 'success' ||
    box.fetchStatus !== 'idle' ||
    box.dataUpdateCount <= before.box ||
    !box.data ||
    box.data.catches.some((row) => row.jobId === jobId) ||
    tracker?.status !== 'success' ||
    tracker.fetchStatus !== 'idle' ||
    tracker.dataUpdateCount <= before.tracker ||
    !tracker.data
  )
    return false;
  const kept = tracker.data.entries.some((entry) => entry.jobId === jobId);
  if (action === 'skip') return !kept;
  // A rival can reject a previously kept job without removing its tracked application.
  // Jobs are already refreshed by WRITE_KEYS; use that newly accepted status, not another request.
  const jobs = client.getQueryState<JobList>(['jobs']);
  if (
    !kept ||
    jobs?.status !== 'success' ||
    jobs.fetchStatus !== 'idle' ||
    jobs.dataUpdateCount <= before.jobs ||
    !jobs.data
  )
    return false;
  const target = jobs.data.jobs.find((job) => job.id === jobId);
  // The bounded Jobs list may omit an otherwise valid ID. The caller can request one exact
  // detail instead of treating an absent list row as a rejection.
  return target ? target.triageStatus === 'shortlisted' : 'detail';
}
