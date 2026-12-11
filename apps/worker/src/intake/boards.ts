/**
 * Before a job found elsewhere (LinkedIn, Indeed, a friend's link) is saved, look for it on the
 * job boards the scanners read: the company's own Greenhouse, Lever or Ashby board. A board that
 * has it gives the employer's own link and the full posting text, which LinkedIn will not.
 *
 * The same rules as a scan (ADR-025): only boards whose provider's terms were read and whose
 * policy row is on, within the provider's daily cap, through the discovery client (GET only,
 * no redirects, size and time capped), and counted in `usage_daily`. Board responses are data.
 */
import { ADAPTERS, isProvider, isValidBoard, type Posting, type Provider } from '../discovery/adapters';
import { type Fetcher, getJson } from '../discovery/client';
import { boardFor } from '../discovery/process';
import { GATE_FROM, GATE_WHERE } from '../discovery/queue';
import { type AtsIdentity, parseAtsUrl } from './ats';
import type { Candidate } from './match';
import { normCompany, placesCompatible, sameTitle } from './normalize';

/** Boards looked at for one job, so one add never costs more than a few requests. */
export const MAX_BOARDS = 2;

export interface BoardFind {
  provider: Provider;
  board: string;
  /** The `sources` row, when the board is one the owner scans. */
  sourceId: string | null;
  company: string;
  posting: Posting;
  /** The posting text from the board (the list, or one detail call for Greenhouse). */
  description: string | null;
}

export interface BoardLookup {
  find: BoardFind | null;
  /** The boards looked at, as `provider:board`. */
  looked: string[];
}

interface BoardRow {
  sourceId: string | null;
  company: string;
  provider: string;
  boardId: string | null;
  careersUrl: string;
  dailyCap: number | null;
}

export async function lookOnBoards(
  db: D1Database,
  cand: Candidate,
  fetcher: Fetcher,
  now: string,
): Promise<BoardLookup> {
  const ats = cand.url ? parseAtsUrl(cand.url) : null;
  const company = normCompany(cand.company);
  if (!ats && (company === '' || !cand.title)) return { find: null, looked: [] };

  const { results } = await db
    .prepare(
      `SELECT s.id AS sourceId, s.company, s.provider, s.board_id AS boardId, s.careers_url AS careersUrl, p.daily_cap AS dailyCap
       FROM ${GATE_FROM} WHERE ${GATE_WHERE} ORDER BY s.company`,
    )
    .all<BoardRow>();
  const boards: (BoardRow & { board: string })[] = [];
  const add = (row: BoardRow, board: string | null) => {
    if (
      !board ||
      !isValidBoard(board) ||
      boards.some((b) => b.provider === row.provider && b.board === board)
    )
      return;
    boards.push({ ...row, board });
  };
  for (const row of results ?? []) {
    const board = boardFor(
      { ...row, sourceId: row.sourceId ?? '', policyId: '', optionsJson: null },
      isProvider(row.provider) ? ADAPTERS[row.provider] : undefined,
    );
    const sameBoard =
      ats &&
      ats.provider === row.provider &&
      ats.board !== null &&
      board?.toLowerCase() === ats.board.toLowerCase();
    const sameCompany =
      company !== '' && normCompany(row.company) === company && (!ats || ats.provider === row.provider);
    if (sameBoard || sameCompany) add(row, board);
  }
  // A board link for a board the owner does not scan: read that one posting, if the provider is open.
  if (ats?.board && boards.length === 0) {
    const policy = await db
      .prepare(
        `SELECT daily_cap AS dailyCap FROM source_policy WHERE provider = ? AND board = '' AND enabled = 1 AND terms_status = 'read'`,
      )
      .bind(ats.provider)
      .first<{ dailyCap: number | null }>();
    if (policy)
      add(
        {
          sourceId: null,
          company: cand.company ?? '',
          provider: ats.provider,
          boardId: ats.board,
          careersUrl: '',
          dailyCap: policy.dailyCap,
        },
        ats.board,
      );
  }

  const looked: string[] = [];
  const day = now.slice(0, 10);
  for (const b of boards.slice(0, MAX_BOARDS)) {
    if (!isProvider(b.provider)) continue;
    const provider = b.provider;
    if (b.dailyCap !== null) {
      const used = await db
        .prepare('SELECT value FROM usage_daily WHERE day = ? AND metric = ?')
        .bind(day, `fetch.${provider}`)
        .first<{ value: number }>();
      if ((used?.value ?? 0) >= b.dailyCap) continue;
    }
    looked.push(`${provider}:${b.board}`);
    const adapter = ADAPTERS[provider];
    let fetches = 1;
    const list = await getJson(fetcher, adapter.listUrl(b.board));
    let posting: Posting | null = null;
    if (list.ok) {
      try {
        posting = pick(adapter.parseList(list.body), cand, ats);
      } catch {
        posting = null;
      }
    }
    let description = posting?.description ?? null;
    if (posting && description === null && adapter.needsDetail) {
      fetches++;
      const detail = await getJson(fetcher, adapter.detailUrl(b.board, posting.externalId));
      if (detail.ok) description = adapter.parseDetail(detail.body);
    }
    await db
      .prepare(
        `INSERT INTO usage_daily (day, metric, value) VALUES (?, 'requests', ?), (?, ?, ?)
         ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value`,
      )
      .bind(day, fetches, day, `fetch.${provider}`, fetches)
      .run();
    if (posting) {
      return {
        find: {
          provider,
          board: b.board,
          sourceId: b.sourceId,
          company: b.company || cand.company || b.board,
          posting,
          description,
        },
        looked,
      };
    }
  }
  return { find: null, looked };
}

/** The board's posting for this job: the same posting id, or else the same title at a place that can be the same. */
function pick(postings: Posting[], cand: Candidate, ats: AtsIdentity | null): Posting | null {
  if (ats) {
    const byId = postings.find((p) => p.externalId.toLowerCase() === ats.externalId.toLowerCase());
    if (byId) return byId;
  }
  if (!cand.title) return null;
  return (
    postings.find((p) => sameTitle(p.title, cand.title) && placesCompatible(p.location, cand.location)) ??
    null
  );
}
