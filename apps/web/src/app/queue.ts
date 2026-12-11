import type { Today, Tracker } from '@/api/api';

/** One thing to do in a session, in the order the session shows them. */
export type Step =
  | { kind: 'decide'; jobId: string; title: string; company: string }
  | { kind: 'send'; jobId: string; title: string; company: string; followUpAt: string | null }
  | { kind: 'follow'; jobId: string; title: string; company: string; dueAt: string };

/**
 * A session is a short batch, about two minutes (docs/design/rebuild-goal.md), never the whole
 * pile: a few openings to decide, an application to send and a follow-up, topped up from whatever
 * else is waiting when one kind runs short.
 */
export const SESSION_SIZE = 5;
const SHARE = { decide: 3, send: 1, follow: 1 } as const;

/** Days until the follow-up after sending or nudging. */
export const FOLLOW_UP_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

export function followUpFrom(now: Date = new Date()): string {
  return new Date(now.getTime() + FOLLOW_UP_DAYS * DAY).toISOString();
}

/** Everything waiting, by kind, from the Today and Tracker responses. */
function pools(today: Today, tracker: Tracker) {
  return {
    decide: today.openings.map(
      (o): Step => ({ kind: 'decide', jobId: o.id, title: o.title, company: o.company }),
    ),
    send: tracker.entries
      .filter((e) => e.stage === 'shortlisted')
      .map(
        (e): Step => ({
          kind: 'send',
          jobId: e.jobId,
          title: e.title,
          company: e.company,
          followUpAt: e.nextFollowUpAt,
        }),
      ),
    follow: today.followUpsDue.map(
      (f): Step => ({ kind: 'follow', jobId: f.jobId, title: f.title, company: f.company, dueAt: f.dueAt }),
    ),
  };
}

/** How many things are waiting in all (Today names only five openings, but counts them all). */
export function waiting(today: Today, tracker: Tracker): number {
  const p = pools(today, tracker);
  return Math.max(today.openingsTotal, p.decide.length) + p.send.length + p.follow.length;
}

/** The batch for one session: each kind's share first, then any free places from the rest, in briefing order. */
export function buildQueue(today: Today, tracker: Tracker): Step[] {
  const p = pools(today, tracker);
  const take = {
    decide: Math.min(SHARE.decide, p.decide.length),
    send: Math.min(SHARE.send, p.send.length),
    follow: Math.min(SHARE.follow, p.follow.length),
  };
  let free = SESSION_SIZE - take.decide - take.send - take.follow;
  for (const kind of ['decide', 'send', 'follow'] as const) {
    const extra = Math.min(free, p[kind].length - take[kind]);
    take[kind] += extra;
    free -= extra;
  }
  return [
    ...p.decide.slice(0, take.decide),
    ...p.send.slice(0, take.send),
    ...p.follow.slice(0, take.follow),
  ];
}

/** A plain nudge, filled from the role and company. No AI: the owner edits it in their mail app. */
export function nudgeText(title: string, company: string, appliedAt: string | null): string {
  const when = appliedAt
    ? ` on ${new Date(appliedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
    : '';
  return `Hello, I applied for the ${title} role at ${company}${when} and wanted to check where things stand. I am still very interested. Thank you for your time.`;
}
