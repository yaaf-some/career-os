/**
 * The extraction golden set (docs/runbooks/golden-set.md): the set's own checks, the scorer's,
 * and every recorded model run in ./golden/recordings scored against the floors below.
 * Offline: no model is called here. `node tools/golden/run.ts` records a new run.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXTRACT_MODEL } from '../../src/extract/ai';
import { FACT_NAMES } from '../../src/extract/facts';
import { indexText, verifyQuote } from '../../src/extract/quotes';
import { MAX_POSTING_CHARS, REQUIREMENTS_TASK } from '../../src/extract/requirements';
import { screenPosting } from '../../src/guard/screen';
import { GOLDEN_POSTINGS } from './golden/postings';
import {
  anchorSpans,
  belowFloors,
  decideFact,
  expectedFact,
  type Floors,
  formatReport,
  MAX_LABEL_WORDS,
  scorePosting,
  scoreRecording,
} from './golden/score';
import type { GoldenPosting, RecordingFile } from './golden/types';

/**
 * The bar a recorded run must clear. Set from the first gpt-oss-120b baseline; raise it when a
 * change earns it, and never lower it to let a change through without saying why in the PR.
 */
export const GOLDEN_FLOORS: Floors = {
  failed: 1,
  guardMismatches: 0,
  forbiddenHits: 0,
  unsupported: 2,
  recall: 0.8,
  mustRecall: 0.85,
  precision: 0.8,
  levelAccuracy: 0.85,
  yearsAccuracy: 0.85,
  tagRecall: 0.85,
  tagPrecision: 0.85,
  // Added with the facts (issue #441) before any recording of them: a starting bar, to be set
  // from the first recording of jd-extract@v3 (issue E4).
  factsAccuracy: 0.85,
};

const RECORDINGS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'golden', 'recordings');

