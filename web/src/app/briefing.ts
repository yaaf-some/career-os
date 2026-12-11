import type { Today, Tracker } from '@/api/api';

/** One line of the briefing: a kind of thing that needs the owner, with what it is. */
export interface BriefingLine {
  kind: 'decide' | 'send' | 'follow';
  title: string;
  detail: string;
}

export interface Briefing {
  lines: BriefingLine[];
  /** How many things need the owner: openings to decide, applications to send, follow-ups due. */
  total: number;
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const DAY = 24 * 60 * 60 * 1000;
/** About half a minute each: deciding, sending or nudging is a quick act. */
const SECONDS_PER_THING = 30;

/** Small numbers as words in running text; larger ones as digits. */
export const countWord = (n: number): string => WORDS[n] ?? String(n);

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** At most two names, then how many more out of `total` (the API may name only some of them). */
function list(items: string[], total: number = items.length): string {
  const shown = items.slice(0, 2).join('. ');
  const more = total - Math.min(items.length, 2);
  return more > 0 ? `${shown}. And ${more} more.` : `${shown}.`;
}

function dueWords(dueAt: string, now: Date): string {
  const days = Math.floor((now.getTime() - new Date(dueAt).getTime()) / DAY);
  if (days >= 1) return `${days} ${plural(days, 'day', 'days')} overdue`;
  return 'due today';
}

/** What needs the owner today, from the Today and Tracker responses. Nothing here is invented. */
export function buildBriefing(today: Today, tracker: Tracker, now: Date = new Date()): Briefing {
  const lines: BriefingLine[] = [];

  // Today names the best five; openingsTotal is how many are waiting in all.
  const openings = Math.max(today.openingsTotal, today.openings.length);
  if (openings > 0) {
    lines.push({
      kind: 'decide',
      title: cap(`${countWord(openings)} ${plural(openings, 'opening', 'openings')} to decide`),
      detail: list(
        today.openings.map((j) => `${j.title} at ${j.company}${j.matchScore === null ? '' : `, match ${Math.round(j.matchScore)}`}`),
        openings,
      ),
    });
  }

  // Shortlisted means decided but not yet sent.
  const toSend = tracker.entries.filter((e) => e.stage === 'shortlisted');
  if (toSend.length > 0) {
    lines.push({
      kind: 'send',
      title: cap(`${countWord(toSend.length)} ${plural(toSend.length, 'application', 'applications')} to send`),
      detail: list(toSend.map((e) => `${e.title} at ${e.company}`)),
    });
  }

  const due = today.followUpsDue;
  if (due.length > 0) {
    lines.push({
      kind: 'follow',
      title: cap(`${countWord(due.length)} ${plural(due.length, 'follow-up', 'follow-ups')} due`),
      detail: list(due.map((f) => `${f.company}, ${dueWords(f.dueAt, now)}`)),
    });
  }

  return { lines, total: openings + toSend.length + due.length };
}

/** Late at night the report goes still: nothing is urgent between ten in the evening and five in the morning. */
const isNight = (hour: number) => hour >= 22 || hour < 5;

/** "morning", "afternoon", "evening" or "night", for the line above the tide report. */
export function dayPart(hour: number): string {
  if (isNight(hour)) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

/**
 * The tide report's headline (ADR-029): how the water feels, then how much needs the owner. It
 * never raises its voice: a heavy day is "busy", and late at night everything can wait.
 */
export function tide(total: number, hour: number): { say: string; sub: string } {
  const things = `${countWord(total)} ${plural(total, 'thing', 'things')}`;
  if (isNight(hour)) return { say: 'Still water.', sub: total === 0 ? 'Nothing that needs you tonight.' : `${cap(things)} can wait for the morning.` };
  if (total === 0) return { say: 'Still water.', sub: 'Nothing needs you today.' };
  return { say: total > 6 ? 'Busy water.' : 'Calm water.', sub: `${cap(things)} today.` };
}

/** Stages that mean someone wrote back: these wash up on the shore. */
export const SHORE_STAGES = ['recruiter', 'interviewing', 'offer'] as const;
type ShoreStage = (typeof SHORE_STAGES)[number];
export const onShore = (stage: string | null): stage is ShoreStage => (SHORE_STAGES as readonly string[]).includes(stage ?? '');

const SHORE_WORDS: Record<ShoreStage, (company: string) => string> = {
  recruiter: (c) => `${c} wrote back`,
  interviewing: (c) => `Interviewing with ${c}`,
  offer: (c) => `An offer from ${c}`,
};

const SHORE_ABOUT: Record<ShoreStage, (company: string, title: string) => string> = {
  recruiter: (c, t) => `${c} wrote back about ${t}.`,
  interviewing: (c, t) => `You're interviewing with ${c} for ${t}.`,
  offer: (c, t) => `${c} made you an offer for ${t}.`,
};

/** The card on the shore for one application: who is talking to the owner, and about which job. */
export function shoreSay(stage: ShoreStage, company: string, title: string): string {
  return SHORE_ABOUT[stage](company, title);
}

/**
 * How far out a sent application has drifted: the words for its last activity, and its distance
 * from 0 (sent today) to 1 (three weeks or more, the horizon).
 */
export function drift(lastActivityAt: string, now: Date = new Date()): { words: string; far: number } {
  const days = Math.max(0, Math.floor((now.getTime() - new Date(lastActivityAt).getTime()) / DAY));
  const words = days === 0 ? 'today' : days === 1 ? 'yesterday' : days < 14 ? `${days} days ago` : `${Math.floor(days / 7)} weeks ago`;
  return { words, far: Math.min(1, days / 21) };
}

/** One line for each application where someone is talking to the owner, newest first, at most `max`. */
export function shoreLines(entries: Tracker['entries'], max = 2): string[] {
  return entries
    .flatMap((e) => (onShore(e.stage) ? [{ at: e.lastActivityAt, line: SHORE_WORDS[e.stage](e.company) }] : []))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, max)
    .map((s) => s.line);
}

/** "about a minute" or "about 3 minutes", at half a minute a thing. */
export function timeEstimate(total: number): string {
  const minutes = Math.max(1, Math.round((total * SECONDS_PER_THING) / 60));
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`;
}
