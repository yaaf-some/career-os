/**
 * Which job-board posting a link points at, when it is one of the boards the scanners read
 * (Greenhouse, Lever, Ashby). Two links to one posting (the board's own page, the company's
 * careers page with `gh_jid`, the apply page) give the same identity.
 */
import type { Provider } from '../discovery/adapters';

export interface AtsIdentity {
  provider: Provider;
  /** The board token, when the link names it (a `gh_jid` link on a company site does not). */
  board: string | null;
  externalId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS = /^\d{4,20}$/;
const BOARD = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function parseAtsUrl(url: URL): AtsIdentity | null {
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter((s) => s !== '');

  if (
    host === 'boards.greenhouse.io' ||
    host === 'job-boards.greenhouse.io' ||
    host.endsWith('.greenhouse.io')
  ) {
    // /{board}/jobs/{id} or /embed/job_app?for={board}&token={id}
    if (parts[0] === 'embed') {
      const board = url.searchParams.get('for');
      const id = url.searchParams.get('token') ?? '';
      return DIGITS.test(id)
        ? { provider: 'greenhouse', board: board && BOARD.test(board) ? board : null, externalId: id }
        : null;
    }
    const at = parts.indexOf('jobs');
    const id = at > 0 ? (parts[at + 1] ?? '') : '';
    const board = parts[0] ?? '';
    if (DIGITS.test(id))
      return { provider: 'greenhouse', board: BOARD.test(board) ? board : null, externalId: id };
  }
  // A company careers page that embeds a Greenhouse board.
  const ghJid = url.searchParams.get('gh_jid');
  if (ghJid && DIGITS.test(ghJid)) return { provider: 'greenhouse', board: null, externalId: ghJid };

  if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co') {
    const [board, id] = parts;
    if (board && id && BOARD.test(board) && UUID.test(id))
      return { provider: 'lever', board, externalId: id.toLowerCase() };
  }
  if (host === 'jobs.ashbyhq.com') {
    const [board, id] = parts;
    if (board && id && BOARD.test(board) && UUID.test(id))
      return { provider: 'ashby', board, externalId: id.toLowerCase() };
  }
  return null;
}

export const sameAts = (a: AtsIdentity, b: AtsIdentity): boolean =>
  a.provider === b.provider &&
  a.externalId.toLowerCase() === b.externalId.toLowerCase() &&
  (a.board === null || b.board === null || a.board.toLowerCase() === b.board.toLowerCase());
