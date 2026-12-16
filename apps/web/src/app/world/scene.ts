import type {
  Application,
  FactList,
  Job,
  JobFit,
  Policy,
  SourceList,
  StripItem,
  TemplateList,
  Usage,
} from '@/api/api';
import { scanAllowed } from '../controls';

/**
 * The world's geometry and what lives in it, worked out from the API's own data.
 * Everything here is pure so it can be tested; nothing is shown that the API did not return.
 *
 * Logical stage coordinates use a 390 by 844 design basis mapped edge-to-edge onto any
 * screen via `computeViewport`. The Port, the Shore, the Surface, Out at sea and the Horizon
 * sit in a row; the Sky sits over the Surface and the Shallows, the Deep and the Seabed under it.
 */
export const W = 390;
export const H = 844;
export const CARD_W = 162;
export const LINE_X = 196;
/** Where the sea starts on the Surface, Out at sea, the Horizon and the Shore: one waterline all along the row. */
export const WATER = 384;
/** The Port's quay keeps its own waterline until the town is redrawn; your boat docks down to it. */
export const PORT_WATER = 712;

export interface ViewportFit {
  /** Physical viewport width and height (full-bleed stage). */
  stageW: number;
  stageH: number;
  /** Aspect-preserving scale for SVG artwork so circles never distort. */
  artScale: number;
  /** SVG viewBox dimensions and centered horizontal/vertical bleed around the 390x844 core. */
  viewW: number;
  viewH: number;
  bleedX: number;
  bleedY: number;
  /** Offset of the 390x844 core art inside the full-bleed stage, in CSS pixels. */
  artOx: number;
  artOy: number;
  /** Crisp 1:1 native-pixel HTML content column (full phone width, capped at 440px on wide screens). */
  colW: number;
  colOx: number;
  colS: number;
  /** Vertical proportion relative to the 844px design height. */
  sy: number;
}

/** Maps a physical viewport onto a full-bleed stage with aspect-preserving SVG bleed and 1:1 HTML columns. */
export function computeViewport(w: number, h: number): ViewportFit {
  const stageW = Number.isFinite(w) ? Math.max(1, w) : W;
  const stageH = Number.isFinite(h) ? Math.max(1, h) : H;
  const artScale = Math.min(stageW / W, stageH / H);
  const viewW = stageW / artScale;
  const viewH = stageH / artScale;
  const bleedX = (viewW - W) / 2;
  const bleedY = (viewH - H) / 2;
  const colW = Math.min(stageW, 440);
  return {
    stageW,
    stageH,
    artScale,
    viewW,
    viewH,
    bleedX,
    bleedY,
    artOx: bleedX * artScale,
    artOy: bleedY * artScale,
    colW,
    colOx: (stageW - colW) / 2,
    colS: colW / W,
    sy: stageH / H,
  };
}

export const svgToPxX = (fit: ViewportFit, svgX: number): number => fit.artOx + svgX * fit.artScale;
export const svgToPxY = (fit: ViewportFit, svgY: number): number => fit.artOy + svgY * fit.artScale;
export const pxToSvgX = (fit: ViewportFit, px: number): number => (px - fit.artOx) / fit.artScale;
export const pxToSvgY = (fit: ViewportFit, py: number): number => (py - fit.artOy) / fit.artScale;

/** A job at or over this match floats at the Surface; under it, down to SHALLOW, it waits in the Shallows. */
export const LINE = 65;
export const SHALLOW = 50;

export type Place = 'sky' | 'port' | 'shore' | 'surface' | 'sea' | 'horizon' | 'shallows' | 'deep' | 'seabed';
export const STOPS: Record<Place, { x: number; y: number }> = {
  sky: { x: 2 * W, y: -H },
  port: { x: 0, y: 0 },
  shore: { x: W, y: 0 },
  surface: { x: 2 * W, y: 0 },
  sea: { x: 3 * W, y: 0 },
  horizon: { x: 4 * W, y: 0 },
  shallows: { x: 2 * W, y: H },
  deep: { x: 2 * W, y: 2 * H },
  seabed: { x: 2 * W, y: 3 * H },
};
export const ROW_NAMES: Place[] = ['port', 'shore', 'surface', 'sea', 'horizon'];
export const ROW = ROW_NAMES.map((p) => STOPS[p].x);
/** How far the row runs, from the Port to its last place. */
export const ROW_END = ROW[ROW.length - 1];
/** The column through the Surface, from the Sky down. */
export const COLUMN_NAMES: Place[] = ['sky', 'surface', 'shallows', 'deep', 'seabed'];
export const COLUMN = COLUMN_NAMES.map((p) => STOPS[p].y);
export const COLUMN_TOP = COLUMN[0];
export const COLUMN_END = COLUMN[COLUMN.length - 1];
export const PLACE_NAMES: Record<Place, string> = {
  sky: 'Sky',
  port: 'Port',
  shore: 'Shore',
  surface: 'Surface',
  sea: 'Out at sea',
  horizon: 'Horizon',
  shallows: 'Shallows',
  deep: 'Deep',
  seabed: 'Seabed',
};

