import type { Job, Stage } from '@/api/api';

/** The board's three groups (docs/design/rebuild-goal.md): what needs the owner, what waits on others, what is done. */
export type GroupKey = 'needs' | 'waiting' | 'closed';

export interface BoardRow {
  job: Job;
  /** What this row is waiting for, in a word or two. */
  status: string;
}

export interface Board {
  needs: BoardRow[];
  waiting: BoardRow[];
  closed: BoardRow[];
}

const WAITING_WORDS: Record<Exclude<Stage, 'shortlisted' | 'closed'>, string> = {
  applied: 'Applied',
  recruiter: 'Recruiter',
  interviewing: 'Interviewing',
  offer: 'Offer',
};

/** Where one job goes on the board, and the word shown with it. */
export function place(job: Job): { group: GroupKey; status: string } {
  if (job.archivedAt) return { group: 'closed', status: 'Archived' };
  switch (job.stage) {
    case 'applied':
    case 'recruiter':
    case 'interviewing':
    case 'offer':
      return { group: 'waiting', status: WAITING_WORDS[job.stage] };
    case 'closed':
      return { group: 'closed', status: 'Closed' };
    case 'shortlisted':
      return { group: 'needs', status: 'To send' };
    default:
      break;
  }
  switch (job.triageStatus) {
    case 'shortlisted':
      return { group: 'needs', status: 'To send' };
    case 'skipped':
      return { group: 'closed', status: 'Passed' };
    case 'blacklisted':
      return { group: 'closed', status: 'Blocked' };
    default:
      return { group: 'needs', status: 'To decide' };
  }
}

/**
 * What a row shows where its match goes. `matchScore` is 0 to 100 once scored; the Worker stores a
 * filtered posting as exactly 0 (SCORE_ORDER in worker/src/scoring/run.ts), and null until it is scored.
 */
export type MatchMark = { kind: 'score'; n: number } | { kind: 'filtered' } | { kind: 'unread' };

export function matchMark(job: Job): MatchMark {
  if (job.matchScore === null) return { kind: 'unread' };
  if (job.matchScore === 0) return { kind: 'filtered' };
  return { kind: 'score', n: Math.round(job.matchScore) };
}

/** Scored first, then not read yet, then filtered: the same order the API uses. */
const MARK_ORDER: Record<MatchMark['kind'], number> = { score: 0, unread: 1, filtered: 2 };

/** Best match first within a bucket; a tie keeps the API's order. */
function byMatch(a: Job, b: Job): number {
  const ma = matchMark(a);
  const mb = matchMark(b);
  if (MARK_ORDER[ma.kind] !== MARK_ORDER[mb.kind]) return MARK_ORDER[ma.kind] - MARK_ORDER[mb.kind];
  return ma.kind === 'score' && mb.kind === 'score' ? mb.n - ma.n : 0;
}

/** To send before to decide (it is further along); within a status, the best match first, then the API's order. */
const NEEDS_ORDER: Record<string, number> = { 'To send': 0, 'To decide': 1 };
const WAITING_ORDER: Record<string, number> = { Offer: 0, Interviewing: 1, Recruiter: 2, Applied: 3 };

export function buildBoard(jobs: Job[]): Board {
  const board: Board = { needs: [], waiting: [], closed: [] };
  for (const job of jobs) {
    const { group, status } = place(job);
    board[group].push({ job, status });
  }
  // Array.prototype.sort is stable, so ties keep the API's order.
  board.needs.sort((a, b) => (NEEDS_ORDER[a.status] ?? 9) - (NEEDS_ORDER[b.status] ?? 9) || byMatch(a.job, b.job));
  board.waiting.sort((a, b) => (WAITING_ORDER[a.status] ?? 9) - (WAITING_ORDER[b.status] ?? 9) || byMatch(a.job, b.job));
  board.closed.sort((a, b) => byMatch(a.job, b.job));
  return board;
}

/**
 * The waterline (ADR-029): the jobs that need the owner, split by depth against the match floor.
 * Surface: worth acting on (to send, or at or over the floor). Shallows: up to `band` points under.
 * Deep: further down, or filtered. Reading: not scored yet. Each keeps the board's order.
 */
export interface Zones {
  surface: BoardRow[];
  shallows: BoardRow[];
  reading: BoardRow[];
  deep: BoardRow[];
}

export function zones(needs: BoardRow[], floor: number, band: number): Zones {
  const z: Zones = { surface: [], shallows: [], reading: [], deep: [] };
  for (const row of needs) {
    const mark = matchMark(row.job);
    if (row.status === 'To send' || (mark.kind === 'score' && mark.n >= floor)) z.surface.push(row);
    else if (mark.kind === 'unread') z.reading.push(row);
    else if (mark.kind === 'score' && mark.n >= floor - band) z.shallows.push(row);
    else z.deep.push(row);
  }
  return z;
}

/**
 * Whether a job's row sheet shows its cover note (ADR-026): the one for a job being pursued (shortlisted,
 * not sent yet), and the sent one for an applied job. A job still waiting to be decided has none.
 */
export function showsCoverNote(job: Job): boolean {
  if (job.archivedAt) return false;
  return isSent(job) || place(job).status === 'To send';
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
