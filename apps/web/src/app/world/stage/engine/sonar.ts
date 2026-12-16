/**
 * Diegetic Bay Pulse / Sonar state (`ADR-049`, `W3d`): emits an expanding concentric bioluminescent
 * wave across the ocean, shoreline cliffs, underwater fish boids, and deep abyssal leviathan.
 *
 * Pure TypeScript — zero `three` imports.
 */

export const SONAR_SPEED = 11.5;
export const SONAR_MAX_RADIUS = 18.0;
export const SONAR_COOLDOWN = 0.45;

export type SonarState = {
  active: boolean;
  originX: number;
  originZ: number;
  radius: number;
  maxRadius: number;
  intensity: number;
  cooldown: number;
};

export function createSonarState(): SonarState {
  return {
    active: false,
    originX: 0,
    originZ: 0,
    radius: 0,
    maxRadius: SONAR_MAX_RADIUS,
    intensity: 0,
    cooldown: 0,
  };
}

/** Triggers a new bay pulse centered at `(x, z)` unless still inside brief cooldown. */
export function triggerSonar(state: SonarState, x: number, z: number, force = false): SonarState {
  if (!force && state.cooldown > 0) return state;
  return {
    active: true,
    originX: x,
    originZ: z,
    radius: 0.4,
    maxRadius: SONAR_MAX_RADIUS,
    intensity: 1,
    cooldown: SONAR_COOLDOWN,
  };
}

/** Advances active sonar pulse radius and intensity fade (`dt` in seconds). */
export function stepSonar(state: SonarState, dt: number): SonarState {
  const clampDt = Math.min(0.05, Math.max(0, dt));
  const cooldown = Math.max(0, state.cooldown - clampDt);
  if (!state.active) {
    return cooldown === state.cooldown ? state : { ...state, cooldown };
  }

  const radius = state.radius + SONAR_SPEED * clampDt;
  if (radius >= state.maxRadius) {
    return {
      ...state,
      active: false,
      radius: 0,
      intensity: 0,
      cooldown,
    };
  }

  const t = radius / state.maxRadius;
  const intensity = Math.max(0, 1 - t * t);
  return {
    ...state,
    radius,
    intensity,
    cooldown,
  };
}
