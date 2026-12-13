import { Hono } from 'hono';
import type { AppBindings } from '../env';

/** What Cloudflare knows of where the request came from; only the two fields the sun needs. */
export interface RequestCf {
  latitude?: unknown;
  longitude?: unknown;
}

/**
 * A coarse place for the world's sun: Cloudflare's own reading of the request's location, rounded
 * to a tenth of a degree (about 11 km), which is plenty for a sky and too coarse to find a street.
 * `null` when Cloudflare gives none (local dev, tests); the web then follows the clock. Nothing is
 * stored or logged.
 */
export function coarsePlace(cf: RequestCf | undefined): { lat: number; lon: number } | null {
  const lat = Number(cf?.latitude);
  const lon = Number(cf?.longitude);
  if (cf?.latitude == null || cf?.longitude == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 };
}

export const place = new Hono<AppBindings>().get('/place', (c) => {
  const cf = (c.req.raw as unknown as { cf?: RequestCf }).cf;
  return c.json({ place: coarsePlace(cf) });
});