function directNeighbors(p: Place): Place[] {
  switch (p) {
    case 'sky':
      return ['surface'];
    case 'port':
      return ['shore'];
    case 'shore':
      return ['port', 'surface'];
    case 'surface':
      return ['shore', 'sea', 'sky', 'shallows'];
    case 'sea':
      return ['surface', 'horizon'];
    case 'horizon':
      return ['sea'];
    case 'shallows':
      return ['surface', 'deep'];
    case 'deep':
      return ['shallows', 'seabed'];
    case 'seabed':
      return ['deep'];
  }
}

function addLineSegment(set: Set<Place>, line: readonly Place[], a: Place, b: Place) {
  const ia = line.indexOf(a);
  const ib = line.indexOf(b);
  if (ia < 0 || ib < 0) return;
  const lo = Math.min(ia, ib);
  const hi = Math.max(ia, ib);
  for (let i = lo; i <= hi; i++) set.add(line[i]);
}

/**
 * Returns the active place, its direct orthogonal neighbors, and (during an active jump) every
 * place along the travel route plus the destination's neighbors so offscreen panels can pause safely.
 */
export function visiblePlaces(here: Place, target?: Place | null): Set<Place> {
  const visible = new Set<Place>([here, ...directNeighbors(here)]);
  if (!target || target === here) return visible;
  for (const n of directNeighbors(target)) visible.add(n);
  visible.add(target);
  const hereOnRow = ROW_NAMES.includes(here);
  const targetOnRow = ROW_NAMES.includes(target);
  const hereOnCol = COLUMN_NAMES.includes(here);
  const targetOnCol = COLUMN_NAMES.includes(target);
  if (hereOnRow && targetOnRow) {
    addLineSegment(visible, ROW_NAMES, here, target);
  } else if (hereOnCol && targetOnCol) {
    addLineSegment(visible, COLUMN_NAMES, here, target);
  } else {
    // Switching between row and column returns via the Surface first, matching camera.go().
    addLineSegment(visible, hereOnRow ? ROW_NAMES : COLUMN_NAMES, here, 'surface');
    addLineSegment(visible, targetOnRow ? ROW_NAMES : COLUMN_NAMES, 'surface', target);
  }
  return visible;
}

/** What the world already knows is waiting, counted from the data it loaded. */
export interface WaitingData {
  /** A reply bottle has washed up on the Shore and was not opened yet. */
  reply: boolean;
  /** Follow-ups due out at sea. */
  due: number;
  /** Postings floating on your line. */
  fresh: number;
  /** Bottles quiet for four weeks at the Horizon. */
  edge: number;
  /** Postings just under your line, in the Shallows. */
  under: number;
}

/** Every place that has something waiting, with the reason in plain words (also read aloud in the place list). */
export function waitingPlaces(d: WaitingData): Partial<Record<Place, string>> {
  const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
  const waiting: Partial<Record<Place, string>> = {};
  if (d.reply) waiting.shore = 'a reply is waiting';
  if (d.fresh > 0)
    waiting.surface = many(d.fresh, 'posting waits on your line', 'postings wait on your line');
  if (d.due > 0) waiting.sea = many(d.due, 'follow-up is due', 'follow-ups are due');
  if (d.edge > 0) waiting.horizon = many(d.edge, 'bottle has gone quiet', 'bottles have gone quiet');
  if (d.under > 0)
    waiting.shallows = many(
      d.under,
      'posting waits just under your line',
      'postings wait just under your line',
    );
  return waiting;
}

/** The next place on the way from one place to another: along the row or the column, else back to the Surface first. */
export function stepToward(from: Place, to: Place): Place {
  if (from === to) return from;
  const i = ROW_NAMES.indexOf(from);
  const j = ROW_NAMES.indexOf(to);
  if (i >= 0 && j >= 0) return ROW_NAMES[i + Math.sign(j - i)];
  const a = COLUMN_NAMES.indexOf(from);
  const b = COLUMN_NAMES.indexOf(to);
  if (a >= 0 && b >= 0) return COLUMN_NAMES[a + Math.sign(b - a)];
  return stepToward(from, 'surface');
}

/** How many places away one place is, going the way the boat goes. */
export function routeLength(from: Place, to: Place): number {
  let at = from;
  let n = 0;
  while (at !== to && n < 9) {
    at = stepToward(at, to);
    n++;
  }
  return n;
}

export type CueDir = 'left' | 'right' | 'up' | 'down';
export type CueKind = 'gull' | 'flotsam' | 'lantern';
/** A living cue: a creature or thing in the water that points the way to where something waits. */
export interface Cue {
  kind: CueKind;
  to: Place;
  dir: CueDir;
}

/** What points the way to each place: a gull to the Shore, the Surface and Out at sea, flotsam on the current to the Horizon, the lantern line down to the Shallows. */
const CUE_KIND: Partial<Record<Place, CueKind>> = {
  shore: 'gull',
  surface: 'gull',
  sea: 'gull',
  horizon: 'flotsam',
  shallows: 'lantern',
};

/**
 * The cues to show in a place: one for each way you could go to reach something that waits, the
 * nearest first. Two things waiting the same way are one cue, so no direction shows twice.
 */
export function cuesFrom(here: Place, waiting: Partial<Record<Place, string>>): Cue[] {
  const targets = (Object.keys(waiting) as Place[])
    .filter((p) => p !== here && CUE_KIND[p])
    .sort((a, b) => routeLength(here, a) - routeLength(here, b));
  const cues: Cue[] = [];
  for (const to of targets) {
    const next = STOPS[stepToward(here, to)];
    const now = STOPS[here];
    const dir: CueDir = next.x > now.x ? 'right' : next.x < now.x ? 'left' : next.y > now.y ? 'down' : 'up';
    const kind = CUE_KIND[to];
    if (kind && !cues.some((c) => c.dir === dir)) cues.push({ kind, to, dir });
  }
  return cues;
}

