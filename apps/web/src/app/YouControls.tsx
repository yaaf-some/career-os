import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, useEffect, useState } from 'react';
import {
  api,
  type ProviderPolicy,
  type Source,
  type Usage,
  usePolicy,
  useSources,
  useUsage,
} from '@/api/api';
import {
  capShare,
  countedRows,
  countWords,
  extractionCostWords,
  extractionWords,
  policyWords,
  providerName,
  scanAllowed,
  scanContext,
  scanWords,
} from './controls';
import { clearStepUp, type StepUpResult, startStepUpCheck, stepUpLanded } from './stepUp';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

/** "Scan now": queues the board scans. Off, with a plain line, while no provider is switched on. */
export function ScanNow() {
  const client = useQueryClient();
  const sources = useSources();
  const policy = usePolicy();
  const scan = useMutation({
    mutationFn: () => api.scanNow(),
    onSettled: () => void client.invalidateQueries({ queryKey: ['usage'] }),
  });

  const policies: ProviderPolicy[] | null = policy.data ? policy.data.policies : null;
  const anyAllowed = policies ? policies.some(scanAllowed) : null;
  const off = anyAllowed === false;

  let result: string | null = null;
  if (scan.data) {
    result =
      sources.data && policies
        ? scanWords(scan.data, scanContext(sources.data.sources, policies))
        : `Queued ${scan.data.queued} board ${scan.data.queued === 1 ? 'scan' : 'scans'}.`;
  }

  return (
    <section className="sec yc" aria-labelledby="yc-scan-title">
      <h3 id="yc-scan-title">Find jobs</h3>
      <p className="yc-note">
        Scans read the job boards you have switched on, and only where that board’s terms allow it.
      </p>
      {policy.isPending && (
        <p className="yc-note" role="status">
          Checking which job boards are on.
        </p>
      )}
      {policy.isError && (
        <p className="err" role="alert">
          Could not check which job boards are on: {messageOf(policy.error, 'try again later')}.
        </p>
      )}
      {off && <p className="yc-off">Board scans are off until you turn a provider on.</p>}
      <button
        type="button"
        className="btn go wide"
        disabled={scan.isPending || policy.isPending || off}
        onClick={() => scan.mutate()}
      >
        {scan.isPending ? 'Queuing…' : 'Scan now'}
      </button>
      {scan.isError && (
        <p className="err" role="alert">
          Could not queue the scan: {messageOf(scan.error, 'try again later')}.
        </p>
      )}
      {result && (
        <p className="yc-note" role="status">
          {result}
        </p>
      )}
    </section>
  );
}

