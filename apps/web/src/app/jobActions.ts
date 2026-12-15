import type { Job } from '@/api/api';

/** What a job's state allows before or outside an application stage transition. */
export type RowAction = 'pass' | 'pursue' | 'sent' | 'back';

/** The stages a sent application can move on to. */
export type Outcome = 'recruiter' | 'interviewing' | 'offer' | 'closed';

/**
 * The actions that fit a job's state. A waiting opening can be passed or pursued; a picked one
 * that is not sent yet is marked sent; a passed or blocked one can be put back. A sent
 * application moves on through `outcomesFor` instead. An archived job has no action here.
 */
export function actionsFor(job: Job): RowAction[] {
  if (job.archivedAt) return [];
  if (job.stage === 'shortlisted') return ['sent'];
  if (job.stage !== null) return [];
  if (job.triageStatus === 'pending_triage') return ['pass', 'pursue'];
  if (job.triageStatus === 'skipped' || job.triageStatus === 'blacklisted') return ['back'];
  return [];
}

/**
 * Where a sent application can go next: only forward, and Closed from anywhere. A closed one,
 * or one not sent yet, has none. Going back is the Undo right after a move.
 */
export function outcomesFor(job: Job): Outcome[] {
  if (job.archivedAt) return [];
  switch (job.stage) {
    case 'applied':
      return ['recruiter', 'interviewing', 'closed'];
    case 'recruiter':
      return ['interviewing', 'closed'];
    case 'interviewing':
      return ['offer', 'closed'];
    case 'offer':
      return ['closed'];
    default:
      return [];
  }
}

/** The button for each outcome, and what the page says once it is saved. */
export const OUTCOME_WORDS: Record<Outcome, { button: string; done: string }> = {
  recruiter: { button: 'They replied', done: 'They replied. Follow-up in a week.' },
  interviewing: { button: 'Interviewing', done: 'Interviewing. Follow-up in a week.' },
  offer: { button: 'Offer', done: 'An offer. Follow-up in a week.' },
  closed: { button: 'Closed', done: 'Closed. No more follow-ups for this one.' },
};

/** The posting's text as paragraphs: external data, rendered as text only (docs/trust.md). */
export function paragraphsOf(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}
