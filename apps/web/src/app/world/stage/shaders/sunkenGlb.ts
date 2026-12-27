// Sunken Sun: existing authored content uses the generic detail-location loader.
import { SUNKEN_LOCATION } from '../engine/detailLocations';
import type { SceneAssetPool } from '../engine/sceneAssetPool';
import { buildDetailLocation, loadDetailLocation } from './landmarks';

export const SUNKEN_SITE = SUNKEN_LOCATION;
export function loadSunken(pool?: SceneAssetPool) {
  return loadDetailLocation(SUNKEN_LOCATION, pool);
}
export function buildSunken(bytes: Uint8Array) {
  return buildDetailLocation(bytes, SUNKEN_LOCATION);
}
