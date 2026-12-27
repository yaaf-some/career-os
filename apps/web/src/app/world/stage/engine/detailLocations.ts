import watch from '../models/lastwatch-layout.json';
import sunken from '../models/sunken-layout.json';
import type { KitPlacement } from './glbKit';
import type { SceneAssetId } from './sceneAssetPool';

export type DetailPlacement = KitPlacement & { far: string | null };
/** Stable existing world IDs, exact authored kit/layout, placement and appearance. Content edits
 * can add a definition without adding another renderer branch or default expanded geography. */
export type DetailLocation = {
  id: string;
  asset: SceneAssetId;
  islandId: string;
  yaw: number;
  scale: number;
  appearance: 'coral' | 'lit' | 'plain';
  beacon: boolean;
  triangleBudget: number;
  pieces: readonly DetailPlacement[];
};
export const SUNKEN_LOCATION = {
  id: 'sunken-sun',
  asset: 'sunken',
  islandId: 'stack-e',
  yaw: -Math.PI / 2,
  scale: 0.9,
  appearance: 'coral',
  beacon: false,
  triangleBudget: 7000,
  pieces: sunken.pieces,
} satisfies DetailLocation;
export const WATCH_LOCATION = {
  id: 'last-watch',
  asset: 'lastwatch',
  islandId: 'bell-rise',
  yaw: 0,
  scale: 1,
  appearance: 'lit',
  beacon: true,
  triangleBudget: 8000,
  pieces: watch.pieces,
} satisfies DetailLocation;
export const DETAIL_LOCATIONS: readonly DetailLocation[] = [SUNKEN_LOCATION, WATCH_LOCATION];
