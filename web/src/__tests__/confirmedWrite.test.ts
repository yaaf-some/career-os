import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmedWrite, newIdempotencyKey, request } from '@/api/core';

// EVO-2: every request carries the client header the server needs on writes.
describe('request', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the client header and keeps caller headers', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await request('/api/x', confirmedWrite({ method: 'POST', body: '{}' }));
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    const headers = init.headers as Record<string, string>;
    expect(headers['X-CareerOS-Client']).toBe('web');
    expect(headers['X-CareerOS-Confirm']).toBe('true');
  });
});

// JOB-16: Google writes carry the confirm header and a fresh key per confirm.
describe('confirmedWrite', () => {
  it('adds the confirm header and a new idempotency key each time', () => {
    const first = confirmedWrite({ method: 'POST', body: '{}' });
    const second = confirmedWrite({ method: 'POST', body: '{}' });
    const h1 = first.headers as Record<string, string>;
    const h2 = second.headers as Record<string, string>;
    expect(first.method).toBe('POST');
    expect(first.body).toBe('{}');
    expect(h1['X-CareerOS-Confirm']).toBe('true');
    expect(h1['Idempotency-Key']).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
    expect(h1['Idempotency-Key']).not.toBe(h2['Idempotency-Key']);
  });

  it('keeps headers already set', () => {
    const init = confirmedWrite({ headers: { 'X-Extra': '1' } });
    expect((init.headers as Record<string, string>)['X-Extra']).toBe('1');
  });

  it('reuses the key a dialog made', () => {
    const key = newIdempotencyKey();
    const a = confirmedWrite({ method: 'POST' }, key).headers as Record<string, string>;
    const b = confirmedWrite({ method: 'POST' }, key).headers as Record<string, string>;
    expect(a['Idempotency-Key']).toBe(key);
    expect(b['Idempotency-Key']).toBe(key);
  });
});
