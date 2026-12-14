import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Application, JobFit } from '../api/api';
import { hintDone, hintSeen } from '../app/world/hints';
import { NOTE_DECIDE, noteMove } from '../app/world/Note';
import { fitWords, HIGH_FIT, keptOf, noteFacts } from '../app/world/scene';

const dir = resolve(__dirname, '../app/world');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');

describe('fit in words', () => {
  it('never says a number, and steps up with the score', () => {
    expect(fitWords(65)).toBe('worth a look');
    expect(fitWords(74.9)).toBe('worth a look');
    expect(fitWords(75)).toBe('a good match');
    expect(fitWords(84)).toBe('a good match');
    expect(fitWords(85)).toBe('a strong match');
    expect(fitWords(99)).toBe('a strong match');
    for (const s of [65, 80, 92, null, undefined]) expect(fitWords(s)).not.toMatch(/\d/);
  });

  it('puts fish around a float at the same line the words call strong', () => {
    expect(HIGH_FIT).toBe(85);
    expect(fitWords(HIGH_FIT)).toBe('a strong match');
  });
});

const strip = (skill: string, coverage: 'covered' | 'missing' | 'stretch' | 'unknown') => ({
  skill,
  coverage,
  level: 'must' as const,
});

describe('the two facts on a note', () => {
  it('are the first two skills your facts cover, in order', () => {
    const fit = {
      strip: [
        strip('Go', 'missing'),
        strip('Linux', 'covered'),
        strip('Kubernetes', 'covered'),
        strip('AWS', 'covered'),
      ],
    } as unknown as JobFit;
    expect(noteFacts(fit).map((f) => f.skill)).toEqual(['Linux', 'Kubernetes']);
  });

  it('are fewer, or none, when fewer are covered or the fit is not read yet', () => {
    const one = { strip: [strip('Linux', 'covered'), strip('Go', 'stretch')] } as unknown as JobFit;
    expect(noteFacts(one).map((f) => f.skill)).toEqual(['Linux']);
    expect(noteFacts(undefined)).toEqual([]);
  });
});

const app = (id: string, stage: Application['stage'], at: string) =>
  ({
    applicationId: id,
    jobId: `job-${id}`,
    company: 'Co',
    title: 'Role',
    stage,
    lastActivityAt: at,
  }) as Application;

describe("the cabin's index", () => {
  it('lists what you kept and have not sent, the latest first', () => {
    const kept = keptOf([
      app('a', 'shortlisted', '2026-12-01T10:00:00Z'),
      app('b', 'applied', '2026-12-05T10:00:00Z'),
      app('c', 'shortlisted', '2026-12-03T10:00:00Z'),
      app('d', 'closed', '2026-12-06T10:00:00Z'),
    ]);
    expect(kept.map((k) => k.applicationId)).toEqual(['c', 'a']);
  });
});

describe('what a released touch means for a note', () => {
  it('pushed up keeps, pulled down lets go, swiped aside hangs back, and less settles', () => {
    expect(noteMove(0, -NOTE_DECIDE)).toBe('keep');
    expect(noteMove(10, -200)).toBe('keep');
    expect(noteMove(0, NOTE_DECIDE)).toBe('letgo');
    expect(noteMove(-12, 220)).toBe('letgo');
    expect(noteMove(NOTE_DECIDE + 1, 20)).toBe('hang');
    expect(noteMove(-160, -40)).toBe('hang');
    expect(noteMove(0, -(NOTE_DECIDE - 1))).toBe('stay');
    expect(noteMove(40, 40)).toBe('stay');
  });

  it('a mostly sideways swipe hangs back even when it also drifts up', () => {
    expect(noteMove(150, -100)).toBe('hang');
    expect(noteMove(100, -150)).toBe('keep');
  });
});

describe('first-time hints', () => {
  beforeEach(() => localStorage.clear());

  it('show until done, then never again in this browser', () => {
    expect(hintSeen('note')).toBe(false);
    hintDone('note');
    expect(hintSeen('note')).toBe(true);
    expect(hintSeen('other')).toBe(false);
  });

  it('survive storage that is blocked or holds nonsense', () => {
    localStorage.setItem('career-os:hints', '{not json');
    expect(hintSeen('note')).toBe(false);
    localStorage.setItem('career-os:hints', '"a string"');
    expect(hintSeen('note')).toBe(false);
  });
});

describe('the deck sheet is gone, the wet note stands in for it', () => {
  it('the world renders the note and the logbook index, not the old sheet', () => {
    const world = read('World.tsx');
    expect(world).toContain('<WetNote');
    expect(world).toContain('<Logbook');
    expect(world).not.toContain('CatchLog');
    expect(read('Logbooks.tsx')).not.toContain('On your deck');
  });

  it('a float tag says the role, the company, where and when: no score on its face', () => {
    const surface = read('Surface.tsx');
    expect(surface).not.toContain('w-float-score');
    expect(surface).not.toContain('matchScore}');
    expect(surface).toContain('<TagText job={job} />');
    // The same words are the tag's name, so nothing is read twice.
    expect(surface).not.toMatch(/className="vh"> at /);
  });

  it('the boat carries no HOLD label, its cabin window warms and the cabin opens the logbook', () => {
    const boat = read('Boat.tsx');
    expect(boat).not.toContain('HOLD');
    expect(boat).toMatch(/className="w-cabin"/);
    expect(boat).toMatch(/opacity=\{Math\.min\(0\.9, 0\.25 \+ hold \* 0\.1\)\}/);
  });

  it('the note and the index are modal dialogs, so the camera cannot move while one is open', () => {
    const note = read('Note.tsx');
    expect(note.match(/showModal/g)?.length).toBeGreaterThanOrEqual(2);
    expect(note).toMatch(/onCancel=/);
    // Keep, let go and hang back are real controls too, so no gesture is ever required.
    for (const name of ['Keep it in the logbook', 'Let it go', 'Hang it back']) expect(note).toContain(name);
  });

  it('reduced motion drops the drips, the cast and every entrance', () => {
    const css = read('world.css');
    const rule = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(rule).toMatch(/\.w-note-veil, \.w-note, \.w-page, \.w-drip, \.w-cast, \.w-lure, \.w-fish svg/);
  });
});
