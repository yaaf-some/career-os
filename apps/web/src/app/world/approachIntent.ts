import type { TownBuildingId } from './scene';
import { type BayBottle, type BayBuoy, CAST_RANGE } from './stage/bay';

type Town = 'settings' | 'content';
type Position = { x: number; z: number };

/** One logical action to complete on approach. A new request supersedes the old one.
 * The scene moves the boat; only the host decides which career UI action can follow.
 * Stable job/application/building identities travel with the request, never mesh or slot IDs.
 */
export type ApproachIntent =
  | { kind: 'cast'; buoy: BayBuoy }
  | { kind: 'bottle'; bottle: BayBottle }
  | { kind: 'building'; id: TownBuildingId; town: Town };

function reached(intent: ApproachIntent, position: Position, town: Town | null): boolean {
  if (intent.kind === 'building') return town === intent.town;
  const target = intent.kind === 'cast' ? intent.buoy : intent.bottle;
  const range = intent.kind === 'cast' ? CAST_RANGE : CAST_RANGE + 0.8;
  return Math.hypot(position.x - target.x, position.z - target.z) <= range;
}

/** Owns the pending-action lifecycle across asynchronous scene telemetry and React commits.
 * Arrival consumes the action before the caller performs side effects; repeated updates cannot
 * replay it. No renderer, UI, network calls, clock or durable career state lives here.
 */
export function createApproachIntent() {
  let current: ApproachIntent | null = null;
  return {
    request(intent: ApproachIntent) {
      current = intent;
    },
    pending(): ApproachIntent | null {
      return current;
    },
    cancel() {
      current = null;
    },
    takeReached(position: Position, town: Town | null): ApproachIntent | null {
      if (!current || !reached(current, position, town)) return null;
      const arrived = current;
      current = null;
      return arrived;
    },
  };
}
