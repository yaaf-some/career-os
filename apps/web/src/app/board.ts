/** Helpers for a job's row: its match mark, what it shows, and its posting link. */
import type { Job } from '@/api/api';

/**
 * What a row shows where its match goes. `matchScore` is 0 to 100 once scored; the Worker stores a
 * filtered posting as exactly 0 (SCORE_ORDER in apps/worker/src/scoring/run.ts), and null until it is scored.
 */
export type MatchMark = { kind: 'score'; n: number } | { kind: 'filtered' } | { kind: 'unread' };

export function matchMark(job: Job): MatchMark {
  if (job.matchScore === null) return { kind: 'unread' };
  if (job.matchScore === 0) return { kind: 'filtered' };
  return { kind: 'score', n: Math.round(job.matchScore) };
}

/**
 * Whether a job's row sheet shows its cover note (ADR-026): the one for a job being pursued (shortlisted,
 * not sent yet), and the sent one for an applied job. A job still waiting to be decided has none.
 */
export function showsCoverNote(job: Job): boolean {
  if (job.archivedAt) return false;
  return isSent(job) || job.stage === 'shortlisted' || job.triageStatus === 'shortlisted';
}

/** Interview prep (ADR-028): for a live application past the first reply, where an interview is near. */
export function showsPrep(job: Job): boolean {
  return !job.archivedAt && (job.stage === 'recruiter' || job.stage === 'interviewing');
}

/** Sent: the application is at applied or any later stage. Its note, if any, is kept as sent. */
export function isSent(job: Job): boolean {
  return job.stage !== null && job.stage !== 'shortlisted';
}

/**
 * A posting link that is safe to put in an `href`: http(s) only, no credentials. Job URLs are
 * external data (docs/trust.md), and imported ones were never checked by this app.
 */
export function safeLink(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return url.toString();
}

/** "example.com" from a posting link, for the row's quiet line. */
export function host(raw: string): string | null {
  const safe = safeLink(raw);
  return safe ? new URL(safe).hostname.replace(/^www\./, '') : null;
}
