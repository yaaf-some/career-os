/** The API layer: the client header, the error shape, and no demo data in a live build. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/api';
import { DEMO_TRACKER } from '@/api/demo';
import { ApiError, clientFetch } from '@/api/request';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const respond = (body: unknown, status = 200) =>
  vi.fn(
    async () =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );

describe('clientFetch', () => {
  it('sends the client header the Worker requires on writes', async () => {
    const fetch = respond({ ok: true });
    vi.stubGlobal('fetch', fetch);
    await clientFetch('/api/triage/1', { method: 'POST', body: '{}' });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(new Headers(init.headers).get('X-CareerOS-Client')).toBe('web');
  });

  it('keeps the headers a typed call sends and still adds the client header', async () => {
    const fetch = respond({ entries: [] });
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    const tracker = await api.tracker();
    expect(tracker).toEqual({ entries: [] });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe('/api/tracker');
    expect(new Headers(init.headers).get('X-CareerOS-Client')).toBe('web');
  });

  it('turns the Worker error body into an ApiError', async () => {
    vi.stubGlobal('fetch', respond({ error: 'not found', code: 'NOT_FOUND' }, 404));
    await expect(clientFetch('/api/nope')).rejects.toMatchObject({
      message: 'not found',
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('says plainly when the network is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Load failed'))),
    );
    const err = await clientFetch('/api/today').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('NETWORK_ERROR');
  });
});

describe('demo data', () => {
  it('is never shown by a live build, even when the API fails', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    vi.stubGlobal('fetch', respond({ error: 'unavailable' }, 503));
    await expect(api.tracker()).rejects.toBeInstanceOf(ApiError);
  });

  it('fails a typed call the same way, with the Worker code kept', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    vi.stubGlobal('fetch', respond({ error: 'the tracker is not available', code: 'INVALID_REQUEST' }, 400));
    await expect(api.tracker()).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_REQUEST',
    });
  });

  it('shows no demo data for You when a live build fails', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'false');
    vi.stubGlobal('fetch', respond({ error: 'unavailable' }, 503));
    await expect(api.policy()).rejects.toBeInstanceOf(ApiError);
    await expect(api.usage()).rejects.toBeInstanceOf(ApiError);
    await expect(api.scanNow()).rejects.toBeInstanceOf(ApiError);
  });

  it('answers the You controls in a demo build without calling the API', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await api.policy()).policies.every((p) => !p.enabled)).toBe(true);
    expect((await api.scanNow()).queued).toBe(0);
    expect((await api.runExtraction()).processed).toBe(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers a demo build without calling the API', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await api.tracker()).toBe(DEMO_TRACKER);
    expect(fetch).not.toHaveBeenCalled();
  });
});
