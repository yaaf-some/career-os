/**
 * How many things the owner cleared today (decided, sent or nudged), kept on this device only.
 * Progress is daily and resets with no trace (docs/design/rebuild-goal.md: no streaks, no guilt),
 * so only today's count is stored and any older day's key is dropped when it is read.
 */
const PREFIX = 'careeros.done.';

/** The local calendar day, so the count resets at the owner's midnight, not UTC's. */
export function dayKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${PREFIX}${y}-${m}-${d}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Today's count. Storage that is missing or blocked reads as nothing done. */
export function doneToday(now: Date = new Date()): number {
  const store = storage();
  if (!store) return 0;
  const key = dayKey(now);
  try {
    for (let i = store.length - 1; i >= 0; i--) {
      const k = store.key(i);
      if (k && k.startsWith(PREFIX) && k !== key) store.removeItem(k);
    }
    const n = Number.parseInt(store.getItem(key) ?? '0', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Add one (or take one back on undo). Never below zero. */
export function countDone(delta: 1 | -1, now: Date = new Date()): number {
  const store = storage();
  const next = Math.max(0, doneToday(now) + delta);
  try {
    store?.setItem(dayKey(now), String(next));
  } catch {
    // A full or blocked store only loses the ring's count, never the step itself.
  }
  return next;
}
