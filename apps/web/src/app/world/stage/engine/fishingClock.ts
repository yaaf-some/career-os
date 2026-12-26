import type { Job } from '@/api/api';
import type { CatchRing } from '../bay';
import { isCatchSweetSpot } from '../bay';

/** Experimental timing: presentation refresh is deliberately not the game clock.
 * All instants are in performance.now()'s monotonic milliseconds. */
export const PILOT_RING_PERIOD_MS = 1800;
export const PILOT_TARGET_SPAN = { ordinary: 1.4, strong: 1.7 } as const;

export function fishingEventTime(eventTime: number, now: number, timeOrigin = performance.timeOrigin): number | null {
  // Older browser versions may use epoch timestamps. Convert only a valid
  // instant; guessing dispatch time could admit a stale or malformed event.
  const instant = eventTime > now + 1 ? eventTime - timeOrigin : eventTime;
  return Number.isFinite(instant) && instant >= 0 && instant <= now + 1
    ? Math.min(instant, now)
    : null;
}

export class FishingClock {
  private ring: CatchRing;
  private startedAt: number;
  private pausedAt: number | null = null;
  // Animation phase and admissible input epoch are independent: resuming
  // moves the phase start backwards from the new accepted-input boundary.
  private inputNotBefore: number;

  constructor(job: Job, highFit: boolean, now: number) {
    this.startedAt = now;
    this.inputNotBefore = now;
    this.ring = {
      job,
      angle: 0,
      targetStart: Math.PI * 1.12,
      targetSpan: highFit ? PILOT_TARGET_SPAN.strong : PILOT_TARGET_SPAN.ordinary,
      state: 'active',
      flashLeft: 0,
    };
  }

  get paused() {
    return this.pausedAt !== null;
  }

  read(now: number): CatchRing {
    const elapsed = Math.max(0, (this.pausedAt ?? now) - this.startedAt);
    if (this.ring.state === 'active') {
      this.ring = {
        ...this.ring,
        angle: ((elapsed % PILOT_RING_PERIOD_MS) * Math.PI * 2) / PILOT_RING_PERIOD_MS,
      };
    } else {
      const duration = this.ring.state === 'hit' ? 240 : 340;
      const left = Math.max(0, duration - elapsed);
      if (left === 0 && this.ring.state === 'miss') {
        this.startedAt += duration;
        this.inputNotBefore = Math.max(this.inputNotBefore, this.startedAt);
        this.ring = { ...this.ring, state: 'active', angle: 0, flashLeft: 0 };
        return this.read(now);
      }
      this.ring = { ...this.ring, flashLeft: left / 1000 };
    }
    return this.ring;
  }

  strike(now: number, untimed = false): CatchRing {
    // A dispatched event from the previous attempt must not miss a new one.
    if (!Number.isFinite(now) || now < this.inputNotBefore) return this.ring;
    const instant = Math.max(now, this.startedAt);
    const cur = this.read(instant);
    if (now < this.inputNotBefore) return cur;
    if (this.paused || cur.state === 'hit' || (cur.state === 'miss' && !untimed)) return cur;
    const hit = untimed || isCatchSweetSpot(cur);
    this.startedAt = instant;
    this.inputNotBefore = instant;
    this.ring = { ...cur, state: hit ? 'hit' : 'miss', flashLeft: hit ? 0.24 : 0.34 };
    return this.ring;
  }

  /** Dispatch an explicit UI event; validate its action time, not delivery
   * time, before lifting a pause or awarding an untimed catch. */
  act(eventAt: number | null, now: number, untimed = false): CatchRing {
    const cur = this.read(now);
    if (eventAt === null || !Number.isFinite(eventAt) || eventAt < this.inputNotBefore || eventAt > now) {
      return cur;
    }
    if (this.paused) {
      this.resume(now);
      // Resume is a distinct action. Untimed Reel-in can explicitly complete
      // while paused, but only after the action-time validation above.
      return untimed ? this.strike(now, true) : this.read(now);
    }
    return this.strike(eventAt, untimed);
  }

  pause(now: number) {
    if (this.pausedAt === null) {
      this.read(now);
      this.pausedAt = now;
      this.inputNotBefore = Math.max(this.inputNotBefore, now);
    }
  }

  resume(now: number) {
    if (this.pausedAt === null) return;
    this.startedAt += Math.max(0, now - this.pausedAt);
    this.pausedAt = null;
    this.inputNotBefore = Math.max(this.inputNotBefore, now);
  }
}
