/**
 * Single source of truth for WaterLine feel/physics tuning and deterministic `?lookdev=` presets.
 *
 * Tuned live on real iOS Safari via `?debug` (with "Copy Preset JSON"), then committed here so
 * both local and cloud sessions share identical movement feel, ocean energy, and camera shots.
 *
 * Pure TypeScript — zero `three` imports.
 */

import { CONTENT_TOWN, SETTINGS_TOWN } from './sdf';

export type BoatTuning = {
  /** Maximum cruising speed in world units/sec. */
  topSpeed: number;
  /** Throttle acceleration responsiveness (lower = heavier inertia). */
  accel: number;
  /** Exponential water drag when coasting (lower = longer, heavier glide). */
  drag: number;
  /** Yaw turn rate multiplier (lower = wider, heavier turning arc). */
  turnRate: number;
  /** Roll bank multiplier when turning. */
  bankAmount: number;
  /** Wave pitch/roll damping rate. */
  tiltDamp: number;
};

export type OceanTuning = {
  /** Multiplier on wave elevation amplitude. */
  waveScale: number;
  /** Additional swell amplification from storm/weather (0..3). */
  swellBoost: number;
  /** Multiplier on atmospheric horizon fog density. */
  fogScale: number;
};

export type WorldTuning = {
  boat: BoatTuning;
  ocean: OceanTuning;
};

export const DEFAULT_WORLD_TUNING: WorldTuning = {
  boat: {
    topSpeed: 3.6,
    accel: 2.0,
    drag: 1.05,
    turnRate: 2.75,
    bankAmount: 0.34,
    tiltDamp: 5.8,
  },
  ocean: {
    waveScale: 1.0,
    swellBoost: 1.45,
    fogScale: 1.0,
  },
};

export type LookdevPresetId =
  | 'cove-night'
  | 'cove-day'
  | 'cove-dusk'
  | 'harbour'
  | 'bellwatch-dusk'
  | 'millhaven-day'
  | 'sunken-dusk'
  | 'sunken-outside-dusk'
  | 'sunken-approach-dusk'
  | 'netters-camp'
  | 'lastwatch-dusk'
  | 'drift-jetty'
  | 'bell-marsh'
  | 'storm'
  | 'drift-jetty-day'
  | 'drift-jetty-night'
  | 'drift-jetty-storm'
  | 'bell-marsh-day'
  | 'bell-marsh-night'
  | 'bell-marsh-storm'
  | 'bellwatch-day'
  | 'lastwatch-day'
  | 'sunken-day'
  | 'saltworks-cannery-day'
  | 'saltworks-cannery-dusk'
  | 'galewatch-wreck-day'
  | 'galewatch-wreck-dusk'
  | 'cindercliff-hamlet-day'
  | 'cindercliff-hamlet-dusk'
  | 'boat-closeup';

export type LookdevPreset = {
  id: LookdevPresetId;
  label: string;
  boatX: number;
  boatZ: number;
  boatYaw: number;
  orbitYaw: number;
  orbitPitch: number;
  dayMix: number;
  swell: number;
  starry: boolean;
  defaultTimeSec: number;
  camDistScale?: number;
};

