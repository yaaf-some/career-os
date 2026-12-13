import type { Week } from '@/api/api';

/** Monday to Sunday, as the recap's columns are labelled. */
export const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
export const DAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

/** The start of the owner's week: Monday at local midnight. The recap resets then, with no trace. */
export function weekStart(now: Date = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - sinceMonday);
  return d;
}

export interface WeekDay {
  letter: string;
  name: string;
  decided: number;
  sent: number;
  /** Today, or a day still to come (drawn empty, never as a zero). */
  today: boolean;
  future: boolean;
}

export interface WeekSummary {
  days: WeekDay[];
  decided: number;
  sent: number;
}

/** Group the week's events by the owner's local day, Monday first. */
export function buildWeek(week: Week, now: Date = new Date()): WeekSummary {
  const start = weekStart(now);
  const dayOf = (iso: string) => {
    const t = new Date(iso);
    const local = new Date(t.getFullYear(), t.getMonth(), t.getDate());
    return Math.round((local.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
  };
  const todayIndex = dayOf(now.toISOString());
  const days: WeekDay[] = DAY_LETTERS.map((letter, i) => ({
    letter,
    name: DAY_NAMES[i] ?? '',
    decided: 0,
    sent: 0,
    today: i === todayIndex,
    future: i > todayIndex,
  }));
  let decided = 0;
  let sent = 0;
  for (const d of week.decided) {
    const day = days[dayOf(d.at)];
    if (!day) continue;
    day.decided += 1;
    decided += 1;
  }
  for (const s of week.sent) {
    const day = days[dayOf(s.at)];
    if (!day) continue;
    day.sent += 1;
    sent += 1;
  }
  return { days, decided, sent };
}
