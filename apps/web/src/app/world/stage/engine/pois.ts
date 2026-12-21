/**
 * Registry of kit-built points of interest placed in empty parts of the archipelago.
 * Pure TypeScript — zero `three` imports so tests and presets can share it directly.
 */

export type PoiId = 'saltworks-cannery' | 'galewatch-wreck' | 'cindercliff-hamlet';

export type PoiLandmark = {
  id: PoiId;
  name: string;
  story: string;
  x: number;
  z: number;
  radius: number;
  kits: readonly ('bw' | 'mh' | 'lw' | 'ss' | 'ls')[];
};

export const POI_LANDMARKS: readonly PoiLandmark[] = [
  {
    id: 'saltworks-cannery',
    name: 'Saltworks Cannery',
    story:
      'An abandoned fish cannery stranded on rotting pilings over a black shingle shoal. Twin stacks stand cold behind the packing hall, with a hoist crane hanging over an empty pontoon berth.',
    x: 30.5,
    z: -14.5,
    radius: 5.5,
    kits: ['mh', 'bw', 'ls'],
  },
  {
    id: 'galewatch-wreck',
    name: 'Galewatch Wreck',
    story:
      'The old reef watch station abandoned when Last Watch was raised inside the cove. A leaning keeper hut and oil shed cling to wet basalt above a broken ramp and drowned timber stage.',
    x: -33.5,
    z: -13.5,
    radius: 5.5,
    kits: ['lw', 'mh', 'bw', 'ls'],
  },
  {
    id: 'cindercliff-hamlet',
    name: 'Cindercliff Hamlet',
    story:
      'Salt-blackened fishing shacks jammed beneath black cliffs guarding the southern mouth. A crooked turret watches the breakers above masonry retaining walls and a battered landing berth.',
    x: -29.5,
    z: 22.0,
    radius: 5.5,
    kits: ['bw', 'mh', 'ss', 'ls'],
  },
] as const;
