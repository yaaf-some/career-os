/** UI redesign: Today's Up next order and its status strip. */
import { describe, expect, it, vi } from 'vitest';
import type { TodayBoard } from '@/features/today/api';
import { pickNextStep } from '@/features/today/TodayView';

const NOW = new Date('2026-11-30T09:00:00');

const empty = (): TodayBoard =>
  ({
    followUpsDue: [],
    followUpsUpcoming: [],
    unreadReplies: [],
    agenda: [],
    toApply: [],
    toApplyTotal: 0,
    triageWaiting: 0,
    topMatches: [],
    recentMoves: [],
  }) as unknown as TodayBoard;

const followUp = { jobId: 'f1', company: 'Northwind', role: 'Platform Engineer I', dueAt: '2026-11-29T09:00:00Z' };
const interview = {
  id: 'e1',
  jobId: 'i1',
  title: 'Interview · Lumen',
  startsAt: '2026-11-30T15:00:00',
  endsAt: '2026-11-30T16:00:00',
  htmlLink: null,
};
const reply = { jobId: 'r1', threadId: 't1', company: 'Harbor', subject: 'Free Tuesday?' };
const apply = { jobId: 'a1', company: 'Kestrel', role: 'Infra Engineer', score: 88 };

function step(patch: Partial<Record<keyof TodayBoard, unknown>>) {
  const open = vi.fn();
  const openNew = vi.fn();
  const s = pickNextStep({ ...empty(), ...patch } as TodayBoard, NOW, open, openNew);
  s?.run();
  return { s, open, openNew };
}

describe('Up next', () => {
  it('puts an overdue follow-up first', () => {
    const { s, open } = step({
      followUpsDue: [followUp],
      agenda: [interview],
      unreadReplies: [reply],
      triageWaiting: 4,
      toApply: [apply],
    });
    expect(s?.headline).toBe('Follow up with Northwind');
    expect(open).toHaveBeenCalledWith('f1', 'activity');
  });

  it('then an interview today, then a reply waiting', () => {
    expect(step({ agenda: [interview], unreadReplies: [reply] }).s?.headline).toBe('Interview · Lumen');
    expect(step({ agenda: [{ ...interview, startsAt: '2026-12-02T15:00:00' }], unreadReplies: [reply] }).s?.headline).toBe(
      'Reply to Harbor',
    );
  });

  it('then new jobs to review, which opens New', () => {
    const { s, openNew } = step({ triageWaiting: 3, toApply: [apply] });
    expect(s?.headline).toBe('Review 3 new jobs');
    expect(openNew).toHaveBeenCalled();
  });

  it('then a saved job to apply to, on its documents', () => {
    const { s, open } = step({ toApply: [apply], toApplyTotal: 1 });
    expect(s?.headline).toBe('Apply to Kestrel');
    expect(open).toHaveBeenCalledWith('a1', 'documents');
  });

  it('has nothing when everything is done', () => {
    expect(step({}).s).toBeNull();
  });
});
