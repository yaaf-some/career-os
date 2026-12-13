import { describe, expect, it } from 'vitest';
import { coarsePlace } from '../src/routes/place';
import { makeClient } from './api-helpers';

describe('coarsePlace', () => {
  it('rounds Cloudflare coordinates (strings or numbers) to a tenth of a degree', () => {
    expect(coarsePlace({ latitude: '32.08088', longitude: '34.78057' })).toEqual({ lat: 32.1, lon: 34.8 });
    expect(coarsePlace({ latitude: -33.8688, longitude: 151.2093 })).toEqual({ lat: -33.9, lon: 151.2 });
  });

  it('is null when Cloudflare gives no usable location', () => {
    expect(coarsePlace(undefined)).toBeNull();
    expect(coarsePlace({})).toBeNull();
    expect(coarsePlace({ latitude: 'x', longitude: '10' })).toBeNull();
    expect(coarsePlace({ latitude: 95, longitude: 10 })).toBeNull();
    expect(coarsePlace({ latitude: null, longitude: null })).toBeNull();
  });
});

describe('GET /api/place', () => {
  it('answers with no place outside Cloudflare, so the web follows the clock', async () => {
    const c = await makeClient();
    const { status, json } = await c.get('/api/place');
    expect(status).toBe(200);
    expect(json).toEqual({ place: null });
  });
});
