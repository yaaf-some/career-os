import { describe, expect, it } from 'vitest';
import { createFishingSession } from '../app/world/fishingSession';
import { isCatchSweetSpot, placeBuoys } from '../app/world/stage/bay';
import { job } from './harness';

const [first, second] = placeBuoys([
  job({ id: 'first', matchScore: 92 }),
  job({ id: 'second', matchScore: 76 }),
]);
const step = 0.048;
const requireEpoch = (session: { epoch: number } | null): number => {
  if (!session) throw Error('expected active session');
  return session.epoch;
};

describe('authoritative fishing session', () => {
  it('owns live timing immediately, hands the same role from ring to note, and never accepts a competing cast', () => {
    const session = createFishingSession();
    expect(session.start(first)).toBe(true);
    const epoch = session.snapshot().ring?.epoch;
    if (epoch === undefined) throw Error('active ring missing');
    expect(session.start(second)).toBe(false);
    expect(session.snapshot().fates).toEqual({ first: 'deck' });

    expect(session.strike(epoch)).toBe(true);
    expect(session.snapshot().ring?.ring.state).toBe('miss');
    let retry = 0;
    while (session.snapshot().ring?.ring.state === 'miss' && retry < 20) {
      session.advance(epoch, step);
      retry++;
    }
    expect(retry).toBe(8);
    expect(session.snapshot().ring?.ring.angle).toBe(0);

    const painted = session.snapshot();
    let sweep = session.advance(epoch, step);
    expect(session.snapshot()).toBe(painted); // no React snapshot per frame
    for (let i = 0; sweep && !isCatchSweetSpot(sweep) && i < 40; i++) sweep = session.advance(epoch, step);
    expect(sweep && isCatchSweetSpot(sweep)).toBe(true);
    expect(session.strike(epoch)).toBe(true);
    expect(session.snapshot().ring?.ring.state).toBe('hit');
    for (let i = 0; i < 6; i++) session.advance(epoch, step);

    const note = session.snapshot().note;
    expect(note).toEqual({ epoch, job: first.job, occurrence: undefined });
    expect(session.snapshot().ring).toBeNull();
    expect(session.busy()).toBe(true);
    // The next event may arrive before React ever paints the wet note.
    expect(session.start(second)).toBe(false);
    expect(session.advance(epoch, step)).toBeNull();
  });

  it('rejects stale ring frames and note callbacks even when the exact job is opened again', () => {
    const session = createFishingSession();
    expect(session.start(first)).toBe(true);
    const old = session.snapshot().ring?.epoch;
    if (old === undefined) throw Error('active ring missing');
    expect(session.cancelRing(old)).toBe(true);
    expect(session.start(first)).toBe(true);
    const next = session.snapshot().ring?.epoch;
    expect(next).not.toBe(old);
    expect(session.advance(old, step)).toBeNull();
    expect(session.strike(old)).toBe(false);
    expect(session.cancelRing(old)).toBe(false);
    expect(session.cancelRing(requireEpoch(session.snapshot().ring))).toBe(true);

    expect(session.openHeld(first.job, 'old-occurrence')).toBe(true);
    const oldNote = session.snapshot().note;
    if (!oldNote) throw Error('old held note missing');
    expect(session.releaseNote(oldNote.epoch)).toBe(oldNote);
    expect(session.openHeld(first.job, 'new-occurrence')).toBe(true);
    const newNote = session.snapshot().note;
    expect(newNote?.occurrence).toBe('new-occurrence');
    expect(session.releaseNote(oldNote.epoch)).toBeNull();
    expect(session.decideNote(oldNote.epoch, first.job.id, 'hold')).toBe(false);
    expect(session.openHeld(second.job, 'another')).toBe(false);
    expect(session.snapshot().note).toBe(newNote);
    expect(session.decideNote(requireEpoch(newNote), second.job.id, 'back')).toBe(false);
    expect(session.decideNote(requireEpoch(newNote), first.job.id, 'hold')).toBe(true);
    expect(session.snapshot().note).toBeNull();
  });

  it('retains the deck fate through refresh, clears only acknowledged local decisions, and handles Reduce Motion', () => {
    const session = createFishingSession();
    expect(session.start(first, true)).toBe(true);
    expect(session.snapshot().ring).toBeNull();
    const note = session.snapshot().note;
    expect(note?.job).toBe(first.job);
    expect(session.refreshFates()).toBe(false);
    expect(session.snapshot().fates).toEqual({ first: 'deck' });
    expect(session.decideNote(requireEpoch(note), first.id, 'back')).toBe(true);
    expect(session.snapshot().fates).toEqual({ first: 'back' });
    expect(session.refreshFates()).toBe(true);
    expect(session.snapshot().fates).toEqual({});
    expect(session.start(second, true)).toBe(true);
    expect(session.releaseNote(requireEpoch(session.snapshot().note))?.job).toBe(second.job);
    expect(session.snapshot().fates).toEqual({});
  });

  it('released wet notes retain their original anchor despite changed projected slots', () => {
    const session = createFishingSession();
    session.start(first, true);
    session.releaseNote(requireEpoch(session.snapshot().note));
    expect(session.assistedBuoy(first, [])).toBeUndefined();
    const shifted = { ...first, x: first.x + 3 };
    expect(session.assistedBuoy(first, [shifted])).toBeUndefined();
    expect(session.assistedBuoy(first, [first])).toBeUndefined();
    session.openHeld(second.job, 'held-occurrence');
    session.releaseNote(requireEpoch(session.snapshot().note));
    expect(session.assistedBuoy(first, [first])).toBeUndefined();
    expect(session.assistedBuoy({ x: first.x + 2.21, z: first.z }, [])).toBeUndefined();
    expect(session.assistedBuoy(first, [first])).toBe(first);
  });

  it('assist does not immediately recast a cancelled float, but can after leaving range', () => {
    const session = createFishingSession();
    expect(session.assistedBuoy(first, [first])).toBe(first);
    session.start(first);
    expect(session.assistedBuoy(first, [first])).toBeUndefined();
    session.cancelRing(requireEpoch(session.snapshot().ring));
    expect(session.assistedBuoy(first, [])).toBeUndefined();
    expect(session.assistedBuoy(first, [first])).toBeUndefined();
    expect(session.assistedBuoy({ x: first.x + 2.21, z: first.z }, [first])).toBeUndefined();
    expect(session.assistedBuoy(first, [first])).toBe(first);
  });
});