export const LOOKDEV_PRESETS: readonly LookdevPreset[] = [
  {
    id: 'cove-night',
    label: 'Cove Night',
    boatX: 0.3,
    boatZ: 1.5,
    boatYaw: -0.35,
    orbitYaw: 0,
    orbitPitch: 0.22,
    dayMix: 0,
    swell: 0.15,
    starry: true,
    defaultTimeSec: 12,
  },
  {
    id: 'cove-day',
    label: 'Cove Day',
    boatX: 0.3,
    boatZ: 1.5,
    boatYaw: -0.35,
    orbitYaw: 0,
    orbitPitch: 0.22,
    dayMix: 1,
    swell: 0.1,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'cove-dusk',
    label: 'Cove Dusk',
    boatX: 0.6,
    boatZ: 2.1,
    boatYaw: -0.45,
    orbitYaw: 0,
    orbitPitch: 0.22,
    dayMix: 0.34,
    swell: 0.28,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'harbour',
    label: 'Bellwatch',
    boatX: SETTINGS_TOWN.dockX,
    boatZ: SETTINGS_TOWN.dockZ + 2,
    boatYaw: 0.72,
    orbitYaw: -0.28,
    orbitPitch: 0.44,
    dayMix: 0.08,
    swell: 0.1,
    starry: true,
    defaultTimeSec: 12,
  },
  {
    id: 'bellwatch-dusk',
    label: 'Bellwatch Dusk',
    boatX: -14.4,
    boatZ: -20.5,
    boatYaw: 0.72,
    orbitYaw: -0.62,
    orbitPitch: 0.39,
    dayMix: 0.34,
    swell: 0.12,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'millhaven-day',
    label: 'Millhaven Day',
    boatX: CONTENT_TOWN.x + 1,
    boatZ: CONTENT_TOWN.z + 10.5,
    boatYaw: Math.PI,
    orbitYaw: 0,
    orbitPitch: 0.3,
    dayMix: 0.72,
    swell: 0.1,
    starry: false,
    defaultTimeSec: 12,
    camDistScale: 1.15,
  },
  {
    id: 'storm',
    label: 'Storm',
    boatX: 14.5,
    boatZ: 10.5,
    boatYaw: -0.2,
    orbitYaw: -0.14,
    orbitPitch: 0.52,
    dayMix: 0.22,
    swell: 1,
    starry: false,
    defaultTimeSec: 24,
  },
  {
    id: 'sunken-dusk',
    label: 'Sunken Sun Dusk',
    boatX: 20,
    boatZ: 9,
    boatYaw: Math.PI / 2,
    orbitYaw: Math.atan2(-12, 1),
    orbitPitch: 0.26,
    dayMix: 0.3,
    swell: 0.2,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'sunken-outside-dusk',
    label: 'Sunken Sun From Outside',
    boatX: -2,
    boatZ: 9,
    boatYaw: Math.PI / 2,
    orbitYaw: Math.atan2(-12, 1),
    orbitPitch: 0.26,
    dayMix: 0.3,
    swell: 0.2,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'sunken-approach-dusk',
    label: 'Sunken Sun Approach',
    boatX: 11,
    boatZ: 9,
    boatYaw: Math.PI / 2,
    orbitYaw: Math.atan2(-12, 1),
    orbitPitch: 0.26,
    dayMix: 0.3,
    swell: 0.2,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'netters-camp',
    label: "Netters' Camp",
    boatX: -12,
    boatZ: 5,
    boatYaw: -Math.PI / 2,
    orbitYaw: Math.atan2(12, 1),
    orbitPitch: 0.26,
    dayMix: 0.6,
    swell: 0.2,
    starry: false,
    defaultTimeSec: 14,
  },
  {
    id: 'lastwatch-dusk',
    label: 'Last Watch Dusk',
    boatX: -11,
    boatZ: -19,
    boatYaw: -0.2,
    orbitYaw: 0.1,
    orbitPitch: 0.3,
    dayMix: 0.3,
    swell: 0.2,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'drift-jetty',
    label: 'Drift Jetty',
    boatX: 9,
    boatZ: 15,
    boatYaw: (3 * Math.PI) / 4,
    orbitYaw: -2.36,
    orbitPitch: 0.28,
    dayMix: 0.5,
    swell: 0.2,
    starry: false,
    defaultTimeSec: 16,
  },
  {
    id: 'bell-marsh',
    label: 'Bell Marsh',
    boatX: -16,
    boatZ: 12,
    boatYaw: -1.25,
    orbitYaw: 1.25,
    orbitPitch: 0.3,
    dayMix: 0.5,
    swell: 0.15,
    starry: false,
    defaultTimeSec: 16,
  },
  {
    id: 'drift-jetty-day',
    label: 'Drift Jetty Day',
    boatX: 9,
    boatZ: 15,
    boatYaw: (3 * Math.PI) / 4,
    orbitYaw: -2.36,
    orbitPitch: 0.28,
    dayMix: 1,
    swell: 0.1,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'drift-jetty-night',
    label: 'Drift Jetty Night',
    boatX: 9,
    boatZ: 15,
    boatYaw: (3 * Math.PI) / 4,
    orbitYaw: -2.36,
    orbitPitch: 0.28,
    dayMix: 0,
    swell: 0.15,
    starry: true,
    defaultTimeSec: 12,
  },
  {
    id: 'drift-jetty-storm',
    label: 'Drift Jetty Storm',
    boatX: 9,
    boatZ: 15,
    boatYaw: (3 * Math.PI) / 4,
    orbitYaw: -2.36,
    orbitPitch: 0.28,
    dayMix: 0.22,
    swell: 1,
    starry: false,
    defaultTimeSec: 24,
  },
  {
    id: 'bell-marsh-day',
    label: 'Bell Marsh Day',
    boatX: -16,
    boatZ: 12,
    boatYaw: -1.25,
    orbitYaw: 1.25,
    orbitPitch: 0.3,
    dayMix: 1,
    swell: 0.1,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'bell-marsh-night',
    label: 'Bell Marsh Night',
    boatX: -16,
    boatZ: 12,
    boatYaw: -1.25,
    orbitYaw: 1.25,
    orbitPitch: 0.3,
    dayMix: 0,
    swell: 0.15,
    starry: true,
    defaultTimeSec: 12,
  },
  {
    id: 'bell-marsh-storm',
    label: 'Bell Marsh Storm',
    boatX: -16,
    boatZ: 12,
    boatYaw: -1.25,
    orbitYaw: 1.25,
    orbitPitch: 0.3,
    dayMix: 0.22,
    swell: 1,
    starry: false,
    defaultTimeSec: 24,
  },
  {
    id: 'bellwatch-day',
    label: 'Bellwatch Day',
    boatX: -14.4,
    boatZ: -20.5,
    boatYaw: 0.72,
    orbitYaw: -0.62,
    orbitPitch: 0.39,
    dayMix: 1,
    swell: 0.1,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'lastwatch-day',
    label: 'Last Watch Day',
    boatX: -11,
    boatZ: -19,
    boatYaw: -0.2,
    orbitYaw: 0.1,
    orbitPitch: 0.3,
    dayMix: 1,
    swell: 0.1,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'sunken-day',
    label: 'Sunken Sun Day',
    boatX: 20,
    boatZ: 9,
    boatYaw: Math.PI / 2,
    orbitYaw: Math.atan2(-12, 1),
    orbitPitch: 0.26,
    dayMix: 1,
    swell: 0.1,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'saltworks-cannery-day',
    label: 'Saltworks Cannery Day',
    boatX: 22.0,
    boatZ: -10.5,
    boatYaw: Math.atan2(8.5, -4.0),
    orbitYaw: Math.atan2(-8.5, 4.0),
    orbitPitch: 0.26,
    dayMix: 1,
    swell: 0.12,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'saltworks-cannery-dusk',
    label: 'Saltworks Cannery Dusk',
    boatX: 22.0,
    boatZ: -10.5,
    boatYaw: Math.atan2(8.5, -4.0),
    orbitYaw: Math.atan2(-8.5, 4.0),
    orbitPitch: 0.26,
    dayMix: 0.3,
    swell: 0.22,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'galewatch-wreck-day',
    label: 'Galewatch Wreck Day',
    boatX: -25.0,
    boatZ: -10.0,
    boatYaw: Math.atan2(-8.5, -3.5),
    orbitYaw: Math.atan2(8.5, 3.5),
    orbitPitch: 0.26,
    dayMix: 1,
    swell: 0.12,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'galewatch-wreck-dusk',
    label: 'Galewatch Wreck Dusk',
    boatX: -25.0,
    boatZ: -10.0,
    boatYaw: Math.atan2(-8.5, -3.5),
    orbitYaw: Math.atan2(8.5, 3.5),
    orbitPitch: 0.26,
    dayMix: 0.3,
    swell: 0.22,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'cindercliff-hamlet-day',
    label: 'Cindercliff Hamlet Day',
    boatX: -21.0,
    boatZ: 17.5,
    boatYaw: Math.atan2(-8.5, 4.5),
    orbitYaw: Math.atan2(8.5, -4.5),
    orbitPitch: 0.26,
    dayMix: 1,
    swell: 0.12,
    starry: false,
    defaultTimeSec: 12,
  },
  {
    id: 'cindercliff-hamlet-dusk',
    label: 'Cindercliff Hamlet Dusk',
    boatX: -21.0,
    boatZ: 17.5,
    boatYaw: Math.atan2(-8.5, 4.5),
    orbitYaw: Math.atan2(8.5, -4.5),
    orbitPitch: 0.26,
    dayMix: 0.3,
    swell: 0.22,
    starry: false,
    defaultTimeSec: 18,
  },
  {
    id: 'boat-closeup',
    label: 'Boat Close-up',
    boatX: 0.3,
    boatZ: 1.5,
    boatYaw: -0.42,
    orbitYaw: -0.35,
    orbitPitch: 0.3,
    dayMix: 0.58,
    swell: 0.16,
    starry: false,
    defaultTimeSec: 12,
    camDistScale: 0.32,
  },
] as const;