export type Time = 'dawn' | 'day' | 'dusk' | 'night';

const THEME_COLORS: Record<Time, { sky: string; deep: string; abyss: string }> = {
  day: { sky: '#cfe0db', deep: '#123c44', abyss: '#06232b' },
  dawn: { sky: '#d3cedb', deep: '#143a46', abyss: '#06212b' },
  dusk: { sky: '#b9b3a5', deep: '#0e3037', abyss: '#051d23' },
  night: { sky: '#0b2026', deep: '#03131a', abyss: '#020b0e' },
};

/** Exact top-edge palette colour for browser chrome (`<meta name="theme-color">`) at `(time, place)`. */
export function themeColorFor(time: Time, place: Place): string {
  const palette = THEME_COLORS[time];
  if (place === 'seabed') return palette.abyss;
  if (place === 'shallows' || place === 'deep') return palette.deep;
  return palette.sky;
}
export type Light = 'auto' | Time;
export const LIGHT_KEY = 'career-os-world-light';

/** The light that follows the owner's clock: dawn 5 to 8, day 8 to 17, dusk 17 to 20, night otherwise. */
export function pickClock(hour: number): Time {
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 17) return 'day';
  if (hour >= 17 && hour < 20) return 'dusk';
  return 'night';
}

export function readLight(): Light {
  try {
    const v = localStorage.getItem(LIGHT_KEY);
    return v === 'dawn' || v === 'day' || v === 'dusk' || v === 'night' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveLight(light: Light): void {
  try {
    if (light === 'auto') localStorage.removeItem(LIGHT_KEY);
    else localStorage.setItem(LIGHT_KEY, light);
  } catch {
    // Storage can be off in private browsing; the light still changes for this visit.
  }
}

export type Side = 'L' | 'R';
export interface Slot {
  x: number;
  y: number;
  side: Side;
}
/** Where the floats hang off your line at the Surface. */
export const SLOTS: Slot[] = [
  { x: 16, y: 408, side: 'L' },
  { x: 212, y: 456, side: 'R' },
  { x: 16, y: 548, side: 'L' },
  { x: 212, y: 596, side: 'R' },
];
/** Where the jobs just under your line hang in the Shallows. */
export const NEAR_SLOTS: Slot[] = [
  { x: 16, y: 216, side: 'L' },
  { x: 212, y: 286, side: 'R' },
  { x: 16, y: 436, side: 'L' },
  { x: 212, y: 506, side: 'R' },
];

const open = (j: Job) =>
  j.triageStatus === 'pending_triage' && j.archivedAt === null && j.matchScore !== null;
const byScore = (a: Job, b: Job) =>
  (b.matchScore ?? 0) - (a.matchScore ?? 0) || a.title.localeCompare(b.title);

/** The Surface: openings waiting on you at or over the line, best first. Four float; the rest drift below. */
export function lineJobs(jobs: readonly Job[]): { floats: Job[]; below: number; total: number } {
  const all = jobs.filter((j) => open(j) && (j.matchScore ?? 0) >= LINE).sort(byScore);
  return {
    floats: all.slice(0, SLOTS.length),
    below: Math.max(0, all.length - SLOTS.length),
    total: all.length,
  };
}

/** The Shallows: openings just under the line, best first, four at most. */
export function shallowJobs(jobs: readonly Job[]): { near: Job[]; total: number } {
  const all = jobs
    .filter((j) => open(j) && (j.matchScore ?? 0) >= SHALLOW && (j.matchScore ?? 0) < LINE)
    .sort(byScore);
  return { near: all.slice(0, NEAR_SLOTS.length), total: all.length };
}

/**
 * The stone that holds a job under: the first must-have your facts miss, then the first
 * must-have that is only a stretch, then the first nice-to-have you miss. Null when none.
 */
export function stoneOf(fit: JobFit | null | undefined): StripItem | null {
  if (!fit) return null;
  const strip = fit.strip.filter((s) => s.coverage !== 'unknown');
  return (
    strip.find((s) => s.level === 'must' && s.coverage === 'missing') ??
    strip.find((s) => s.level === 'must' && s.coverage === 'stretch') ??
    strip.find((s) => s.coverage === 'missing') ??
    null
  );
}

/** How many of the Deep's jobs are read for their weights: the ones closest to rising. */
export const DEEP_READ = 12;
/** How many weights hang in the Deep. */
export const DEEP_WEIGHTS = 4;

/** The Deep: openings matched under the Shallows (1 to 49), best first. The first few are read for what holds them. */
export function deepJobs(jobs: readonly Job[]): { read: Job[]; total: number } {
  const all = jobs
    .filter((j) => open(j) && (j.matchScore ?? 0) > 0 && (j.matchScore ?? 0) < SHALLOW)
    .sort(byScore);
  return { read: all.slice(0, DEEP_READ), total: all.length };
}

/** A weight in the Deep: one requirement, and the jobs it holds under. */
export interface Weight {
  skill: string;
  level: StripItem['level'];
  coverage: StripItem['coverage'];
  jobs: Job[];
}

/**
 * The weights: each read job's stone, gathered by requirement. The one holding the most jobs
 * hangs first; four hang at most. A job with nothing found holding it hangs on no weight.
 */
export function weightsOf(read: readonly { job: Job; fit: JobFit | null | undefined }[]): Weight[] {
  const by = new Map<string, Weight>();
  for (const { job, fit } of read) {
    const stone = stoneOf(fit);
    if (!stone) continue;
    const key = stone.skill.trim().toLowerCase();
    const w = by.get(key);
    if (w) w.jobs.push(job);
    else
      by.set(key, { skill: stone.skill.trim(), level: stone.level, coverage: stone.coverage, jobs: [job] });
  }
  return [...by.values()]
    .sort((a, b) => b.jobs.length - a.jobs.length || a.skill.localeCompare(b.skill))
    .slice(0, DEEP_WEIGHTS);
}

/** How many let-go jobs rest on the Seabed as cards; the rest are counted. */
export const SUNK_SHOWN = 4;

/** One job on the Seabed: one you passed on, or a sent one that closed (with the day it closed). */
export type Sunk = { kind: 'passed'; job: Job } | { kind: 'closed'; job: Job | null; app: Application };

/**
 * The Seabed: what you let go. Jobs you passed on (not ones you removed from your list) and sent
 * applications that closed. Closed ones come first, the latest first, as only they carry a date;
 * then the ones you passed on, the newest first. Nothing here asks anything of you.
 */
export function seabedOf(
  jobs: readonly Job[],
  entries: readonly Application[],
): { shown: Sunk[]; passed: number; closed: number; total: number } {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const closed: Sunk[] = entries
    .filter((e) => e.stage === 'closed')
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
    .map((app) => ({ kind: 'closed', job: byId.get(app.jobId) ?? null, app }));
  const passed: Sunk[] = jobs
    .filter((j) => j.triageStatus === 'skipped' && j.archivedAt === null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((job) => ({ kind: 'passed', job }));
  const all = [...closed, ...passed];
  return { shown: all.slice(0, SUNK_SHOWN), passed: passed.length, closed: closed.length, total: all.length };
}

/** A sunk job's role and company, whichever record carries them. */
export const sunkName = (s: Sunk) =>
  s.kind === 'closed'
    ? { title: s.app.title, company: s.app.company }
    : { title: s.job.title, company: s.job.company };

/** What a sunk card says under its company: passed on, or the day it closed. */
export const sunkWhen = (s: Sunk) =>
  s.kind === 'closed'
    ? `Closed ${new Date(s.app.lastActivityAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
    : 'Passed on';

/** What a weight is, in plain words, from what your facts cover. */
export function weightNote(w: Pick<Weight, 'level' | 'coverage'>): string {
  if (w.coverage === 'stretch') return 'A stretch from what you know';
  return w.level === 'must' ? 'A must-have not in your facts yet' : 'A nice-to-have you miss';
}

/** What your facts cover in a posting, and what they don't, for the logbook. */
export function fitRows(fit: JobFit | null | undefined): { covered: StripItem[]; gaps: StripItem[] } {
  if (!fit) return { covered: [], gaps: [] };
  const strip = fit.strip.filter((s) => s.coverage !== 'unknown');
  return {
    covered: strip.filter((s) => s.coverage === 'covered'),
    gaps: strip.filter((s) => s.coverage === 'missing' || (s.coverage === 'stretch' && s.level === 'must')),
  };
}

/** A float at or over this fit has fish circling it: the best ones catch the eye without a number. */
export const HIGH_FIT = 85;

/** A job's fit in words for the wet note, never a number. Only jobs at the line (65) and over are on it. */
export function fitWords(score: number | null | undefined): string {
  const s = score ?? 0;
  if (s >= HIGH_FIT) return 'a strong match';
  if (s >= 75) return 'a good match';
  return 'worth a look';
}

/** The two facts written on a wet note: the first two skills your facts cover. */
export function noteFacts(fit: JobFit | null | undefined): StripItem[] {
  return fitRows(fit).covered.slice(0, 2);
}

/** What the cabin's index lists: applications you kept and have not sent, the latest first. */
export function keptOf(entries: readonly Application[]): Application[] {
  return entries
    .filter((e) => e.stage === 'shortlisted')
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}

/** Where a job in the logbook stands, in the order the Shore counts it. Sealing a letter marks it sent, so there is no mark between kept and sent. */
export type Mark = 'kept' | 'sent' | 'replied' | 'call' | 'offer';

export const MARK_WORD: Record<Mark, string> = {
  kept: 'Kept',
  sent: 'Sent',
  replied: 'Replied',
  call: 'Call',
  offer: 'Offer',
};

const MARK_BY_STAGE: Record<Application['stage'], Mark | null> = {
  shortlisted: 'kept',
  applied: 'sent',
  recruiter: 'replied',
  interviewing: 'call',
  offer: 'offer',
  closed: null,
};

/** The mark an application carries in the logbook, or null once it is closed (it rests on the Seabed). */
export function markOf(app: Application): Mark | null {
  return MARK_BY_STAGE[app.stage];
}

/** Every job the logbook keeps: kept and sent, replied, called or offered; not closed. Latest activity first. */
export function logbookOf(entries: readonly Application[]): Application[] {
  return entries
    .filter((e) => markOf(e) !== null)
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}

/** In the hold: applications you chose to pursue and have not sent yet. */
export function holdCount(entries: readonly Application[]): number {
  return entries.filter((e) => e.stage === 'shortlisted').length;
}

export const STAGES = ['Sent', 'Replied', 'Call', 'Offer'] as const;
const RANK: Record<Application['stage'], number> = {
  shortlisted: -1,
  closed: -1,
  applied: 0,
  recruiter: 1,
  interviewing: 2,
  offer: 3,
};

/**
 * The stakes on the Shore: how many applications reached each step. Sent counts everything sent
 * and still open, Replied what got a reply or further, Call what reached an interview, Offer offers.
 */
export function shoreCounts(entries: readonly Application[]): number[] {
  return STAGES.map((_, i) => entries.filter((e) => RANK[e.stage] >= i).length);
}

/** How far the footprints run: the index of the furthest stake any application reached, or -1. */
export function furthest(counts: readonly number[]): number {
  let at = -1;
  counts.forEach((n, i) => {
    if (n > 0) at = i;
  });
  return at;
}

/** The bottle: the newest application you marked as replied, if any. */
export function bottleOf(entries: readonly Application[]): Application | null {
  const replied = entries.filter((e) => e.stage === 'recruiter');
  if (replied.length === 0) return null;
  return [...replied].sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))[0];
}

const DAY = 24 * 60 * 60 * 1000;

/** How long ago a posting was found, in a few plain words. */
export function foundAgo(createdAt: string, now: Date): string | null {
  const age = now.getTime() - Date.parse(createdAt);
  if (!(age >= 0)) return null;
  const days = Math.floor(age / DAY);
  if (days < 1) return 'found today';
  if (days === 1) return 'found yesterday';
  if (days < 14) return `found ${days} days ago`;
  if (days < 60) return `found ${Math.floor(days / 7)} weeks ago`;
  return `found ${Math.floor(days / 30)} months ago`;
}

/** What a paper tag says under the role: the company, where it is, and when it was found. Empty parts are left out. */
export function tagLines(job: Job, now: Date): { company: string; where: string; found: string } {
  const workplace = job.workplaceType ? job.workplaceType.replace(/[_-]/g, ' ').toLowerCase() : '';
  return {
    company: job.company?.trim() ?? '',
    where: [job.location?.trim(), workplace].filter(Boolean).join(' · '),
    found: foundAgo(job.createdAt, now) ?? '',
  };
}

/** A sent application drifting out at sea: whole days since anything changed on it, and whether its follow-up is due. */
export interface Drift {
  app: Application;
  days: number;
  due: boolean;
}

/** Where the bottles drift at sea, nearest first: each smaller as it gets further out, with its tag beside it. */
export const SEA_SLOTS = [
  { x: 80, y: 712, s: 1.15, tx: 124, ty: 690 },
  { x: 168, y: 566, s: 0.82, tx: 200, ty: 546 },
  { x: 268, y: 430, s: 0.62, tx: 120, ty: 404 },
  { x: 342, y: 322, s: 0.36, tx: 238, ty: 322 },
];

/** After this many quiet days a bottle reaches the Horizon, unless you chose to keep waiting. */
export const QUIET_DAYS = 28;
/** Keep waiting at the Horizon gives a bottle this many more days. */
export const WAIT_DAYS = 14;

/** Every application you sent with no answer yet, newest first. */
function drifts(entries: readonly Application[], now: Date): Drift[] {
  const t = now.getTime();
  return entries
    .filter((e) => e.stage === 'applied')
    .map((app) => ({
      app,
      days: Math.max(0, Math.floor((t - Date.parse(app.lastActivityAt)) / DAY)),
      due: app.nextFollowUpAt !== null && Date.parse(app.nextFollowUpAt) <= t,
    }))
    .sort((a, b) => b.app.lastActivityAt.localeCompare(a.app.lastActivityAt));
}

/** At the edge: quiet for four weeks, and not given more time (no follow-up date still to come). */
const atEdge = (d: Drift) => d.days >= QUIET_DAYS && (d.app.nextFollowUpAt === null || d.due);

/**
 * Out at sea: applications you sent that nobody has answered yet and that have not reached the
 * Horizon. The most recently moved one drifts nearest; four show, the rest are counted. A bottle
 * is due a nudge once its follow-up date has come. The nudge is the one due longest.
 */
export function seaBottles(
  entries: readonly Application[],
  now: Date,
): { bottles: Drift[]; total: number; due: number; nudge: Drift | null } {
  const all = drifts(entries, now).filter((d) => !atEdge(d));
  const due = all.filter((d) => d.due);
  const nudge = due.length
    ? [...due].sort((a, b) => (a.app.nextFollowUpAt ?? '').localeCompare(b.app.nextFollowUpAt ?? ''))[0]
    : null;
  return { bottles: all.slice(0, SEA_SLOTS.length), total: all.length, due: due.length, nudge };
}

/** The Horizon: bottles quiet for four weeks. The one quiet longest is asked about first. */
export function horizonOf(entries: readonly Application[], now: Date): { edge: Drift | null; total: number } {
  const all = drifts(entries, now).filter(atEdge);
  return { edge: all.length ? all[all.length - 1] : null, total: all.length };
}

/** The date keeping a bottle waiting gives it, as an ISO string. */
export function waitUntil(now: Date): string {
  return new Date(now.getTime() + WAIT_DAYS * DAY).toISOString();
}

/** Three or more due follow-ups, or one seven or more days late, build search weather swell (#452 W7). */
export const SWELL_DUE_COUNT = 3;
export const SWELL_LATE_DAYS = 7;
/** A send within this window makes the night clear and starry when nothing presses. */
export const STARRY_SEND_HOURS = 48;

export interface SearchWeather {
  kind: 'calm' | 'swell' | 'starry';
  swell: number;
  fog: number;
  starry: boolean;
  overdueDays: number;
}

/**
 * Search weather from tracker follow-up pressure & recent sends (#452 W7):
 * - `swell` (`1`): `>= 3` follow-ups due or any follow-up `>= 7` days late (choppy waves, thicker fog, faster clouds).
 * - `starry`: not storm-due and an application was sent within the last 48 hours (clear, starry night).
 * - `calm`: gentle swell and clear horizon.
 */
export function weatherOf(entries: readonly Application[], now: Date): SearchWeather {
  const t = now.getTime();
  let dueCount = 0;
  let overdueDays = 0;
  let recentSend = false;

  for (const e of entries) {
    if (e.stage === 'applied' && e.nextFollowUpAt !== null) {
      const dueAt = Date.parse(e.nextFollowUpAt);
      if (Number.isFinite(dueAt) && dueAt <= t) {
        dueCount++;
        const late = Math.max(0, Math.floor((t - dueAt) / DAY));
        if (late > overdueDays) overdueDays = late;
      }
    }
    if (e.stage !== 'shortlisted' && e.stage !== 'closed') {
      const movedAt = Date.parse(e.lastActivityAt);
      if (Number.isFinite(movedAt) && t - movedAt <= STARRY_SEND_HOURS * 60 * 60 * 1000) {
        recentSend = true;
      }
    }
  }

  if (dueCount >= SWELL_DUE_COUNT || overdueDays >= SWELL_LATE_DAYS) {
    return { kind: 'swell', swell: 1, fog: 1, starry: false, overdueDays };
  }
  if (recentSend) {
    return { kind: 'starry', swell: 0, fog: 0, starry: true, overdueDays };
  }
  return { kind: 'calm', swell: 0, fog: 0, starry: false, overdueDays };
}

/** The Sky's almanac: this many weeks of new postings, oldest first. */
export const TIDE_WEEKS = 8;

export interface Tide {
  /** New postings in each of the last eight weeks (seven days each, ending now), oldest first. */
  weeks: number[];
  /** The average of the earlier weeks, from the first that brought any; null before there is one. */
  usual: number | null;
  /** Postings not read yet that wait on you: the mist. */
  mist: number;
  /** True when the app loaded only part of the jobs, so the counts are at least these. */
  partial: boolean;
}

/** The market's weather, from the jobs the API returned: how many postings arrived each week. */
export function tideOf(jobs: readonly Job[], total: number, now: Date): Tide {
  const t = now.getTime();
  const weeks = Array.from({ length: TIDE_WEEKS }, () => 0);
  for (const j of jobs) {
    const age = t - Date.parse(j.createdAt);
    if (!(age >= 0)) continue;
    const k = Math.floor(age / (7 * DAY));
    if (k < TIDE_WEEKS) weeks[TIDE_WEEKS - 1 - k] += 1;
  }
  const first = weeks.findIndex((n) => n > 0);
  const earlier = first >= 0 && first < TIDE_WEEKS - 1 ? weeks.slice(first, TIDE_WEEKS - 1) : [];
  const usual = earlier.length
    ? Math.max(1, Math.round(earlier.reduce((a, b) => a + b, 0) / earlier.length))
    : null;
  const mist = jobs.filter(
    (j) => j.matchScore === null && j.triageStatus === 'pending_triage' && j.archivedAt === null,
  ).length;
  return { weeks, usual, mist, partial: total > jobs.length };
}

/** How this week compares with a usual one: a fifth either way is still usual. */
export function tideWord(week: number, usual: number): 'low' | 'high' | 'usual' {
  if (week < usual * 0.8) return 'low';
  if (week > usual * 1.2) return 'high';
  return 'usual';
}

/** How long a bottle has drifted, in words: today, days, then weeks. */
export function driftLabel(days: number): string {
  if (days < 1) return 'Today';
  if (days < 14) return plural(days, 'day', 'days');
  return plural(Math.floor(days / 7), 'week', 'weeks');
}

/** The day's AI allowance, as the share left from 0 to 1, from the Worker's own count. Null when not counted. */
export function iceLeft(usage: Usage | undefined): number | null {
  if (!usage) return null;
  const m =
    usage.freePlan.find((p) => p.key.includes('neurons')) ?? usage.freePlan.find((p) => p.value !== null);
  if (!m || m.value === null || m.limit <= 0) return null;
  return Math.max(0, Math.min(1, 1 - m.value / m.limit));
}

/** How full each of the ice house's five blocks is, from the share left. */
export function iceBlocks(left: number | null): number[] {
  const l = left ?? 0;
  return [0, 1, 2, 3, 4].map((k) => Math.max(0, Math.min(1, l * 5 - k)));
}

export interface Station {
  id: 'boards' | 'lamp' | 'cv' | 'cover' | 'facts' | 'usage' | 'scan' | 'read';
  name: string;
  holds: string;
  x: number;
  y: number;
}
/** The Port: every building keeps one of your settings. */
export const STATIONS: Station[] = [
  { id: 'boards', name: 'Chart room', holds: 'Job boards', x: 96, y: 200 },
  { id: 'lamp', name: 'Lamp room', holds: 'Accent colour', x: 236, y: 200 },
  { id: 'cv', name: 'Sail loft', holds: 'Tailored CV', x: 18, y: 340 },
  { id: 'cover', name: 'Writing desk', holds: 'Cover note', x: 236, y: 340 },
  { id: 'facts', name: 'Tackle shed', holds: 'Your facts', x: 34, y: 472 },
  { id: 'usage', name: 'Ice house', holds: 'Usage today', x: 244, y: 472 },
  { id: 'scan', name: 'Net rack', holds: 'Find jobs', x: 22, y: 630 },
  { id: 'read', name: 'Sorting table', holds: 'Read postings', x: 252, y: 630 },
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface PortData {
  sources?: SourceList;
  facts?: FactList;
  templates?: TemplateList;
  cvTemplates?: TemplateList;
  usage?: Usage;
  accentLabel: string;
  /** Which providers may be scanned (the terms, and whether you turned them on). */
  policy?: Policy;
}

/** The Ice house's window lights once this share of today's allowance or less is left. */
export const ICE_LOW = 0.2;

/**
 * Which Port windows are lit, each with why in a plain line. A window is lit only when something there
 * wants you, and only from data already loaded: no CV or cover-note template (Sail loft, Writing desk),
 * a board that has never been scanned (Net rack), postings not read yet (Sorting table), and today's AI
 * allowance nearly used or a line from the daily key check (Ice house). Nothing is lit while its data is
 * still loading.
 */
export type HarbourBuildingId = 'lighthouse' | 'boathouse' | 'office';

/**
 * Which 3D Harbour building windows light up (#450 W5):
 * - Lighthouse: daily key check (`ADR-046`) ahead of low allowance, unscanned boards, or unread postings.
 * - Boathouse: missing CV or cover-note template.
 * - Harbour office: unopened reply waiting.
 */
export function harbourLit(
  d: PortData & { unread: number; replyUnread: boolean },
): Record<HarbourBuildingId, string | null> {
  let lighthouse: string | null = null;
  const left = iceLeft(d.usage);
  if (left !== null && left <= ICE_LOW) {
    lighthouse = `Only ${Math.round(left * 100)}% of today's allowance is left`;
  }
  if (d.unread > 0) {
    lighthouse = `${plural(d.unread, 'posting is', 'postings are')} not read yet`;
  }
  const policies = d.policy?.policies;
  if (
    policies &&
    d.sources?.sources.some(
      (s) =>
        s.enabled &&
        s.last_scanned_at === null &&
        scanAllowed(policies.find((p) => p.provider === s.provider)),
    )
  ) {
    lighthouse = 'A board has not been scanned yet';
  }
  const keys = d.usage?.credentials.lines.length ?? 0;
  if (keys > 0) {
    lighthouse = `${plural(keys, 'key needs', 'keys need')} you`;
  }

  let boathouse: string | null = null;
  if (d.cvTemplates && d.cvTemplates.templates.length === 0) boathouse = 'No CV template yet';
  else if (d.templates && d.templates.templates.length === 0) boathouse = 'No cover-note template yet';

  const office = d.replyUnread ? 'A reply is waiting' : null;
  return { lighthouse, boathouse, office };
}

export function litStations(d: PortData & { unread: number }): Partial<Record<Station['id'], string>> {
  const lit: Partial<Record<Station['id'], string>> = {};
  if (d.cvTemplates && d.cvTemplates.templates.length === 0) lit.cv = 'No CV template yet';
  if (d.templates && d.templates.templates.length === 0) lit.cover = 'No cover-note template yet';
  // Only a board a scan could actually read counts: it is on, its provider's terms allow it, and it was never scanned.
  const policies = d.policy?.policies;
  if (
    policies &&
    d.sources?.sources.some(
      (s) =>
        s.enabled &&
        s.last_scanned_at === null &&
        scanAllowed(policies.find((p) => p.provider === s.provider)),
    )
  )
    lit.scan = 'A board has not been scanned yet';
  if (d.unread > 0) lit.read = plural(d.unread, 'posting is', 'postings are') + ' not read yet';
  const left = iceLeft(d.usage);
  if (left !== null && left <= ICE_LOW)
    lit.usage = `Only ${Math.round(left * 100)}% of today's allowance is left`;
  // The daily key check outranks the allowance: a key about to lapse locks you out of more than a day's scans.
  const keys = d.usage?.credentials.lines.length ?? 0;
  if (keys > 0) lit.usage = plural(keys, 'key needs', 'keys need') + ' you';
  return lit;
}

/** The line under each sign, from what the API returned; a plain word while it loads. */
export function stationStatus(id: Station['id'], d: PortData): string {
  switch (id) {
    case 'boards': {
      if (!d.sources) return 'Loading';
      const on = d.sources.sources.filter((s) => s.enabled).length;
      return d.sources.sources.length === 0 ? 'None yet' : `${on} of ${d.sources.sources.length} on`;
    }
    case 'lamp':
      return d.accentLabel;
    case 'cv':
      if (!d.cvTemplates) return 'Loading';
      return d.cvTemplates.templates.length
        ? plural(d.cvTemplates.templates.length, 'template', 'templates')
        : 'No template yet';
    case 'cover':
      if (!d.templates) return 'Loading';
      return d.templates.templates.length
        ? plural(d.templates.templates.length, 'template', 'templates')
        : 'No template yet';
    case 'facts':
      return d.facts ? `${d.facts.total} kept` : 'Loading';
    case 'usage': {
      if (!d.usage) return 'Loading';
      const left = iceLeft(d.usage);
      return left === null ? 'Not counted yet' : `${Math.round(left * 100)}% left today`;
    }
    case 'scan':
      return 'Scan the boards';
    case 'read':
      return 'Read new ones';
  }
}

export interface HeadInput {
  lineTotal: number;
  hold: number;
  nearTotal: number;
  sent: number;
  replied: number;
  bottle: Application | null;
  bottleRead: boolean;
  /** Out at sea: sent and not answered yet, and how many of those are due a nudge. */
  drifting: number;
  nudges: number;
  /** The Horizon: how many reached the edge, and how long the oldest has been quiet. */
  edge: number;
  edgeDays: number;
  /** The Sky: new postings this week, and what a usual week brings (null before there is history). */
  tideWeek: number;
  tideUsual: number | null;
  /** The Deep: how many jobs are under the Shallows, and whether their weights are still being read. */
  deepTotal: number;
  deepReading: boolean;
  /** The Seabed: how many you passed on, and how many sent ones closed. */
  passed: number;
  closed: number;
  loading: boolean;
}

/** What the heading says at each place. Counts only, from the API. */
export function headFor(place: Place, d: HeadInput): { title: string; sub: string } {
  if (d.loading) return { title: 'Reading the water', sub: 'Your jobs are on their way' };
  switch (place) {
    case 'sky': {
      const n = plural(d.tideWeek, 'new posting', 'new postings');
      if (d.tideUsual === null)
        return { title: `${n} this week`, sub: 'A few more weeks will show what is usual' };
      const word = tideWord(d.tideWeek, d.tideUsual);
      const title =
        word === 'low'
          ? 'Low tide this week'
          : word === 'high'
            ? 'High tide this week'
            : 'A usual tide this week';
      return { title, sub: `${n}. A usual week brings about ${d.tideUsual}.` };
    }
    case 'port':
      return { title: 'Your gear', sub: 'Tap a building to see or change it' };
    case 'shore':
      if (d.bottle && !d.bottleRead)
        return { title: 'A bottle washed in', sub: 'Tap it to see who wrote back' };
      if (d.sent === 0) return { title: 'Nothing sent yet', sub: 'Footprints start when you send one' };
      return { title: `${d.sent} sent, ${d.replied} replied`, sub: 'The stakes count how far each one got' };
    case 'surface':
      if (d.lineTotal === 0)
        return {
          title: 'Nothing on your line',
          sub: d.hold ? `${d.hold} in the hold` : 'New jobs float up as they are read',
        };
      return {
        title: `${d.lineTotal} on your line`,
        sub: d.hold ? `${d.hold} in the hold · tap a float to reel it in` : 'Tap a float to reel it in',
      };
    case 'sea':
      if (d.drifting === 0) return { title: 'No bottles out yet', sub: 'Each one you send drifts out here' };
      return {
        title: plural(d.drifting, 'bottle drifting', 'bottles drifting'),
        sub:
          d.nudges === 0
            ? 'None is due a nudge yet'
            : d.nudges === 1
              ? 'One is due a nudge'
              : `${d.nudges} are due a nudge`,
      };
    case 'horizon':
      if (d.edge === 0)
        return { title: 'Nothing at the edge', sub: `Bottles quiet for ${QUIET_DAYS / 7} weeks end up here` };
      return {
        title: `${driftLabel(d.edgeDays)} quiet`,
        sub: d.edge === 1 ? 'One bottle reached the edge' : `${d.edge} bottles reached the edge`,
      };
    case 'shallows':
      if (d.nearTotal === 0)
        return {
          title: 'Nothing just under your line',
          sub: `Jobs matching ${SHALLOW} to ${LINE - 1} wait here`,
        };
      return { title: `${d.nearTotal} just under your line`, sub: 'Tap a stone to see what holds it' };
    case 'deep': {
      if (d.deepTotal === 0)
        return { title: 'Nothing in the deep', sub: `Jobs matching 1 to ${SHALLOW - 1} wait here` };
      const n = plural(d.deepTotal, 'job', 'jobs');
      if (d.deepReading) return { title: 'Reading what keeps them down', sub: `${n} under the shallows` };
      return {
        title: 'What keeps them down',
        sub: `${n} under the shallows · tap a weight to see what it holds`,
      };
    }
    case 'seabed': {
      if (d.passed + d.closed === 0)
        return { title: 'Nothing let go yet', sub: 'Jobs you pass on and ones that close rest here' };
      const parts = [
        d.passed ? `${d.passed} you passed on` : '',
        d.closed ? `${d.closed} that closed` : '',
      ].filter(Boolean);
      return { title: 'Let go', sub: `${parts.join(', ')}. Nothing here asks anything of you.` };
    }
  }
}
