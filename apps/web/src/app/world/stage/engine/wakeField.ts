import type { BoatState } from './boatController';
import type { SonarState } from './sonar';

/**
 * Lightweight 30 Hz CPU fallback wake + sonar interaction grid (`64x64`, >= 4x4 block-aligned)
 * used on WebGL 2 devices where WebGPU `StorageTexture` compute is unavailable (`ADR-049`, `W3d`).
 *
 * Channel R = hull V-wake & prop wash (`0..255`), Channel G = active sonar ring (`0..255`).
 * Pure TypeScript — zero `three` imports.
 */

export const WAKE_WORLD_SIZE = 32;
export const FALLBACK_WAKE_RES = 64;
// Foam is a light, short-lived tracer of the hull's two diverging shoulders.
// Keep the coarse CPU grid's diffusion in world units comparable to the GPU grid.
export const WAKE_DECAY = 2.1;
export const WAKE_CPU_DIFFUSION = 0.045;
export const WAKE_GPU_DIFFUSION = 0.18;
export const WAKE_STERN_RADIUS = 0.55;
export const WAKE_STERN_STRENGTH = 0.13;
export const WAKE_ARM_WIDTH = 0.32;
export const WAKE_ARM_STRENGTH = 0.76;
export const WAKE_ARM_START = 0.55;

export class CpuWakeField {
  readonly size = FALLBACK_WAKE_RES;
  readonly data: Uint8Array;
  private prev: Uint8Array;
  originX = 0;
  originZ = 0;

  constructor(initialX = 0, initialZ = 0) {
    const n = this.size * this.size * 4;
    this.data = new Uint8Array(n);
    this.prev = new Uint8Array(n);
    this.originX = initialX;
    this.originZ = initialZ;
  }

  step(boat: BoatState, sonar: SonarState, dt: number): void {
    const N = this.size;
    const cellSize = WAKE_WORLD_SIZE / N;
    const shiftX = Math.round((boat.x - this.originX) / cellSize);
    const shiftZ = Math.round((boat.z - this.originZ) / cellSize);
    this.originX += shiftX * cellSize;
    this.originZ += shiftZ * cellSize;

    // Swap buffers
    const tmp = this.prev;
    this.prev = this.data as unknown as Uint8Array;
    (this as { data: Uint8Array }).data = tmp;

    const decayR = Math.exp(-dt * WAKE_DECAY);
    const decayG = Math.exp(-dt * 4.2);

    const cosY = boat.speed > 0 ? boat.vx / boat.speed : 0;
    const sinY = boat.speed > 0 ? -boat.vz / boat.speed : 0;
    const sternX = boat.x - cosY * 0.65;
    const sternZ = boat.z + sinY * 0.65;
    // Port & starboard V-wake emitters slightly aft of midship
    const wakeAmp = Math.min(1, boat.speed / 3.8);

    const dst = this.data;
    const src = this.prev;

    for (let j = 0; j < N; j++) {
      const sj = j + shiftZ;
      const wz = this.originZ + ((j + 0.5) / N - 0.5) * WAKE_WORLD_SIZE;
      for (let i = 0; i < N; i++) {
        const si = i + shiftX;
        const wx = this.originX + ((i + 0.5) / N - 0.5) * WAKE_WORLD_SIZE;
        const idx = (j * N + i) * 4;

        let r = 0;
        let g = 0;
        if (si >= 1 && si < N - 1 && sj >= 1 && sj < N - 1) {
          const sIdx = (sj * N + si) * 4;
          const lapR = (src[sIdx - 4] + src[sIdx + 4] + src[sIdx - N * 4] + src[sIdx + N * 4]) * 0.25;
          r = (src[sIdx] * (1 - WAKE_CPU_DIFFUSION) + lapR * WAKE_CPU_DIFFUSION) * decayR;
          g = src[sIdx + 1] * decayG;
        }

        // Stamp stern prop wash + port/starboard V-wake lobes
        if (wakeAmp > 0.08) {
          const dStern = Math.hypot(wx - sternX, wz - sternZ);
          if (dStern < WAKE_STERN_RADIUS) {
            r = Math.max(r, (1 - dStern / WAKE_STERN_RADIUS) * 255 * WAKE_STERN_STRENGTH * wakeAmp);
          }
          const lx = wx - boat.x;
          const lz = wz - boat.z;
          const along = lx * cosY - lz * sinY;
          const side = Math.abs(lx * sinY + lz * cosY);
          if (along < 0.2 && along > -2.4) {
            const vTarget = WAKE_ARM_START + Math.abs(along) * 0.42;
            const vBand = Math.max(0, 1 - Math.abs(side - vTarget) / WAKE_ARM_WIDTH);
            r = Math.max(r, vBand * 255 * WAKE_ARM_STRENGTH * wakeAmp * (1 - Math.abs(along) / 2.6));
          }
        }

        // Stamp expanding bioluminescent sonar pulse ring
        if (sonar.active && sonar.intensity > 0.02) {
          const dSonar = Math.hypot(wx - sonar.originX, wz - sonar.originZ);
          const ring = Math.max(0, 1 - Math.abs(dSonar - sonar.radius) / 0.9);
          if (ring > 0) {
            g = Math.max(g, ring * 255 * sonar.intensity);
          }
        }

        dst[idx] = Math.min(255, r | 0);
        dst[idx + 1] = Math.min(255, g | 0);
        dst[idx + 2] = 0;
        dst[idx + 3] = 255;
      }
    }
  }
}
