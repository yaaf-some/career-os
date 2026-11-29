/**
 * Days and weeks in the browser's time zone. Dates are moved with `setDate`, so
 * a daylight-saving change never shifts a boundary.
 */

/** A stored time. A bare date means that local day, not UTC midnight. */
export function parseInstant(raw: string): Date | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const date = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 12)
    : new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function endOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Weeks start on Monday. */
export function startOfWeek(date: Date): Date {
  return addDays(startOfDay(date), -((date.getDay() + 6) % 7));
}

export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface Week {
  start: Date;
  count: number;
}

/** How many of `instants` fell in each of the last `weeks` weeks, oldest first. */
export function weeklyCounts(instants: string[], now: Date, weeks = 8): Week[] {
  const current = startOfWeek(now);
  const out: Week[] = Array.from({ length: weeks }, (_, i) => ({
    start: addDays(current, -7 * (weeks - 1 - i)),
    count: 0,
  }));
  const index = new Map(out.map((week, i) => [dayKey(week.start), i]));
  for (const raw of instants) {
    const date = parseInstant(raw);
    if (!date) continue;
    const i = index.get(dayKey(startOfWeek(date)));
    if (i !== undefined) out[i].count += 1;
  }
  return out;
}

export interface Streak {
  /** Consecutive active days ending today, or yesterday if today is still empty. */
  days: number;
  activeToday: boolean;
}

export function streak(instants: string[], now: Date): Streak {
  const active = new Set<string>();
  for (const raw of instants) {
    const date = parseInstant(raw);
    if (date) active.add(dayKey(date));
  }
  const activeToday = active.has(dayKey(now));
  let day = activeToday ? startOfDay(now) : addDays(startOfDay(now), -1);
  let days = 0;
  while (active.has(dayKey(day))) {
    days += 1;
    day = addDays(day, -1);
  }
  return { days, activeToday };
}

export function isSince(raw: string, since: Date): boolean {
  const date = parseInstant(raw);
  return date !== null && date >= since;
}

/** Google's all-day events are stored as UTC midnights. */
export function isAllDay(startsAt: string, endsAt: string): boolean {
  return startsAt !== endsAt && startsAt.endsWith('T00:00:00Z') && endsAt.endsWith('T00:00:00Z');
}
