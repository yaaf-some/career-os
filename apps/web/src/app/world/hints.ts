import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '@/api/api';

/**
 * One-time hints ("first time only"). Once means once for the owner on every device: the list of hints
 * already shown lives in the Worker (`hints_shown`), and this browser keeps its own copy too, so a
 * hint also stays quiet here when the Worker cannot be reached. Storage can be blocked or empty
 * (a private window, cleared site data), so every touch is guarded and a hint then just shows again.
 */
const KEY = 'career-os:hints';

function seenSet(): Set<string> {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Whether this browser has shown the hint. */
export function hintSeen(name: string): boolean {
  return seenSet().has(name);
}

/** Remembers in this browser that the hint was shown. */
export function hintDone(name: string): void {
  try {
    const set = seenSet();
    set.add(name);
    localStorage.setItem(KEY, JSON.stringify([...set]));
  } catch {
    // Nothing to remember it in: the hint shows again next time.
  }
}

/**
 * The hints, as the world uses them. `ready` is true once the Worker has answered (or failed to), so a
 * second device never flashes a hint before it knows the owner has seen it. `show` is whether a hint
 * should play now; `done` records it here and in the Worker, and never throws.
 */
export function useHints() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['hints'],
    queryFn: () => api.hintsShown(),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const ready = !query.isPending;
  const show = useCallback(
    (name: string) => ready && !hintSeen(name) && !(query.data ?? []).includes(name),
    [ready, query.data],
  );
  const done = useCallback(
    (name: string) => {
      hintDone(name);
      const known = client.getQueryData<string[]>(['hints']) ?? [];
      if (known.includes(name)) return;
      const next = [...known, name];
      client.setQueryData(['hints'], next);
      // Best effort: if the Worker cannot be reached, this browser still remembers it.
      void api.saveHintsShown(next).catch(() => undefined);
    },
    [client],
  );
  return { ready, show, done };
}
