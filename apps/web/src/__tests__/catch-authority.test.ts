import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import type { CatchBox } from '@/api/api';
import {
  catchAuthority,
  catchRefreshCount,
  confirmedCatch,
  ownsCatchAuthority,
} from '@/app/world/catchAuthority';

const BOX = ['catch-box'];
const TRACKER = ['tracker'];
const empty: CatchBox = { ids: [], catches: [] };

it('historical mutation authority expires on any newer query-state transition, even structural sharing', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(BOX, empty);
  const original = client.getQueryData(BOX);
  const same = catchAuthority(client);
  expect(ownsCatchAuthority(client, same)).toBe(true);
  await client.fetchQuery({ queryKey: BOX, queryFn: async () => ({ ids: [], catches: [] }), staleTime: 0 });
  expect(client.getQueryData(BOX)).toBe(original);
  expect(ownsCatchAuthority(client, same)).toBe(false);
  const beforeFetch = catchAuthority(client);
  let release = (_: CatchBox) => {};
  const pending = client.fetchQuery({
    queryKey: BOX,
    queryFn: () =>
      new Promise<CatchBox>((resolve) => {
        release = resolve;
      }),
    staleTime: 0,
  });
  expect(client.getQueryState(BOX)?.fetchStatus).toBe('fetching');
  expect(ownsCatchAuthority(client, beforeFetch)).toBe(false);
  expect(ownsCatchAuthority(client, catchAuthority(client))).toBe(false);
  release(empty);
  await pending;
  const beforeInvalidate = catchAuthority(client);
  await client.invalidateQueries({ queryKey: BOX });
  expect(ownsCatchAuthority(client, beforeInvalidate)).toBe(false);
  client.clear();
});

it('Logbook only confirms newly successful genuine box and tracker reads; old retained or failed cache is ambiguous', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(BOX, empty);
  client.setQueryData(TRACKER, { entries: [] });
  const before = catchRefreshCount(client);
  expect(confirmedCatch(client, before, 'role-b', 'skip')).toBe(false);
  expect(confirmedCatch(client, before, 'role-b', 'shortlist')).toBe(false);
  await client.fetchQuery({ queryKey: TRACKER, queryFn: async () => ({ entries: [] }), staleTime: 0 });
  await expect(
    client.fetchQuery({
      queryKey: BOX,
      queryFn: async () => {
        throw new Error('offline');
      },
      staleTime: 0,
    }),
  ).rejects.toThrow('offline');
  expect(confirmedCatch(client, before, 'role-b', 'skip')).toBe(false);
  await client.fetchQuery({ queryKey: BOX, queryFn: async () => empty, staleTime: 0 });
  expect(confirmedCatch(client, before, 'role-b', 'skip')).toBe(true);
  expect(confirmedCatch(client, before, 'role-b', 'shortlist')).toBe(false);
  await client.fetchQuery({
    queryKey: BOX,
    queryFn: async () => ({ ids: ['role-b'], catches: [{ jobId: 'role-b', occurrence: 'new' }] }),
    staleTime: 0,
  });
  expect(confirmedCatch(client, before, 'role-b', 'skip')).toBe(false);
  client.clear();
});
