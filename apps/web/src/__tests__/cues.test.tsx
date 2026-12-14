/** Living cues lead you toward what waits, and a one-time hint is shown once for the owner on every device. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, parseHints } from '@/api/api';
import { useHints } from '../app/world/hints';
import { cuesFrom, type Place, routeLength, stepToward, waitingPlaces } from '../app/world/scene';

const none = { reply: false, due: 0, fresh: 0, edge: 0, under: 0 };

describe('what waits where', () => {
  it('names each place that has something waiting, in words, from counts the world already has', () => {
    expect(waitingPlaces(none)).toEqual({});
    expect(waitingPlaces({ ...none, reply: true }).shore).toBe('a reply is waiting');
    expect(waitingPlaces({ ...none, fresh: 1 }).surface).toBe('1 posting waits on your line');
    expect(waitingPlaces({ ...none, fresh: 3 }).surface).toBe('3 postings wait on your line');
    expect(waitingPlaces({ ...none, due: 2 }).sea).toBe('2 follow-ups are due');
    expect(waitingPlaces({ ...none, edge: 1 }).horizon).toBe('1 bottle has gone quiet');
    expect(waitingPlaces({ ...none, under: 1 }).shallows).toBe('1 posting waits just under your line');
  });
});

describe('the way to a place', () => {
  it('steps along the row or the column, and back to the Surface when it has to change line', () => {
    expect(stepToward('shore', 'horizon')).toBe('surface');
    expect(stepToward('port', 'shore')).toBe('shore');
    expect(stepToward('deep', 'sky')).toBe('shallows');
    expect(stepToward('sky', 'shore')).toBe('surface');
    expect(stepToward('seabed', 'sea')).toBe('deep');
    expect(stepToward('surface', 'surface')).toBe('surface');
  });

  it('counts the places between, through the Surface when it changes line', () => {
    expect(routeLength('surface', 'surface')).toBe(0);
    expect(routeLength('surface', 'sea')).toBe(1);
    expect(routeLength('port', 'horizon')).toBe(4);
    expect(routeLength('sky', 'shore')).toBe(2);
    expect(routeLength('seabed', 'horizon')).toBe(5);
  });
});

describe('the cues', () => {
  it('shows none when nothing waits, and none for the place you are in', () => {
    expect(cuesFrom('surface', {})).toEqual([]);
    expect(cuesFrom('surface', waitingPlaces({ ...none, fresh: 4 }))).toEqual([]);
  });

  it('sends a gull to the Shore, the Surface and Out at sea', () => {
    const w = waitingPlaces({ ...none, reply: true, due: 1 });
    expect(cuesFrom('surface', w)).toEqual([
      { kind: 'gull', to: 'shore', dir: 'left' },
      { kind: 'gull', to: 'sea', dir: 'right' },
    ]);
    expect(cuesFrom('sky', waitingPlaces({ ...none, fresh: 1 }))).toEqual([
      { kind: 'gull', to: 'surface', dir: 'down' },
    ]);
  });

  it('lets flotsam drift toward the Horizon, and hangs the lantern line down to the Shallows', () => {
    expect(cuesFrom('sea', waitingPlaces({ ...none, edge: 1 }))).toEqual([
      { kind: 'flotsam', to: 'horizon', dir: 'right' },
    ]);
    expect(cuesFrom('surface', waitingPlaces({ ...none, under: 2 }))).toEqual([
      { kind: 'lantern', to: 'shallows', dir: 'down' },
    ]);
  });

  it('shows one cue for each way, the nearest first, so no direction is marked twice', () => {
    // From the Shore, both the Surface and the Shallows lie to the right: the nearer one leads.
    const w = waitingPlaces({ ...none, fresh: 1, under: 1 });
    expect(cuesFrom('shore', w)).toEqual([{ kind: 'gull', to: 'surface', dir: 'right' }]);
    // From the Deep, the Shallows and the Surface both lie up.
    expect(cuesFrom('deep', w)).toEqual([{ kind: 'lantern', to: 'shallows', dir: 'up' }]);
  });

  it('points every way to a waiting place from every place, and never at the place you are in', () => {
    const everything = waitingPlaces({ reply: true, due: 1, fresh: 1, edge: 1, under: 1 });
    const places: Place[] = [
      'sky',
      'port',
      'shore',
      'surface',
      'sea',
      'horizon',
      'shallows',
      'deep',
      'seabed',
    ];
    for (const here of places) {
      const cues = cuesFrom(here, everything);
      expect(cues.some((c) => c.to === here)).toBe(false);
      expect(new Set(cues.map((c) => c.dir)).size).toBe(cues.length);
      expect(cues.length).toBeGreaterThan(0);
    }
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