/** "Run extraction": one batch of postings, with the summary in plain words. */
export function Extraction() {
  const client = useQueryClient();
  const run = useMutation({
    mutationFn: () => api.runExtraction(),
    onSettled: () => void client.invalidateQueries({ queryKey: ['usage'] }),
  });

  return (
    <section className="sec yc" aria-labelledby="yc-extract-title">
      <h3 id="yc-extract-title">Read postings</h3>
      <p className="yc-note">
        Reads up to 20 postings you have saved. A requirement is kept only when its quote is in the posting
        text.
      </p>
      <button type="button" className="btn wide" disabled={run.isPending} onClick={() => run.mutate()}>
        {run.isPending ? 'Reading…' : 'Run extraction'}
      </button>
      {run.isError && (
        <p className="err" role="alert">
          Could not read the postings: {messageOf(run.error, 'try again later')}.
        </p>
      )}
      {run.data && (
        <ul className="yc-lines" role="status">
          {extractionWords(run.data).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The job boards: one switch each. The provider's line says whether its scans may run. */
export function Boards() {
  const client = useQueryClient();
  const sources = useSources();
  const policy = usePolicy();
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.setSourceEnabled(id, enabled),
    onSettled: () => void client.invalidateQueries({ queryKey: ['sources'] }),
  });

  const policyFor = (provider: string): ProviderPolicy | undefined =>
    policy.data?.policies.find((p) => p.provider === provider);

  const line = (s: Source): string => {
    if (policy.isPending) return 'Checking its terms.';
    if (policy.isError) return 'Could not check its terms.';
    return policyWords(policyFor(s.provider));
  };

  return (
    <section className="sec yc" aria-labelledby="yc-boards-title">
      <h3 id="yc-boards-title">Job boards</h3>
      {sources.isPending && (
        <p className="yc-note" role="status">
          Loading job boards.
        </p>
      )}
      {sources.isError && (
        <>
          <p className="err" role="alert">
            Could not load job boards: {messageOf(sources.error, 'try again later')}.
          </p>
          <button type="button" className="btn sm" onClick={() => void sources.refetch()}>
            Try again
          </button>
        </>
      )}
      {sources.isSuccess && sources.data.sources.length === 0 && (
        <p className="yc-note">No job boards yet.</p>
      )}
      {sources.isSuccess && sources.data.sources.length > 0 && (
        <ul className="yc-boards">
          {sources.data.sources.map((s) => {
            const busy = toggle.isPending && toggle.variables?.id === s.id;
            const failed = toggle.isError && toggle.variables?.id === s.id;
            return (
              <li key={s.id} className="yc-board">
                <div className="yc-main">
                  <span className="yc-t">{s.company}</span>
                  <span className="yc-s">
                    {providerName(s.provider)}. {line(s)}
                  </span>
                  {s.last_error && <span className="yc-s">Last scan: {s.last_error}.</span>}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={s.enabled}
                  aria-label={`Scan ${s.company}`}
                  className="yc-switch"
                  data-on={s.enabled ? 'true' : 'false'}
                  disabled={busy}
                  onClick={() => toggle.mutate({ id: s.id, enabled: !s.enabled })}
                >
                  {busy ? 'Saving…' : s.enabled ? 'On' : 'Off'}
                </button>
                {failed && (
                  <p className="err yc-wide" role="alert">
                    Could not change {s.company}: {messageOf(toggle.error, 'try again later')}.
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Today's counts. Free-plan limits the Worker does not count are labelled, with no bar. */
export function UsageToday() {
  const usage = useUsage();

  return (
    <section className="sec yc" aria-labelledby="yc-usage-title">
      <h3 id="yc-usage-title">Usage today</h3>
      <p className="yc-note">Today, in UTC. Only what the app counts has a number.</p>
      {usage.isPending && (
        <p className="yc-note" role="status">
          Loading usage.
        </p>
      )}
      {usage.isError && (
        <>
          <p className="err" role="alert">
            Could not load usage: {messageOf(usage.error, 'try again later')}.
          </p>
          <button type="button" className="btn sm" onClick={() => void usage.refetch()}>
            Try again
          </button>
        </>
      )}
      {usage.isSuccess && <KeyLines check={usage.data.credentials} />}
      <PasskeyCheck />
      {usage.isSuccess && <UsageRows usage={usage.data} />}
    </section>
  );
}

const STEP_UP_WORDS: Record<StepUpResult, string> = {
  passed: 'Passkey check passed: the app asked for your passkey and let you through.',
  'not-asked': 'The app did not ask for your passkey this time, so the check is not working yet.',
};

/**
 * The passkey re-check's test (#459): leaves for `/api/step-up/check` and shows what it came back
 * with. Owner changes will ask the same way once this passes on the phone.
 */
function PasskeyCheck() {
  const [landed] = useState(stepUpLanded);
  useEffect(() => {
    if (landed !== null) clearStepUp();
  }, [landed]);
  return (
    <>
      <h4 className="yc-sub">Passkey</h4>
      {landed !== null && (
        <p className="yc-s" role="status">
          {STEP_UP_WORDS[landed]}
        </p>
      )}
      <button type="button" className="btn sm" onClick={startStepUpCheck}>
        Test the passkey check
      </button>
    </>
  );
}

/** The daily key check's lines (the Worker's `credentials`), first because a lapsed key locks you out. */
function KeyLines({ check }: { check: Usage['credentials'] }) {
  if (check.checkedAt === null) return null;
  return (
    <>
      <h4 className="yc-sub">Keys</h4>
      {check.lines.length === 0 ? (
        <p className="yc-note">Every key is fine (checked {check.checkedAt.slice(0, 10)}).</p>
      ) : (
        <ul className="yc-rows">
          {check.lines.map((l) => (
            <li key={l} className="yc-row">
              <span className="yc-s" role="status">
                {l}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function UsageRows({ usage }: { usage: Usage }) {
  const counted = countedRows(usage);
  const paused = usage.freePlan
    .filter((m) => usage.pausedFor?.includes(m.key))
    .map((m) => m.label.toLowerCase());
  return (
    <>
      <h4 className="yc-sub">Free plan</h4>
      {paused.length > 0 && (
        <p className="yc-s" role="status">
          New scans are paused until midnight UTC: {paused.join(' and ')} passed 80% of the free plan.
        </p>
      )}
      <ul className="yc-rows">
        {usage.freePlan.map((m) => (
          <li key={m.key} className="yc-row">
            <span className="yc-t">{m.label}</span>
            <span className="yc-s">
              {m.value === null ? 'Not counted yet' : `${countWords(m.value)} today`}. Free plan:{' '}
              {countWords(m.limit)} a day.
            </span>
            {m.value !== null && (
              <span className="yc-bar" aria-hidden="true">
                <i style={{ '--share': (capShare(m.value, m.limit) ?? 0) / 100 } as CSSProperties} />
              </span>
            )}
          </li>
        ))}
      </ul>

      <h4 className="yc-sub">Counted here</h4>
      <ul className="yc-rows">
        {counted.boards.map((b) => (
          <li key={b.provider} className="yc-row">
            <span className="yc-t">{b.name} requests</span>
            <span className="yc-s">
              {countWords(b.requests)}
              {b.cap !== null ? ` of your cap of ${countWords(b.cap)} a day` : ''}
            </span>
            {b.share !== null && (
              <span className="yc-bar" aria-hidden="true">
                <i style={{ '--share': b.share / 100 } as CSSProperties} />
              </span>
            )}
          </li>
        ))}
        <li className="yc-row">
          <span className="yc-t">Rows written by board scans</span>
          <span className="yc-s">{countWords(counted.rowsWritten)}</span>
        </li>
        <li className="yc-row">
          <span className="yc-t">Model calls</span>
          <span className="yc-s">{countWords(counted.aiCalls)}</span>
        </li>
        <li className="yc-row">
          <span className="yc-t">Model tokens</span>
          <span className="yc-s">
            {countWords(counted.aiTokens)}. Tokens are not the same unit as the AI neurons limit, so they are
            not measured against it.
          </span>
        </li>
        {usage.costs && (
          <li className="yc-row">
            <span className="yc-t">Model cost</span>
            <span className="yc-s">{extractionCostWords(usage.costs.extraction)}</span>
          </li>
        )}
      </ul>
    </>
  );
}
