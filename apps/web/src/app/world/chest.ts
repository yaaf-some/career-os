import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import {
  api,
  type ChestFind,
  type ChestList,
  type ChestState,
  type Stage,
  type TriageAction,
} from '@/api/api';

/**
 * Persistent storage behind the sea chest. Every find's state lives in the Worker's D1 table
 * (`sea_chest_finds`), keyed by `job_id`, so state survives reloads and syncs across devices.
 * Unseen finds default to `sealed`, and there is no cap on how many finds can be stored.
 */
export const CHEST_KEY = ['chest'] as const;
export const DEFAULT_CHEST_STATE: ChestState = 'sealed';

export function chestStateForTriage(action: TriageAction): ChestState {
  if (action === 'shortlist') return 'kept';
  if (action === 'skip' || action === 'blacklist') return 'thrown_back';
  return 'opened';
}

export function chestStateForStage(stage: Stage): ChestState {
  if (stage === 'shortlisted') return 'kept';
  if (stage === 'closed') return 'thrown_back';
  return 'chased';
}

function upsertFind(list: ChestList | undefined, next: ChestFind): ChestList {
  const finds = list?.finds ?? [];
  const existing = finds.find((f) => f.jobId === next.jobId);
  const merged: ChestFind = existing ? { ...next, createdAt: existing.createdAt } : next;
  return {
    finds: [merged, ...finds.filter((f) => f.jobId !== next.jobId)],
  };
}

export function useSeaChest() {
  const client = useQueryClient();
  const writeSeq = useRef<Map<string, number>>(new Map());

  const query = useQuery({
    queryKey: CHEST_KEY,
    queryFn: () => api.chest(),
  });

  const stateOf = useCallback(
    (jobId: string): ChestState =>
      query.data?.finds.find((f) => f.jobId === jobId)?.state ?? DEFAULT_CHEST_STATE,
    [query.data],
  );

  const saveState = useCallback(
    (jobId: string, state: ChestState, options?: { onlyIfSealed?: boolean }) => {
      const seq = (writeSeq.current.get(jobId) ?? 0) + 1;
      writeSeq.current.set(jobId, seq);

      const run = async () => {
        if (options?.onlyIfSealed) {
          let current = client.getQueryData<ChestList>(CHEST_KEY);
          if (!current) {
            current = await client.fetchQuery({ queryKey: CHEST_KEY, queryFn: () => api.chest() });
          }
          if (writeSeq.current.get(jobId) !== seq) return;
          const existing = current?.finds.find((f) => f.jobId === jobId);
          if (existing && existing.state !== 'sealed') return;
        } else {
          await client.cancelQueries({ queryKey: CHEST_KEY });
          if (writeSeq.current.get(jobId) !== seq) return;
        }

        const now = new Date().toISOString();
        const optimistic: ChestFind = { jobId, state, createdAt: now, updatedAt: now };
        client.setQueryData<ChestList>(CHEST_KEY, (old) => upsertFind(old, optimistic));
        const { find } = await api.setChestState(jobId, state);
        if (writeSeq.current.get(jobId) !== seq) return;
        client.setQueryData<ChestList>(CHEST_KEY, (old) => upsertFind(old, find));
      };

      // Best effort: never block reading or deciding on a job report if persistence fails.
      void run().catch(() => undefined);
    },
    [client],
  );

  return {
    finds: query.data?.finds ?? [],
    ready: !query.isPending,
    stateOf,
    saveState,
  };
}
