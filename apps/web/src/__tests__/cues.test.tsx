/** A one-time hint is shown once for the owner on every device. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, parseHints } from '@/api/api';
import { useHints } from '../app/world/hints';
import { waitingPlaces } from '../app/world/scene';

const none = { reply: false, due: 0, fresh: 0, edge: 0 };

describe('what waits where', () => {
  it('names each place that has something waiting, in words, from counts the world already has', () => {
    expect(waitingPlaces(none)).toEqual({});
    expect(waitingPlaces({ ...none, reply: true }).shore).toBe('a reply is waiting');
    expect(waitingPlaces({ ...none, fresh: 1 }).surface).toBe('1 posting waits on your line');
    expect(waitingPlaces({ ...none, fresh: 3 }).surface).toBe('3 postings wait on your line');
    expect(waitingPlaces({ ...none, due: 2 }).sea).toBe('2 follow-ups are due');
    expect(waitingPlaces({ ...none, edge: 1 }).horizon).toBe('1 bottle has gone quiet');
  });
});

describe('the hints list from the Worker', () => {
  it('reads a JSON list of names and treats anything else as empty', () => {
    expect(parseHints('["swipe","note"]')).toEqual(['swipe', 'note']);
    expect(parseHints('["swipe",1,null]')).toEqual(['swipe']);
    expect(parseHints('{"a":1}')).toEqual([]);
    expect(parseHints('not json')).toEqual([]);
    expect(parseHints(undefined)).toEqual([]);
  });
});

describe('a hint shows once, on every device', () => {
  let client: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    localStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());

  it('waits for the Worker before it shows anything, so another device never flashes a seen hint', async () => {
    vi.spyOn(api, 'hintsShown').mockResolvedValue(['swipe']);
    const { result } = renderHook(() => useHints(), { wrapper });
    expect(result.current.ready).toBe(false);
    expect(result.current.show('note')).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    // Shown on another device already: quiet here, though this browser has never seen it.
    expect(result.current.show('swipe')).toBe(false);
    expect(result.current.show('note')).toBe(true);
  });

  it('saves the whole list to the Worker once, and remembers it in this browser', async () => {
    vi.spyOn(api, 'hintsShown').mockResolvedValue(['swipe']);
    const save = vi.spyOn(api, 'saveHintsShown').mockResolvedValue(['swipe', 'note']);
    const { result } = renderHook(() => useHints(), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.done('note'));
    act(() => result.current.done('note'));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(['swipe', 'note']);
    expect(result.current.show('note')).toBe(false);
    expect(localStorage.getItem('career-os:hints')).toContain('note');
  });

  it('stays quiet in this browser when the Worker cannot be reached, and never throws', async () => {
    vi.spyOn(api, 'hintsShown').mockRejectedValue(new Error('offline'));
    vi.spyOn(api, 'saveHintsShown').mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useHints(), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.show('note')).toBe(true);
    act(() => result.current.done('note'));
    expect(result.current.show('note')).toBe(false);
  });
});
