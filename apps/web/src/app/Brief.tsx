import type { JobFit } from '@/api/api';

type Brief = NonNullable<JobFit['brief']>;
type Findings = NonNullable<Brief['findings']>;

/** A stale score is not an assertion about a surviving evidence pair. */
export function findingsStatus(report: Findings): string | null {
  if (report.evidenceState === 'stale')
    return 'The posting changed. The earlier analysis has not been checked against this version.';
  if (report.evidenceState === 'partial')
    return 'Some posting evidence changed. Only the remaining verified lines are shown.';
  if (report.evidenceState === 'empty') return 'No posting requirements have been verified yet.';
  if (report.evidenceState === 'unchecked')
    return 'The posting is read, but its requirements have not been matched to your evidence.';
  if (report.scoreState === 'stale')
    return 'The earlier fit result needs another look. The evidence below is checked against the current inputs.';
  if (report.scoreState === 'unscored') return 'A current fit score is not available yet.';
  return null;
}

/** Keep the wet note small; the opened report carries each full, verbatim line. */
function snippet(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const end = text.lastIndexOf(' ', limit);
  return `${text.slice(0, end > limit / 2 ? end : limit)}…`;
}

export function WetFindings({ report, jobId }: { report: Findings | undefined; jobId: string }) {
  if (!report || report.jobId !== jobId) return null;
  const { strength, gap } = report;
  if (!strength && !gap) return null;
  return (
    <ul className="w-note-facts" aria-label="Posting evidence">
      {strength && (
        <li>
          Your evidence: “{snippet(strength.fact.statement, 110)}”<br />
          They ask: “{snippet(strength.posting.quote, 90)}”
          {strength.yearsUnchecked && (
            <>
              <br />
              Years not checked.
            </>
          )}
        </li>
      )}
      {gap && (
        <li>
          Gap: {snippet(gap.posting.skill, 40)}. {GAP_WORDS[gap.reason]}
        </li>
      )}
    </ul>
  );
}

// Compact literal evidence for the physical receiving folio. The full report
// remains accessible; no new qualifications or role classification are inferred.
export function FolioFindings({ report, jobId }: { report: Findings | undefined; jobId: string }) {
  if (!report || report.jobId !== jobId || (!report.strength && !report.gap)) return null;
  const { strength, gap } = report;
  return (
    <ul className="w-note-facts" aria-label="Posting evidence">
      {strength && (
        <li>
          {snippet(strength.fact.statement, 100)}
          <br />
          They ask: {snippet(strength.posting.quote, 64)}
          {strength.yearsUnchecked && (
            <>
              <br />
              Years not checked.
            </>
          )}
        </li>
      )}
      {gap && (
        <li className="w-folio-gap">
          {snippet(gap.posting.skill, 36)}?{' '}
          {gap.reason === 'missing'
            ? 'No supporting fact.'
            : gap.reason === 'stretch'
              ? 'Only lab or unfinished work.'
              : 'Related work, not this itself.'}
        </li>
      )}
    </ul>
  );
}

export function folioAngle(brief: Brief): string {
  const report = brief.findings;
  return report?.angle && report.strength
    ? `Lead with ${report.strength.posting.skill} evidence.`
    : 'No verified opening to suggest.';
}

const NOTHING_CHECKED = 'The app could not check anything they ask against your facts.';
const NO_FIT = 'Nothing in your facts matches what they ask for yet.';
const NOT_CLEARED = 'Your matching facts are not cleared to be quoted in a letter.';

/** What to say under "Why you fit" when no fact can be shown as a fit. */
function noFitWords({ unquotable, near, gap, also }: Brief): string {
  if (unquotable) return NOT_CLEARED;
  if (near) return `Nothing matches exactly yet, but you have something close to ${near.skill}.`;
  const lab = gap?.reason === 'stretch' || also.some((a) => a.reason === 'stretch');
  return lab ? 'Nothing matches in finished work yet, only lab or unfinished work.' : NO_FIT;
}

/** What to say in the letter, from the fit and the gap only. It adds no claim of its own. */
export function angleWords({ checked, point, gap, findings }: Brief): string {
  if (findings) {
    const lead =
      findings.angle && findings.strength
        ? `Lead with your evidence for ${findings.strength.posting.skill} above.`
        : 'No verified opening to suggest from your facts.';
    return findings.gap ? `${lead} Don’t claim ${findings.gap.posting.skill} beyond the evidence.` : lead;
  }
  if (checked === 0) return 'No angle to suggest: read the posting and judge it yourself.';
  const lead = point
    ? `Your letter’s facts open with your ${point.skill} work, as your answer to “${point.quote}”.`
    : 'No opening to suggest from your facts.';
  if (!gap) return lead;
  return gap.reason === 'stretch'
    ? `${lead} If ${gap.skill} comes up, call it lab or unfinished work.`
    : `${lead} Don’t claim ${gap.skill}.`;
}

const ALSO_WORDS = {
  missing: 'Also missing',
  close: 'Also only close',
  stretch: 'Also a stretch',
} as const;

const nice = (level: 'must' | 'nice') => (level === 'nice' ? ' (nice to have)' : '');

const GAP_WORDS = {
  missing: 'Nothing in your facts backs it yet.',
  stretch: 'A stretch: only lab or unfinished work backs it.',
  close: 'Your facts show something close, not this itself.',
} as const;

