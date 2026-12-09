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

/** To send before to decide (it is further along); otherwise the API's order (best match, then newest). */
const NEEDS_ORDER: Record<string, number> = { 'To send': 0, 'To decide': 1 };
const WAITING_ORDER: Record<string, number> = { Offer: 0, Interviewing: 1, Recruiter: 2, Applied: 3 };

export function buildBoard(jobs: Job[]): Board {
  const board: Board = { needs: [], waiting: [], closed: [] };
  for (const job of jobs) {
    const { group, status } = place(job);
    board[group].push({ job, status });
  }
  // Array.prototype.sort is stable, so ties keep the API's order.
  board.needs.sort((a, b) => (NEEDS_ORDER[a.status] ?? 9) - (NEEDS_ORDER[b.status] ?? 9));
  board.waiting.sort((a, b) => (WAITING_ORDER[a.status] ?? 9) - (WAITING_ORDER[b.status] ?? 9));
  return board;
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
