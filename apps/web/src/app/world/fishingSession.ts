import type { Job } from '@/api/api';
import { type BayBuoy, type CatchRing, createCatchRing, isCatchSweetSpot, stepCatchRing } from './stage/bay';

export type Fate = 'deck' | 'hold' | 'back';
type RingSession = { epoch: number; ring: CatchRing };
type NoteSession = { epoch: number; job: Job; occurrence: string | undefined };
type FishingView = {
  ring: RingSession | null;
  note: NoteSession | null;
  fates: Readonly<Record<string, Fate>>;
};

/** Owns one ephemeral fishing interaction, independent of React commits or renderer updates.
 * The Worker alone owns actual held occurrences, triage and facts. A held note projects the
 * exact occurrence supplied by the caller, and cannot resolve or close a later note via a stale
 * callback. View snapshots change only at semantic transitions, never on each timing frame.
 */
export function createFishingSession() {
  let serial = 0;
  let live: CatchRing | null = null;
  let lastCancelled: string | null = null;
  let view: FishingView = { ring: null, note: null, fates: {} };
  const busy = () => live !== null || view.note !== null;
  const snapshot = () => view;
  const removeFate = (id: string, onlyDeck = false) => {
    if (onlyDeck && view.fates[id] !== 'deck') return;
    const { [id]: _gone, ...fates } = view.fates;
    view = { ...view, fates };
  };
  return {
    snapshot,
    busy,
    ringing: () => live !== null,
    start(buoy: BayBuoy, quick = false): boolean {
      if (busy()) return false;
      const epoch = ++serial;
      view = { ...view, fates: { ...view.fates, [buoy.id]: 'deck' } };
      if (quick) {
        view = { ...view, note: { epoch, job: buoy.job, occurrence: undefined } };
      } else {
        live = createCatchRing(buoy.job, buoy.highFit);
        view = { ...view, ring: { epoch, ring: live } };
      }
      return true;
    },
    openHeld(job: Job, occurrence: string): boolean {
      if (busy() || !occurrence) return false;
      view = { ...view, note: { epoch: ++serial, job, occurrence } };
      return true;
    },
    strike(epoch: number): boolean {
      if (view.ring?.epoch !== epoch || !live || live.state !== 'active') return false;
      const cur = live;
      const ring: CatchRing = isCatchSweetSpot(cur)
        ? { ...cur, state: 'hit', flashLeft: 0.24 }
        : { ...cur, state: 'miss', flashLeft: 0.34 };
      live = ring;
      view = { ...view, ring: { epoch, ring } };
      return true;
    },
    advance(epoch: number, dt: number): CatchRing | null {
      if (view.ring?.epoch !== epoch || !live) return null;
      const cur = live;
      const next = stepCatchRing(cur, dt);
      live = next;
      if (cur.state === 'hit' && next.flashLeft === 0) {
        // No idle gap between clearing the live ring and owning the landed note.
        live = null;
        view = { ...view, ring: null, note: { epoch, job: cur.job, occurrence: undefined } };
        return next;
      }
      if (next.state !== cur.state) {
        view = { ...view, ring: { epoch, ring: next } };
      }
      return next;
    },
    cancelRing(epoch: number): boolean {
      if (view.ring?.epoch !== epoch || !live) return false;
      const id = live.job.id;
      lastCancelled = id;
      removeFate(id);
      live = null;
      view = { ...view, ring: null };
      return true;
    },
    releaseNote(epoch: number): NoteSession | null {
      const note = view.note;
      if (note?.epoch !== epoch) return null;
      lastCancelled = note.job.id;
      removeFate(note.job.id, true);
      view = { ...view, note: null };
      return note;
    },
    decideNote(epoch: number, jobId: string, fate: 'hold' | 'back'): boolean {
      if (view.note?.epoch !== epoch || view.note.job.id !== jobId) return false;
      view = { ...view, note: null, fates: { ...view.fates, [jobId]: fate } };
      return true;
    },
    refreshFates(): boolean {
      if (!Object.values(view.fates).some((f) => f !== 'deck')) return false;
      view = {
        ...view,
        fates: Object.fromEntries(Object.entries(view.fates).filter(([, f]) => f === 'deck')),
      };
      return true;
    },
    assistedBuoy(position: { x: number; z: number }, buoys: readonly BayBuoy[]): BayBuoy | undefined {
      if (busy()) return undefined;
      if (lastCancelled) {
        const previous = buoys.find((b) => b.id === lastCancelled);
        if (!previous || Math.hypot(position.x - previous.x, position.z - previous.z) > 2.2)
          lastCancelled = null;
      }
      return buoys.find(
        (b) => b.id !== lastCancelled && Math.hypot(position.x - b.x, position.z - b.z) <= 1.45,
      );
    },
  };
}