/** On the letter's page: the composer copies the facts in itself, this one first. */
export function LetterAngle({ brief, saved }: { brief: Brief; saved?: boolean }) {
  const { point, gap, findings } = brief;
  if (findings) {
    const status = findingsStatus(findings);
    const lead = findings.angle && findings.strength;
    return (
      <>
        <h3 className="w-page-h">For a new letter</h3>
        {status && (
          <p className="w-page-sub" role="status">
            {status}
          </p>
        )}
        {lead ? (
          <>
            <blockquote className="w-page-quote">{lead.fact.statement}</blockquote>
            <p className="w-page-sub">Answer their “{lead.posting.quote}” in your own words.</p>
            {lead.yearsUnchecked && (
              <p className="w-page-sub">Do not claim the requested years; they have not been checked.</p>
            )}
            {findings.gap && (
              <p className="w-page-sub">
                {findings.gap.posting.skill}: {GAP_WORDS[findings.gap.reason]}
              </p>
            )}
          </>
        ) : (
          <p className="w-page-sub">No verified opening to suggest from your facts.</p>
        )}
        {saved && <p className="w-page-sub">Your saved letter is unchanged.</p>}
      </>
    );
  }
  if (!point) return null;
  return (
    <>
      <h3 className="w-page-h">An angle for your words</h3>
      <blockquote className="w-page-quote">{point.fact}</blockquote>
      <p className="w-page-sub">
        The letter lists this first, as your answer to their “{point.quote}”. In your own words, say what
        draws you to that work here.
        {gap && gap.reason !== 'stretch' ? ` Don’t claim ${gap.skill}.` : ''}
      </p>
    </>
  );
}

/**
 * The top of a job's page: one reason you fit, one gap and an angle (S4-01). Posting quotes are
 * external data and your facts are yours word for word; both are rendered as text only.
 */
export function JobBrief({ brief }: { brief: Brief }) {
  const { checked, unchecked, point, gap, also, near, findings } = brief;
  if (findings) {
    const status = findingsStatus(findings);
    const { strength, gap } = findings;
    return (
      <section className="w-page-sec" aria-label="Whether to apply">
        <div className="w-scrap pin">
          <h3 className="w-page-h">Your evidence</h3>
          {status && (
            <p className="w-page-sub" role="status">
              {status}
            </p>
          )}
          {strength ? (
            <>
              <blockquote className="w-page-quote">{strength.fact.statement}</blockquote>
              <p className="w-page-sub w-ask">
                They ask{nice(strength.posting.level)}: “{strength.posting.quote}”
              </p>
              {strength.yearsUnchecked && (
                <p className="w-page-sub">The requested years have not been checked.</p>
              )}
            </>
          ) : (
            <p className="w-page-sub">No verified, quotable evidence matches yet.</p>
          )}
        </div>
        <div className="w-scrap tape">
          <h3 className="w-page-h">Mind the gap</h3>
          {gap ? (
            <>
              <p className="w-page-sub">
                {gap.posting.skill}
                {nice(gap.posting.level)}. {GAP_WORDS[gap.reason]}
              </p>
              <p className="w-page-sub w-ask">They ask: “{gap.posting.quote}”</p>
            </>
          ) : (
            <p className="w-page-sub">
              {checked > 0 && findings.evidenceState === 'ready'
                ? 'No gap among the requirements checked.'
                : 'There is not enough checked evidence to rule out gaps.'}
            </p>
          )}
          {unchecked.length > 0 && (
            <p className="w-page-sub">Check these yourself: {unchecked.join(', ')}.</p>
          )}
        </div>
        <div className="w-scrap pin">
          <h3 className="w-page-h">For a new letter</h3>
          <p className="w-page-sub">{angleWords(brief)}</p>
        </div>
      </section>
    );
  }
  return (
    <section className="w-page-sec" aria-label="Whether to apply">
      {checked === 0 ? (
        <div className="w-scrap pin">
          <p className="w-page-sub">{NOTHING_CHECKED}</p>
          {unchecked.length > 0 && (
            <p className="w-page-sub">Check these yourself: {unchecked.join(', ')}.</p>
          )}
        </div>
      ) : (
        <>
          <div className="w-scrap pin">
            <h3 className="w-page-h">Why you’d fit</h3>
            {point ? (
              <>
                <blockquote className="w-page-quote">{point.fact}</blockquote>
                <p className="w-page-sub w-ask">
                  They ask{nice(point.level)}: “{point.quote}”
                </p>
                {point.years !== null && (
                  <p className="w-page-sub">The app has not checked the years they ask for.</p>
                )}
              </>
            ) : (
              <>
                <p className="w-page-sub">{noFitWords(brief)}</p>
                {near?.fact && <blockquote className="w-page-quote">{near.fact}</blockquote>}
              </>
            )}
          </div>

          <div className="w-scrap tape">
            <h3 className="w-page-h">Mind the gap</h3>
            {gap ? (
              <>
                <p className="w-page-sub">
                  {gap.skill}
                  {nice(gap.level)}. {GAP_WORDS[gap.reason]}
                </p>
                {gap.fact && <blockquote className="w-page-quote">{gap.fact}</blockquote>}
                <p className="w-page-sub w-ask">They ask: “{gap.quote}”</p>
              </>
            ) : (
              <p className="w-page-sub">No gap among the requirements the app could check.</p>
            )}
            {(['missing', 'close', 'stretch'] as const).map((reason) => {
              const skills = also.filter((a) => a.reason === reason).map((a) => a.skill);
              return skills.length > 0 ? (
                <p key={reason} className="w-page-sub">
                  {ALSO_WORDS[reason]}: {skills.join(', ')}.
                </p>
              ) : null;
            })}
            {unchecked.length > 0 && (
              <p className="w-page-sub">Check these yourself: {unchecked.join(', ')}.</p>
            )}
          </div>

          <div className="w-scrap pin">
            <h3 className="w-page-h">For the letter</h3>
            <p className="w-page-sub">{angleWords(brief)}</p>
          </div>
        </>
      )}
    </section>
  );
}
