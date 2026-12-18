import type { BoatState } from './boatController';
import type { SonarState } from './sonar';

/**
 * Lightweight 30 Hz CPU fallback wake + sonar interaction grid (`64x64`, >= 4x4 block-aligned)
 * used on WebGL 2 devices where WebGPU `StorageTexture` compute is unavailable (`ADR-049`, `W3d`).
 *
 * R stores fading prop wash, G stores sonar and B stores spreading bow waves.
 * Pure TypeScript — zero `three` imports.
 */

export const WAKE_WORLD_SIZE = 32;
export const FALLBACK_WAKE_RES = 64;
export const PARTING = { lead: 0.75, radius: 2.35, recovery: 1.14 };

// Emit in world space. Once a crest leaves the bow it spreads along its
// original normal, even if the skipper turns back across the same patch.
export class BowTrail {
  readonly crests = Array.from({ length: 18 }, () => ({
    x: 0,
    z: 0,
    nx: 0,
    nz: 0,
    age: 2,
    energy: 0,
    dx: 0,
    dz: 0,
    strength: 0,
  }));
  private next = 0;
  private elapsed = 0.1;

  step(boat: BoatState, dt: number) {
    this.elapsed += dt;
    if (boat.speed > 0.3 && this.elapsed >= 0.0999) {
      this.elapsed = 0;
      const crest = this.crests[this.next];
      this.next = (this.next + 1) % this.crests.length;
      crest.nx = Math.sin(boat.yaw);
      crest.nz = Math.cos(boat.yaw);
      crest.x = boat.x + 0.22 * crest.nz;
      crest.z = boat.z - 0.22 * crest.nx;
      crest.age = -dt;
      crest.energy = Math.min(1, boat.speed / 3.8);
    }
    for (const crest of this.crests) {
      crest.age += dt;
      const spread = 0.34 + crest.age * (0.66 + 0.34 * crest.energy);
      crest.dx = crest.nx * spread;
      crest.dz = crest.nz * spread;
      crest.strength = crest.energy * Math.max(0, 1 - crest.age / 1.8);
    }
  }
}

export const CREST_RADIUS = 0.54;

export class CpuWakeField {
  private trail = new BowTrail();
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
    this.trail.step(boat, dt);
    const cellSize = WAKE_WORLD_SIZE / N;
    const shiftX = Math.round((boat.x - this.originX) / cellSize);
    const shiftZ = Math.round((boat.z - this.originZ) / cellSize);
    this.originX += shiftX * cellSize;
    this.originZ += shiftZ * cellSize;

    // Swap buffers
    const tmp = this.prev;
    this.prev = this.data as unknown as Uint8Array;
    (this as { data: Uint8Array }).data = tmp;

    const decayR = Math.exp(-dt * 0.69);
    const decayG = Math.exp(-dt * 4.2);
    const recovery = Math.exp(-dt * PARTING.recovery);

    const cosY = Math.cos(boat.yaw);
    const sinY = Math.sin(boat.yaw);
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
        let parting = 0;
        let g = 0;
        if (si >= 1 && si < N - 1 && sj >= 1 && sj < N - 1) {
          const sIdx = (sj * N + si) * 4;
          const lapR = (src[sIdx - 4] + src[sIdx + 4] + src[sIdx - N * 4] + src[sIdx + N * 4]) * 0.25;
          r = (src[sIdx] * 0.94 + lapR * 0.06) * decayR;
          g = src[sIdx + 1] * decayG;
          parting = src[sIdx + 3] * recovery;
        }

        // Stamp stern prop wash and pressure at the bow.
        if (wakeAmp > 0.08) {
          const dStern = Math.hypot(wx - sternX, wz - sternZ);
          if (dStern < 0.85) {
            r = Math.max(r, (1 - dStern / 0.85) * 235 * wakeAmp);
          }
          const lx = wx - boat.x;
          const lz = wz - boat.z;
          const along = lx * cosY - lz * sinY;
          const d2 = lx * lx + lz * lz - 2 * along * PARTING.lead + PARTING.lead ** 2;
          const pressure = Math.max(0, 1 - d2 / PARTING.radius ** 2);
          parting = Math.max(parting, 255 * pressure * pressure * Math.min(1, wakeAmp * 2.7));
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
        dst[idx + 3] = Math.min(255, parting);
      }
    }
    // Only visit the few texels under each expanding pair.
    for (const c of this.trail.crests) {
      if (!c.strength) continue;
      for (const side of [-1, 1]) {
        const x = (c.x + side * c.dx - this.originX) / cellSize + N / 2 - 0.5;
        const z = (c.z + side * c.dz - this.originZ) / cellSize + N / 2 - 0.5;
        const radius = CREST_RADIUS / cellSize;
        for (let j = Math.max(0, Math.ceil(z - radius)); j <= Math.min(N - 1, z + radius); j++) {
          for (let i = Math.max(0, Math.ceil(x - radius)); i <= Math.min(N - 1, x + radius); i++) {
            const weight = 1 - ((x - i) ** 2 + (z - j) ** 2) / (radius * radius);
            const idx = (j * N + i) * 4 + 2;
            dst[idx] = Math.max(dst[idx], weight * c.strength * 255);
          }
        }
      }
    }
  }
}