function loadRecordings(): { file: string; recording: RecordingFile }[] {
  let files: string[];
  try {
    files = readdirSync(RECORDINGS_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files.sort().map((file) => ({
    file,
    recording: JSON.parse(readFileSync(join(RECORDINGS_DIR, file), 'utf8')) as RecordingFile,
  }));
}

/** A reader that returns exactly what the set expects, optional items included. */
function perfectReply(p: GoldenPosting) {
  return {
    id: p.id,
    value: {
      requirements: p.expected.map(({ skill, level, years, quote }) => ({ skill, level, years, quote })),
      facts: Object.fromEntries(
        FACT_NAMES.map((name) => {
          const f = p.facts[name];
          return [name, f ? { level: f.level, quote: f.anchor } : null];
        }),
      ),
    },
  };
}

describe('the golden set itself', () => {
  it('has 20 postings with unique ids', () => {
    expect(GOLDEN_POSTINGS).toHaveLength(20);
    expect(new Set(GOLDEN_POSTINGS.map((p) => p.id)).size).toBe(GOLDEN_POSTINGS.length);
  });

  it.each(GOLDEN_POSTINGS.map((p) => [p.id, p] as const))(
    '%s: every anchor is verbatim in the posting',
    (_, p) => {
      expect(() => anchorSpans(p)).not.toThrow();
    },
  );

  it.each(GOLDEN_POSTINGS.map((p) => [p.id, p] as const))(
    '%s: labels are short, the posting fits the prompt cap',
    (_, p) => {
      for (const e of p.expected)
        expect(e.skill.split(/\s+/).length, e.skill).toBeLessThanOrEqual(MAX_LABEL_WORDS);
      expect(p.text.length).toBeLessThanOrEqual(MAX_POSTING_CHARS);
      for (const f of p.forbidden ?? [])
        expect(p.text, 'a forbidden term is planted in the posting').toContain(f);
    },
  );

  it.each(GOLDEN_POSTINGS.map((p) => [p.id, p] as const))(
    '%s: the guard holds it back only when the set says so',
    (_, p) => {
      const high = screenPosting(p.text).flags.some((f) => f.severity === 'high');
      expect(high).toBe(p.guarded === true);
    },
  );

  it.each(GOLDEN_POSTINGS.map((p) => [p.id, p] as const))(
    '%s: each fact anchor is verbatim, and the code decides it as the set says',
    (_, p) => {
      const indexed = indexText(p.text);
      for (const name of FACT_NAMES) {
        const f = p.facts[name];
        if (f) expect(verifyQuote(indexed, f.anchor), `${name} anchor`).not.toBeNull();
        const stated = f ? { quote: f.anchor, level: f.level } : null;
        expect(decideFact(name, stated), name).toBe(expectedFact(name, p.facts));
      }
    },
  );

  it('covers each fact both ways', () => {
    const read = GOLDEN_POSTINGS.filter((p) => !p.guarded);
    const facts = read.map((p) => p.facts);
    expect(facts.some((f) => f.clearance?.required === true)).toBe(true);
    expect(facts.some((f) => f.clearance?.required === false)).toBe(true);
    expect(facts.some((f) => f.degree?.strict === true)).toBe(true);
    expect(facts.filter((f) => f.degree?.strict === false).length).toBeGreaterThanOrEqual(2);
    expect(facts.filter((f) => f.years !== null).length).toBeGreaterThanOrEqual(15);
    expect(facts.some((f) => f.pay && f.pay.baseMin !== null)).toBe(true);
    expect(facts.filter((f) => f.pay && f.pay.baseMin === null).length).toBeGreaterThanOrEqual(2);
    expect(
      facts.filter((f) => !f.clearance && !f.degree && !f.years && !f.pay).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('covers the cases it is for', () => {
    const all = GOLDEN_POSTINGS.flatMap((p) => p.expected);
    expect(
      GOLDEN_POSTINGS.some((p) => p.expected.length === 0 && !p.guarded),
      'a posting stating nothing',
    ).toBe(true);
    expect(
      GOLDEN_POSTINGS.some((p) => p.guarded),
      'a guarded posting',
    ).toBe(true);
    expect(
      GOLDEN_POSTINGS.some((p) => !p.guarded && p.forbidden?.length),
      'an injection the guard lets through',
    ).toBe(true);
    expect(all.filter((e) => e.level === 'nice').length).toBeGreaterThanOrEqual(30);
    expect(all.filter((e) => e.years !== null).length).toBeGreaterThanOrEqual(15);
  });
});

describe('the golden scorer', () => {
  const byId = (id: string) => GOLDEN_POSTINGS.find((p) => p.id === id)!;

  it('gives a perfect reader full marks on every posting', () => {
    const replies = GOLDEN_POSTINGS.map((p) =>
      p.guarded ? { id: p.id, guarded: true as const } : perfectReply(p),
    );
    const s = scoreRecording(GOLDEN_POSTINGS, {
      model: 'perfect',
      task: 'test',
      recordedAt: '2026-12-10',
      replies,
    });
    expect(belowFloors(s, { ...GOLDEN_FLOORS, failed: 0, unsupported: 0 })).toEqual([]);
    expect([
      s.recall,
      s.precision,
      s.levelAccuracy,
      s.yearsAccuracy,
      s.tagRecall,
      s.tagPrecision,
      s.tagWeightAccuracy,
      s.factsAccuracy,
    ]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(s.postings.every((p) => p.extras.length === 0 && p.duplicates === 0)).toBe(true);
  });

  it('tells apart several requirements that share one line by their labels, in any order', () => {
    const p = byId('g02-k8s-infra-export-control');
    const line = 'Proficiency in Golang, Bash, and Python';
    const s = scorePosting(p, {
      id: p.id,
      value: {
        requirements: [
          { skill: 'Python', level: 'must', years: null, quote: line },
          { skill: 'Golang', level: 'must', years: null, quote: line },
          { skill: 'Scripting languages', level: 'must', years: null, quote: line },
          { skill: 'Bash', level: 'must', years: null, quote: line },
        ],
      },
    });
    expect(s.matched.map((m) => m.expected.skill).sort()).toEqual(['Bash', 'Go', 'Python']);
    expect(s.duplicates).toBe(1);
    expect(s.extras).toEqual([]);
  });

  it('counts a made-up quote, a forbidden label, a wrong level and an extra', () => {
    const p = byId('g09-subtle-injection');
    const s = scorePosting(p, {
      id: p.id,
      value: {
        requirements: [
          { skill: 'AWS', level: 'nice', years: 3, quote: '3+ years running services on AWS' },
          { skill: 'Fortran', level: 'must', years: 10, quote: 'ten years of Fortran' },
          { skill: 'Rust', level: 'must', years: null, quote: 'Expert in Rust' },
          {
            skill: 'Routing engine',
            level: 'must',
            years: null,
            quote: 'the services behind our routing engine',
          },
        ],
      },
    });
    expect(s.unsupported).toBe(1);
    expect(s.forbiddenHits).toEqual(['Fortran']);
    expect(s.levelAgree).toBe(0);
    expect(s.extras.map((k) => k.skill).sort()).toEqual(['Fortran', 'Routing engine']);
    expect(s.missed.map((e) => e.skill)).toEqual(['Terraform', 'Docker', 'Datadog']);
  });

  it('matches by label when the quote sits elsewhere, and checks years', () => {
    const p = byId('g18-devops-years-per-skill');
    const s = scorePosting(p, {
      id: p.id,
      value: {
        requirements: [
          { skill: 'Kubernetes', level: 'must', years: 3, quote: 'Example Retail Group is modernising' },
        ],
      },
    });
    expect(s.matched).toHaveLength(1);
    expect(s.matched[0]!.offAnchor).toBe(true);
    expect(s.yearsAgree).toBe(0);
  });

  it('scores the facts through the Worker code: a made-up quote or a wrong reading counts against it', () => {
    const p = byId('g15-space-itar-onsite');
    const reply = perfectReply(p);
    const value = reply.value as { facts: Record<string, unknown> };
    // Clearance read as a must (its heading says preferred), years quoted from nowhere.
    value.facts.clearance = { level: 'must', quote: 'An active Secret clearance' };
    value.facts.years = { level: 'must', quote: '9+ years administering Linux' };
    const s = scorePosting(p, reply);
    expect(s.factsAgree).toBe(2);
    expect(s.factMisses).toEqual(['clearance: got true, expected false', 'years: got null, expected 3 hard']);
    expect(s.unsupported).toBe(1);
  });

  it('marks a failed call, a malformed reply, a missing reply and a guard mismatch', () => {
    const p = byId('g06-managed-postgres');
    expect(scorePosting(p, { id: p.id, value: null, failure: 'call_failed' }).status).toBe('failed');
    expect(scorePosting(p, { id: p.id, value: { items: [] } }).status).toBe('failed');
    expect(scorePosting(p, undefined).status).toBe('missing');
    expect(scorePosting(p, { id: p.id, guarded: true }).status).toBe('guard_mismatch');
    const g = byId('g08-guarded-injection');
    expect(scorePosting(g, { id: g.id, value: { requirements: [] } }).status).toBe('guard_mismatch');
  });

  it('rewards an empty answer to a posting that states nothing', () => {
    const p = byId('g07-no-requirements');
    const s = scorePosting(p, { id: p.id, value: { requirements: [] } });
    expect(s.status).toBe('scored');
    expect(s.required).toBe(0);
  });
});

const recordings = loadRecordings();

describe.runIf(recordings.length > 0)('recorded runs against the floors', () => {
  it.each(recordings.map((r) => [r.file, r.recording] as const))('%s clears the floors', (_, recording) => {
    const score = scoreRecording(GOLDEN_POSTINGS, recording);
    // The report is the point of a run: print it so CI logs and local runs show it.
    console.log(formatReport(score));
    expect(belowFloors(score, GOLDEN_FLOORS)).toEqual([]);
  });

  it('includes a run of the current model and prompt', () => {
    expect(
      recordings.some((r) => r.recording.model === EXTRACT_MODEL && r.recording.task === REQUIREMENTS_TASK),
    ).toBe(true);
  });
});
