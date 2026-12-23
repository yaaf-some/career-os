import type { JobFit } from '@/api/api';

type Brief = NonNullable<JobFit['brief']>;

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
export function angleWords({ checked, point, gap }: Brief): string {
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
export function LetterAngle({ brief: { point, gap } }: { brief: Brief }) {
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
  const { checked, unchecked, point, gap, also, near } = brief;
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
