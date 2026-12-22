/**
 * Thermal-aware Dynamic Resolution Scaling (`DRS`, `ADR-049`, `ADR-050`): starts at
 * `min(devicePixelRatio, 2.0)` for native Retina crispness and steps down `2.0 -> 1.5 -> 1.25 -> 1.0`
 * when the 30-frame rolling frame time exceeds `17.5 ms`. The slowest frames of each window are
 * ignored, so a short hitch (model decode, shader compile) does not cost resolution.
 *
 * It steps back up after 180 frames on budget. Frames are vsync-capped, so "on budget" is the only
 * sign of headroom a 60 Hz screen gives: each step up is a probe. A step down from a probed tier
 * makes the next wait four times longer (at most sixteen times the first), and a tier that holds
 * for 3600 frames earns the short wait back.
 *
 * Pure TypeScript — zero `three` imports.
 */

const DRS_LADDER = [2.0, 1.5, 1.25, 1.0] as const;
const WINDOW_FRAMES = 30;
const IGNORED_SLOWEST = 3;
const BUDGET_MS = 17.5;
const RECOVER_FRAMES = 180;
const MAX_RECOVER_FRAMES = RECOVER_FRAMES * 16;
const HELD_FRAMES = 3600;

export class ThermalDrsController {
  private readonly tiers: number[];
  private tierIndex = 0;
  private readonly window: number[] = [];
  private readonly sorted = new Float64Array(WINDOW_FRAMES);
  private goodStreak = 0;
  private recoverAfter = RECOVER_FRAMES;
  /** Frames since a step up that has not yet held; `null` when none is on trial. */
  private probeAge: number | null = null;

  constructor(
    devicePixelRatio: number,
    readonly software = false,
  ) {
    // CPU rasterizers can stall the first interactive frame before the rolling window fills.
    if (software) {
      this.tiers = [0.75, 0.5];
      return;
    }
    const maxDpr = Math.min(Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1), 2.0);
    const filtered = DRS_LADDER.filter((v) => v <= maxDpr + 1e-4);
    this.tiers = filtered.length > 0 ? filtered : [1.0];
  }

  get currentDpr(): number {
    return this.tiers[this.tierIndex] ?? 1.0;
  }

  /** Mean of the window without its slowest frames. */
  get rollingAvgMs(): number {
    const count = this.window.length;
    if (count === 0) return 16.6;
    this.sorted.set(this.window);
    this.sorted.subarray(0, count).sort();
    const kept = count > IGNORED_SLOWEST ? count - IGNORED_SLOWEST : count;
    let sum = 0;
    for (let i = 0; i < kept; i++) sum += this.sorted[i] ?? 0;
    return sum / kept;
  }

  /**
   * Records a frame duration in milliseconds and returns the new DPR if a step change occurred,
   * otherwise `null`.
   */
  recordFrame(frameMs: number): number | null {
    this.window.push(Math.max(0, Math.min(250, Number.isFinite(frameMs) ? frameMs : 16.6)));
    if (this.window.length > WINDOW_FRAMES) this.window.shift();
    if (this.probeAge !== null && ++this.probeAge >= HELD_FRAMES) {
      this.probeAge = null;
      this.recoverAfter = RECOVER_FRAMES;
    }
    if (this.window.length < WINDOW_FRAMES) return null;

    if (this.rollingAvgMs > BUDGET_MS) {
      this.goodStreak = 0;
      if (this.tierIndex >= this.tiers.length - 1) return null;
      if (this.probeAge !== null) {
        this.recoverAfter = Math.min(MAX_RECOVER_FRAMES, this.recoverAfter * 4);
        this.probeAge = null;
      }
      return this.step(1);
    }

    if (this.tierIndex === 0 || ++this.goodStreak < this.recoverAfter) return null;
    this.probeAge = 0;
    return this.step(-1);
  }

  private step(by: 1 | -1): number {
    this.tierIndex += by;
    this.goodStreak = 0;
    this.window.length = 0;
    return this.currentDpr;
  }
}
