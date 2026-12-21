/**
 * Thermal-aware Dynamic Resolution Scaling (`DRS`, `ADR-049`, `ADR-050`): starts at
 * `min(devicePixelRatio, 2.0)` for native Retina crispness, steps down `2.0 -> 1.5 -> 1.25 -> 1.0`
 * when the 30-frame rolling frame time exceeds `17.5 ms`, and recovers conservatively after
 * 180 consecutive fast frames (`< 12 ms`).
 *
 * Pure TypeScript — zero `three` imports.
 */

const DRS_LADDER = [2.0, 1.5, 1.25, 1.0] as const;

export class ThermalDrsController {
  private readonly tiers: number[];
  private tierIndex = 0;
  private readonly window: number[] = [];
  private fastStreak = 0;
  private rollingSum = 0;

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

  get rollingAvgMs(): number {
    return this.window.length > 0 ? this.rollingSum / this.window.length : 16.6;
  }

  /**
   * Records a frame duration in milliseconds and returns the new DPR if a step change occurred,
   * otherwise `null`.
   */
  recordFrame(frameMs: number): number | null {
    const ms = Math.max(0, Math.min(250, Number.isFinite(frameMs) ? frameMs : 16.6));
    this.window.push(ms);
    this.rollingSum += ms;
    if (this.window.length > 30) {
      const dropped = this.window.shift() ?? 0;
      this.rollingSum -= dropped;
    }

    if (this.window.length >= 30 && this.rollingAvgMs > 17.5) {
      this.fastStreak = 0;
      if (this.tierIndex < this.tiers.length - 1) {
        this.tierIndex++;
        this.window.length = 0;
        this.rollingSum = 0;
        return this.currentDpr;
      }
      return null;
    }

    if (ms < 12.0 && this.tierIndex > 0) {
      this.fastStreak++;
      if (this.fastStreak >= 180) {
        this.fastStreak = 0;
        this.tierIndex--;
        this.window.length = 0;
        this.rollingSum = 0;
        return this.currentDpr;
      }
    } else {
      this.fastStreak = 0;
    }
    return null;
  }
}