export type LookdevConfig = {
  preset: LookdevPreset;
  timeSec: number;
  hideHud: boolean;
  /** Run the real render loop (device timing) instead of one frozen frame. */
  live: boolean;
  /** Device timing only: fixed render scale (DRS off) so frame time is GPU-bound, or null. */
  scale: number | null;
  /** Device timing only: `fog=0` draws without scene fog to measure what fog costs. */
  fogOff: boolean;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function getLookdevPreset(id: string | null | undefined): LookdevPreset | null {
  if (!id) return null;
  const key = id.trim().toLowerCase();
  return LOOKDEV_PRESETS.find((p) => p.id === key) ?? null;
}

/**
 * Parses `?lookdev=<preset>&t=<seconds>&hud=1` for deterministic local/cloud visual captures.
 * Returns `null` when `?lookdev` is absent.
 */
export function parseLookdevParams(search: string): LookdevConfig | null {
  const params = new URLSearchParams(search);
  if (!params.has('lookdev')) return null;
  const rawId = params.get('lookdev');
  const preset = getLookdevPreset(rawId) ?? LOOKDEV_PRESETS[0];
  const rawT = params.get('t');
  const parsedT = rawT !== null && rawT !== '' ? Number(rawT) : Number.NaN;
  const timeSec = Number.isFinite(parsedT) && parsedT >= 0 ? parsedT : preset.defaultTimeSec;
  const hideHud = params.get('hud') !== '1';
  // `?live=1` keeps the preset's camera and boat but runs the real render loop, so a device can be
  // timed (frozen look-dev frames never loop). `day` and `swell` (0..1) override the preset's light
  // and sea, e.g. `day=0.22&swell=1` for the storm grade at any place.
  const live = params.get('live') === '1';
  const num01 = (key: string): number | null => {
    const raw = params.get(key);
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? clamp(n, 0, 1) : null;
  };
  const day = num01('day');
  const sea = num01('swell');
  const tuned =
    day === null && sea === null
      ? preset
      : { ...preset, dayMix: day ?? preset.dayMix, swell: sea ?? preset.swell };
  const rawScale = Number(params.get('scale'));
  const scale = live && Number.isFinite(rawScale) && rawScale >= 1 ? clamp(rawScale, 1, 3) : null;
  const fogOff = live && params.get('fog') === '0';
  return { preset: tuned, timeSec, hideHud, live, scale, fogOff };
}

/**
 * One-tab device timing: `?lookdev=a&live=1&queue=b,c` times `a`, then the page replaces itself with
 * `?lookdev=b&live=1&queue=c` (every other param carried over), so a whole run never opens a second
 * tab. Returns the next search string, or null when the queue is empty or the page is not live.
 */
export function nextQueueSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get('live') !== '1') return null;
  const rest = (params.get('queue') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '' && Boolean(getLookdevPreset(id)));
  const next = rest.shift();
  if (next === undefined) return null;
  params.set('lookdev', next);
  if (rest.length > 0) params.set('queue', rest.join(','));
  else params.delete('queue');
  return `?${params.toString()}`;
}

