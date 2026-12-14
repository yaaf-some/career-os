/**
 * One-time hints ("first time only"). For now a hint is remembered per browser; a single flag in the
 * Worker, so a new device never repeats it, is the living-cues ticket. Storage can be blocked or empty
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

export function hintSeen(name: string): boolean {
  return seenSet().has(name);
}

export function hintDone(name: string): void {
  try {
    const set = seenSet();
    set.add(name);
    localStorage.setItem(KEY, JSON.stringify([...set]));
  } catch {
    // Nothing to remember it in: the hint shows again next time.
  }
}
