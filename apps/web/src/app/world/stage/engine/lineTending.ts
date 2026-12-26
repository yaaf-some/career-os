/** Fictional-only fishing action audition. Time is monotonic ms; fixed integration
 * makes resistance independent of renderer cadence. No job data in this solver. */
export type LineFeel = {
  progress: number;
  tension: number;
  pull: number;
  effort: number;
  phase: 'tending' | 'slipped' | 'landed';
};
const dt = 1 / 120;
/** A visual landing is provisional for this bounded late-input grace period.
 * It is not a claim that browser event dispatch is perfectly on time. */
export const LINE_RECONCILE_MS = 250;
const MAX_EVENT_LATENCY_MS = 100;
type Snapshot = {
  t: number;
  last: number;
  carry: number;
  over: number;
  effort: number;
  feel: LineFeel;
  landedAt: number | null;
};
export type LineOwner = `pointer:${number}` | `key:${string}`;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
export class LineTending {
  private t = 0;
  private last: number;
  private boundary: number;
  private carry = 0;
  private over = 0;
  private effort = 0;
  private pausedAt: number | null = null;
  private landedAt: number | null = null;
  private history: Snapshot[] = [];
  private epoch: Snapshot;
  private activeOwner: LineOwner | null = null;
  private feel: LineFeel = { progress: 0, tension: 0.18, pull: 0.15, effort: 0, phase: 'tending' };
  constructor(now: number) {
    this.last = this.boundary = now;
    this.epoch = this.snapshot();
    this.history = [this.epoch];
  }
  get paused() {
    return this.pausedAt !== null;
  }
  private step() {
    this.t += dt;
    const wave = (center: number, width: number) => Math.exp(-((((this.t % 8) - center) / width) ** 2));
    // A series of broad, telegraphed rushes; no narrow reaction deadline.
    const pull = clamp(0.17 + 0.71 * wave(2.0, 0.7) + 0.6 * wave(5.5, 1.0) + 0.05 * Math.sin(this.t * 4));
    const tension =
      this.feel.tension +
      (clamp(0.07 + pull * 0.52 + this.effort * 0.66) - this.feel.tension) * (1 - Math.exp(-7 * dt));
    let progress = this.feel.progress,
      phase = this.feel.phase;
    this.over = tension > 0.88 ? this.over + dt : Math.max(0, this.over - dt * 3);
    if (this.over > 0.55 && phase === 'tending') {
      // The same fish stays on: slack and a little payout, not a lost listing.
      phase = 'slipped';
      progress = Math.max(0, progress - 0.12);
      this.over = 0;
    }
    if (phase === 'slipped' && this.effort < 0.12 && tension < 0.55) phase = 'tending';
    if (phase === 'tending' && this.effort > 0.08 && tension < 0.84)
      progress = clamp(progress + this.effort * (1 - 0.64 * pull) * 0.36 * dt);
    if (progress >= 1) phase = 'landed';
    this.feel = { progress, tension, pull, effort: this.effort, phase };
    return phase === 'landed';
  }
  private snapshot(): Snapshot {
    return {
      t: this.t,
      last: this.last,
      carry: this.carry,
      over: this.over,
      effort: this.effort,
      feel: this.feel,
      landedAt: this.landedAt,
    };
  }
  private save() {
    const snap = this.snapshot();
    this.history.push(snap);
    this.history = this.history.filter((x) => x.last >= this.last - LINE_RECONCILE_MS);
  }
  private restore(s: Snapshot) {
    this.t = s.t;
    this.last = s.last;
    this.carry = s.carry;
    this.over = s.over;
    this.effort = s.effort;
    this.feel = s.feel;
    this.landedAt = s.landedAt;
    this.history = this.history.filter((item) => item.last <= s.last);
  }
  private advance(now: number): LineFeel {
    if (this.paused || this.feel.phase === 'landed') return this.feel;
    const elapsed = Math.max(0, (now - this.last) / 1000);
    if (elapsed > 0.5) {
      this.pause(now);
      return this.feel;
    }
    this.last = Math.max(this.last, now);
    this.carry += elapsed;
    while (this.carry >= dt) {
      const landed = this.step();
      this.carry -= dt;
      if (landed) {
        this.landedAt = now;
        break;
      }
    }
    this.save();
    return this.feel;
  }
  read(now: number): LineFeel {
    return this.advance(now);
  }
  /** Never award a landing while a reasonably queued release may still arrive. */
  canCommit(now: number) {
    return (
      !this.paused &&
      this.feel.phase === 'landed' &&
      this.landedAt !== null &&
      now - this.landedAt >= LINE_RECONCILE_MS
    );
  }
  accepts(eventAt: number | null, now: number): eventAt is number {
    return eventAt !== null && Number.isFinite(eventAt) && eventAt >= this.boundary && eventAt <= now;
  }
  private reconcile(at: number, now: number): boolean {
    if (at < this.last) {
      const snap =
        [...this.history].reverse().find((x) => x.last <= at && x.last >= this.boundary) ?? this.epoch;
      this.restore(snap);
    }
    // If delivery is meaningfully late, don't replay an unknown interval into a
    // payout/landing. Return to the newest safe checkpoint and ask to resume.
    if (now - at > MAX_EVENT_LATENCY_MS || at - this.last > 500) {
      this.pause(now);
      return false;
    }
    this.advance(at);
    return !this.paused;
  }
  input(effort: number, eventAt: number | null, now: number): LineFeel {
    // Validate before advancing under old effort; a late release must not
    // accrue resistance or reward through dispatch time.
    if (this.paused || !this.accepts(eventAt, now) || !Number.isFinite(effort)) return this.feel;
    if (!this.reconcile(eventAt, now)) return this.feel;
    this.effort = clamp(effort);
    if (this.effort < 0.12) this.over = 0;
    this.boundary = eventAt;
    this.feel = { ...this.feel, effort: this.effort };
    this.epoch = this.snapshot();
    this.save();
    return this.advance(now);
  }
  begin(owner: LineOwner, effort: number, at: number | null, now: number): boolean {
    if (this.activeOwner !== null || this.paused || this.feel.phase === 'landed' || !this.accepts(at, now))
      return false;
    this.activeOwner = owner;
    this.input(effort, at, now);
    return this.activeOwner === owner && !this.paused;
  }
  update(owner: LineOwner, effort: number, at: number | null, now: number): LineFeel {
    return this.activeOwner === owner ? this.input(effort, at, now) : this.feel;
  }
  release(owner: LineOwner, at: number | null, now: number): LineFeel {
    if (this.activeOwner !== owner) return this.feel;
    this.activeOwner = null;
    if (this.accepts(at, now) && !this.paused) return this.input(0, at, now);
    // A current owner's cancel/focus loss is a safety action, not an award.
    // Invalid time must never leave pressure latched; freeze at the last
    // accepted input checkpoint rather than speculate about held time.
    if (!this.paused) this.restore(this.epoch);
    this.pause(now);
    return this.feel;
  }
  pause(now: number) {
    this.activeOwner = null;
    this.effort = 0;
    this.feel = { ...this.feel, effort: 0 };
    this.boundary = Math.max(this.boundary, now);
    if (this.paused) return;
    this.pausedAt = now;
  }
  resume(eventAt: number | null, now: number) {
    if (!this.paused || !this.accepts(eventAt, now)) return false;
    this.pausedAt = null;
    this.last = this.boundary = now;
    this.carry = 0;
    if (this.feel.phase === 'landed') this.landedAt = now;
    this.epoch = this.snapshot();
    this.history = [this.epoch];
    return true;
  }
}