export type WorldTuningPatch = {
  boat?: Partial<BoatTuning>;
  ocean?: Partial<OceanTuning>;
};

export function mergeWorldTuning(base: WorldTuning, patch: WorldTuningPatch): WorldTuning {
  const b = patch.boat ?? {};
  const o = patch.ocean ?? {};
  return {
    boat: {
      topSpeed: clamp(b.topSpeed ?? base.boat.topSpeed, 1.0, 8.0),
      accel: clamp(b.accel ?? base.boat.accel, 0.5, 10.0),
      drag: clamp(b.drag ?? base.boat.drag, 0.3, 8.0),
      turnRate: clamp(b.turnRate ?? base.boat.turnRate, 0.8, 10.0),
      bankAmount: clamp(b.bankAmount ?? base.boat.bankAmount, 0, 0.8),
      tiltDamp: clamp(b.tiltDamp ?? base.boat.tiltDamp, 1.5, 16.0),
    },
    ocean: {
      waveScale: clamp(o.waveScale ?? base.ocean.waveScale, 0.2, 2.5),
      swellBoost: clamp(o.swellBoost ?? base.ocean.swellBoost, 0, 3.0),
      fogScale: clamp(o.fogScale ?? base.ocean.fogScale, 0.2, 2.5),
    },
  };
}
