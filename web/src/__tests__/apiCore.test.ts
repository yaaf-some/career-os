import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, request } from '@/api/core';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api/core request', () => {
  it('always sends X-CareerOS-Client and JSON content type headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await request<{ ok: boolean }>('/api/tracker', {
      method: 'PATCH',
      body: JSON.stringify({ jobId: 'j1' }),
    });
    expect(res).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers['X-CareerOS-Client']).toBe('web');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-CareerOS-Confirm']).toBeUndefined();
  });

  it('returns undefined on 204 No Content and surfaces ApiError on failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Mail not set up', code: 'MAIL_NOT_CONFIGURED' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(request<void>('/api/jobs/1', { method: 'DELETE' })).resolves.toBeUndefined();
    await expect(request('/api/sync/mail', { method: 'POST' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'MAIL_NOT_CONFIGURED',
      message: 'Mail not set up',
    } satisfies Partial<ApiError>);
  });
});
