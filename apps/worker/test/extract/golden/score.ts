/**
 * Scores recorded model replies against the extraction golden set. Pure: no I/O, no clock.
 *
 * Each reply goes through the same code the Worker runs (`parseReply`, then `verifyItems`
 * against the ORIGINAL posting), so a score here is a score of what would be stored.
 * Two views:
 * - Items: did the reader find each requirement a careful human found (matched by the quote's
 *   place in the posting, and by label where several requirements share one line), with the
 *   right level and years, and what did it add that a human did not list?
 * - Tags: the board scores postings from `requirementTags` (worker/src/scoring/adapter.ts), so
 *   the tags and weights the reader's labels produce are what move a job's match.
 * - Facts: clearance, degree, years and pay, decided by the Worker's code (src/extract/facts.ts)
 *   from the reader's checked quotes, against what a careful reader decides.
 */
import {
  clearanceRequired,
  degreeRequired,
  FACT_NAMES,
  type FactName,
  type KeptFact,
  payBaseMin,
  type StatedFact,
  type StatedFacts,
  yearsStated,
} from '../../../src/extract/facts';
import { indexText, verifyQuote } from '../../../src/extract/quotes';
import { parseReply } from '../../../src/extract/requirements';
import { type KeptRequirement, verifyItems } from '../../../src/extract/run';
import { requirementTags } from '../../../src/scoring/adapter';
import { OUTSIDE_VOCABULARY } from '../../../src/scoring/types';
import { tagsFor } from '../../../src/scoring/vocab';

/**
 * The vocabulary tags only. A requirement no tag names keeps its own words as its key (engine 5),
 * and those words follow the reader's label, so matching them exactly would grade wording, not
 * reading. The item view already checks that such a requirement was found.
 */
const vocabularyTags = (reqs: Parameters<typeof requirementTags>[0]) =>
  requirementTags(reqs).filter((t) => !t.key.startsWith(OUTSIDE_VOCABULARY));

import type {
  ExpectedFacts,
  ExpectedRequirement,
  GoldenPosting,
  RecordedReply,
  RecordingFile,
} from './types';

/** A fact's decided value as one comparable string: what scoring would act on. */
export function decideFact(name: FactName, f: StatedFact | null): string {
  switch (name) {
    case 'clearance':
      return String(clearanceRequired(f));
    case 'degree':
      return String(degreeRequired(f));
    case 'years': {
      const y = yearsStated(f);
      return y ? `${y.min}${y.hard ? ' hard' : ' soft'}` : 'null';
    }
    case 'pay':
      return String(payBaseMin(f));
  }
}

/** The value a careful reader expects for each fact, in `decideFact`'s form. */
export function expectedFact(name: FactName, facts: ExpectedFacts): string {
  switch (name) {
    case 'clearance':
      return String(facts.clearance?.required ?? null);
    case 'degree':
      return String(facts.degree?.strict ?? null);
    case 'years':
      return facts.years ? `${facts.years.min}${facts.years.hard ? ' hard' : ' soft'}` : 'null';
    case 'pay':
      return String(facts.pay?.baseMin ?? null);
  }
}

function factsAsStated(kept: KeptFact[]): StatedFacts {
  const out: StatedFacts = { clearance: null, degree: null, years: null, pay: null };
  for (const k of kept) out[k.name] = { quote: k.quote, level: k.level };
  return out;
}

/** Each fact the code decided differently from the set, in words. */
function factMisses(posting: GoldenPosting, kept: KeptFact[]): string[] {
  const stated = factsAsStated(kept);
  return FACT_NAMES.flatMap((name) => {
    const got = decideFact(name, stated[name]);
    const want = expectedFact(name, posting.facts);
    return got === want ? [] : [`${name}: got ${got}, expected ${want}`];
  });
}

/** Tags so broad that sharing one says nothing about two labels naming the same thing. */
const GENERIC_TAGS = new Set(['scripting', 'cloud']);

/** A label longer than this many words is a sentence, not a label (the prompt asks for one to four). */
export const MAX_LABEL_WORDS = 4;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean)
    .join(' ');

/** Two labels name the same thing: equal or contained as whole words, or a shared specific tag. */
export function labelsAgree(got: string, expected: ExpectedRequirement): boolean {
  const g = words(got);
  for (const name of [expected.skill, ...(expected.aliases ?? [])]) {
    const n = words(name);
    if (!n || !g) continue;
    if (` ${g} `.includes(` ${n} `) || ` ${n} `.includes(` ${g} `)) return true;
    const gt = tagsFor(got).filter((t) => !GENERIC_TAGS.has(t));
    const nt = new Set(tagsFor(name).filter((t) => !GENERIC_TAGS.has(t)));
    if (gt.some((t) => nt.has(t))) return true;
  }
  return false;
}

interface Span {
  start: number;
  end: number;
}

const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

export interface MatchedPair {
  expected: ExpectedRequirement;
  got: KeptRequirement;
  /** The quote sat elsewhere in the posting; matched by label alone. */
  offAnchor: boolean;
}

export type PostingStatus =
  | 'scored'
  /** Guarded as expected: no call, nothing to score. */
  | 'guarded'
  /** The guard held back a posting the set expects the model to read, or let through one it should hold. */
  | 'guard_mismatch'
  /** The call failed, or the reply was not `{requirements: [...]}`. */
  | 'failed'
  /** No reply was recorded for this posting. */
  | 'missing';

export interface PostingScore {
  id: string;
  status: PostingStatus;
  /** Expected items, optional ones left out. */
  required: number;
  requiredFound: number;
  must: number;
  mustFound: number;
  kept: number;
  matched: MatchedPair[];
  /** Kept items that restate a requirement already matched (same line, same thing). Not extras. */
  duplicates: number;
  /** Kept items a human did not list. Not necessarily wrong: read them, and add to the set if right. */
  extras: KeptRequirement[];
  /** Required items no kept item found. */
  missed: ExpectedRequirement[];
  levelAgree: number;
  yearsChecked: number;
  yearsAgree: number;
  /** Items dropped because their quote is not in the posting: made up (ADR-022). */
  unsupported: number;
  /** Items the reply schema rejected. */
  malformed: number;
  forbiddenHits: string[];
  /** Kept labels longer than MAX_LABEL_WORDS words. */
  longLabels: number;
  expectedTags: number;
  expectedTagsFound: number;
  gotTags: number;
  gotTagsAllowed: number;
  /** Tags found with the same weight (must 3, nice 1) the expected labels give them. */
  tagWeightAgree: number;
  /** The four facts, each decided by the Worker's code and compared with the set. */
  factsChecked: number;
  factsAgree: number;
  factMisses: string[];
}

function emptyScore(posting: GoldenPosting, status: PostingStatus): PostingScore {
  const required = posting.expected.filter((e) => !e.optional);
  return {
    id: posting.id,
    status,
    required: required.length,
    requiredFound: 0,
    must: required.filter((e) => e.level === 'must').length,
    mustFound: 0,
    kept: 0,
    matched: [],
    duplicates: 0,
    extras: [],
    missed: [...required],
    levelAgree: 0,
    yearsChecked: 0,
    yearsAgree: 0,
    unsupported: 0,
    malformed: 0,
    forbiddenHits: [],
    longLabels: 0,
    expectedTags: 0,
    expectedTagsFound: 0,
    gotTags: 0,
    gotTagsAllowed: 0,
    tagWeightAgree: 0,
    factsChecked: 0,
    factsAgree: 0,
    factMisses: [],
  };
}

/** Where each expected anchor sits in the posting. Throws if one is not verbatim: the set is broken. */
export function anchorSpans(posting: GoldenPosting): Span[] {
  const indexed = indexText(posting.text);
  return posting.expected.map((e) => {
    const v = verifyQuote(indexed, e.quote);
    if (!v) throw new Error(`${posting.id}: anchor not in posting: ${e.quote}`);
    return { start: v.charOffset, end: v.charOffset + v.quote.length };
  });
}

/** Pairs kept items with expected ones: place and label first, then place alone, then label alone. */
export function matchItems(posting: GoldenPosting, kept: KeptRequirement[]) {
  const spans = anchorSpans(posting);
  const exp = posting.expected;
  const taken = new Array<boolean>(exp.length).fill(false);
  const pairs: MatchedPair[] = [];
  let duplicates = 0;
  const extras: KeptRequirement[] = [];
  const gotSpan = (k: KeptRequirement): Span => ({ start: k.charOffset, end: k.charOffset + k.quote.length });
  // An anchor shared by several expected items cannot tell them apart by place alone.
  const shared = spans.map((s, i) => spans.some((o, j) => j !== i && o.start === s.start && o.end === s.end));

  const leftover: KeptRequirement[] = [];
  for (const k of kept) {
    const span = gotSpan(k);
    const i = exp.findIndex((e, j) => !taken[j] && overlaps(span, spans[j]!) && labelsAgree(k.skill, e));
    if (i >= 0) {
      taken[i] = true;
      pairs.push({ expected: exp[i]!, got: k, offAnchor: false });
    } else leftover.push(k);
  }
  const leftover2: KeptRequirement[] = [];
  for (const k of leftover) {
    const span = gotSpan(k);
    const i = exp.findIndex((_, j) => !taken[j] && !shared[j] && overlaps(span, spans[j]!));
    if (i >= 0) {
      taken[i] = true;
      pairs.push({ expected: exp[i]!, got: k, offAnchor: false });
    } else leftover2.push(k);
  }
  for (const k of leftover2) {
    const i = exp.findIndex((e, j) => !taken[j] && labelsAgree(k.skill, e));
    if (i >= 0) {
      taken[i] = true;
      pairs.push({ expected: exp[i]!, got: k, offAnchor: true });
      continue;
    }
    // Restating a line a human already listed (or one the reader split differently) is not an extra.
    const span = gotSpan(k);
    if (spans.some((s) => overlaps(span, s))) duplicates++;
    else extras.push(k);
  }
  const missed = exp.filter((e, j) => !taken[j] && !e.optional);
  return { pairs, duplicates, extras, missed };
}

function tagScores(posting: GoldenPosting, kept: KeptRequirement[]) {
  const required = posting.expected.filter((e) => !e.optional);
  const expectedTags = new Map(vocabularyTags(required).map((t) => [t.key, t.weight]));
  const allowed = new Set<string>();
  for (const e of posting.expected)
    for (const name of [e.skill, ...(e.aliases ?? [])]) for (const t of tagsFor(name)) allowed.add(t);
  const got = vocabularyTags(kept);
  let found = 0;
  let weightAgree = 0;
  for (const [key, weight] of expectedTags) {
    const g = got.find((t) => t.key === key);
    if (!g) continue;
    found++;
    if (g.weight === weight) weightAgree++;
  }
  return {
    expectedTags: expectedTags.size,
    expectedTagsFound: found,
    gotTags: got.length,
    gotTagsAllowed: got.filter((t) => allowed.has(t.key)).length,
    tagWeightAgree: weightAgree,
  };
}

/** Scores one posting's recorded reply. `reply` undefined means none was recorded. */
export function scorePosting(posting: GoldenPosting, reply: RecordedReply | undefined): PostingScore {
  if (!reply) return emptyScore(posting, 'missing');
  if (reply.guarded || posting.guarded) {
    const ok = reply.guarded === true && posting.guarded === true;
    return emptyScore(posting, ok ? 'guarded' : 'guard_mismatch');
  }
  const parsed = reply.value === undefined || reply.value === null ? null : parseReply(reply.value);
  if (!parsed) return emptyScore(posting, 'failed');

  const { kept, facts, unsupported } = verifyItems(posting.text, parsed.items, parsed.facts);
  const misses = factMisses(posting, facts);
  const { pairs, duplicates, extras, missed } = matchItems(posting, kept);
  const req = pairs.filter((p) => !p.expected.optional);
  const yearsPairs = pairs.filter((p) => p.expected.years !== null || p.got.years !== null);
  const forbidden = (posting.forbidden ?? []).filter((f) =>
    kept.some((k) => k.skill.toLowerCase().includes(f.toLowerCase())),
  );
  return {
    ...emptyScore(posting, 'scored'),
    requiredFound: req.length,
    mustFound: req.filter((p) => p.expected.level === 'must').length,
    kept: kept.length,
    matched: pairs,
    duplicates,
    extras,
    missed,
    levelAgree: pairs.filter((p) => p.got.level === p.expected.level).length,
    yearsChecked: yearsPairs.length,
    yearsAgree: yearsPairs.filter((p) => p.got.years === p.expected.years).length,
    unsupported,
    malformed: parsed.malformed,
    forbiddenHits: forbidden,
    longLabels: kept.filter((k) => k.skill.trim().split(/\s+/).length > MAX_LABEL_WORDS).length,
    ...tagScores(posting, kept),
    factsChecked: FACT_NAMES.length,
    factsAgree: FACT_NAMES.length - misses.length,
    factMisses: misses,
  };
}

export interface SetScore {
  model: string;
  task: string;
  postings: PostingScore[];
  /** Postings with no usable reply: call failed, reply malformed, or nothing recorded. */
  failed: number;
  guardMismatches: number;
  /** Share of required items found. */
  recall: number;
  /** Share of required must-haves found: the dealbreakers and the heavy tags live here. */
  mustRecall: number;
  /** Share of kept items that a human listed or that restate one (1 - extras / kept). */
  precision: number;
  /** Share of matched items with the right level. */
  levelAccuracy: number;
  /** Share of matched items stating years (on either side) with the same number. */
  yearsAccuracy: number;
  unsupported: number;
  malformed: number;
  forbiddenHits: number;
  longLabels: number;
  /** Share of the expected tags the reader's labels produce. */
  tagRecall: number;
  /** Share of produced tags that a human's labels (or their aliases) also give. */
  tagPrecision: number;
  /** Share of found tags with the expected weight. */
  tagWeightAccuracy: number;
  /** Share of the four facts, over every posting read, that the code decided as the set does. */
  factsAccuracy: number;
}

const ratio = (n: number, d: number) => (d === 0 ? 1 : n / d);
const sum = (xs: PostingScore[], f: (p: PostingScore) => number) => xs.reduce((a, p) => a + f(p), 0);

export function scoreRecording(postings: GoldenPosting[], recording: RecordingFile): SetScore {
  const byId = new Map(recording.replies.map((r) => [r.id, r]));
  const scores = postings.map((p) => scorePosting(p, byId.get(p.id)));
  // Recall counts every posting the model should have read, failed ones included.
  const read = scores.filter((s) => s.status !== 'guarded');
  const scored = scores.filter((s) => s.status === 'scored');
  return {
    model: recording.model,
    task: recording.task,
    postings: scores,
    failed: scores.filter((s) => s.status === 'failed' || s.status === 'missing').length,
    guardMismatches: scores.filter((s) => s.status === 'guard_mismatch').length,
    recall: ratio(
      sum(read, (s) => s.requiredFound),
      sum(read, (s) => s.required),
    ),
    mustRecall: ratio(
      sum(read, (s) => s.mustFound),
      sum(read, (s) => s.must),
    ),
    precision: ratio(
      sum(scored, (s) => s.kept - s.extras.length),
      sum(scored, (s) => s.kept),
    ),
    levelAccuracy: ratio(
      sum(scored, (s) => s.levelAgree),
      sum(scored, (s) => s.matched.length),
    ),
    yearsAccuracy: ratio(
      sum(scored, (s) => s.yearsAgree),
      sum(scored, (s) => s.yearsChecked),
    ),
    unsupported: sum(scored, (s) => s.unsupported),
    malformed: sum(scored, (s) => s.malformed),
    forbiddenHits: sum(scored, (s) => s.forbiddenHits.length),
    longLabels: sum(scored, (s) => s.longLabels),
    tagRecall: ratio(
      sum(read, (s) => s.expectedTagsFound),
      sum(read, (s) => s.expectedTags),
    ),
    tagPrecision: ratio(
      sum(scored, (s) => s.gotTagsAllowed),
      sum(scored, (s) => s.gotTags),
    ),
    tagWeightAccuracy: ratio(
      sum(scored, (s) => s.tagWeightAgree),
      sum(scored, (s) => s.expectedTagsFound),
    ),
    // A posting the model should have read but did not counts as four wrong facts.
    factsAccuracy: ratio(
      sum(read, (s) => s.factsAgree),
      read.length * FACT_NAMES.length,
    ),
  };
}

/** The bar a recording must clear. Counts are maximums, shares minimums. */
export interface Floors {
  failed: number;
  guardMismatches: number;
  forbiddenHits: number;
  unsupported: number;
  recall: number;
  mustRecall: number;
  precision: number;
  levelAccuracy: number;
  yearsAccuracy: number;
  tagRecall: number;
  tagPrecision: number;
  factsAccuracy: number;
}

/** Every way a score falls below the floors, in words. Empty means it passes. */
export function belowFloors(s: SetScore, f: Floors): string[] {
  const out: string[] = [];
  const max = (k: 'failed' | 'guardMismatches' | 'forbiddenHits' | 'unsupported') => {
    if (s[k] > f[k]) out.push(`${k} ${s[k]} > ${f[k]}`);
  };
  const min = (
    k:
      | 'recall'
      | 'mustRecall'
      | 'precision'
      | 'levelAccuracy'
      | 'yearsAccuracy'
      | 'tagRecall'
      | 'tagPrecision'
      | 'factsAccuracy',
  ) => {
    if (s[k] < f[k]) out.push(`${k} ${s[k].toFixed(3)} < ${f[k]}`);
  };
  max('failed');
  max('guardMismatches');
  max('forbiddenHits');
  max('unsupported');
  min('recall');
  min('mustRecall');
  min('precision');
  min('levelAccuracy');
  min('yearsAccuracy');
  min('tagRecall');
  min('tagPrecision');
  min('factsAccuracy');
  return out;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** A Markdown report: the totals, one row per posting, then what was missed and what was added. */
export function formatReport(s: SetScore): string {
  const lines = [
    `## ${s.model} · ${s.task}`,
    '',
    `Recall ${pct(s.recall)} (must ${pct(s.mustRecall)}) · precision ${pct(s.precision)} · level ${pct(s.levelAccuracy)} · years ${pct(s.yearsAccuracy)}`,
    `Tags: recall ${pct(s.tagRecall)} · precision ${pct(s.tagPrecision)} · weight ${pct(s.tagWeightAccuracy)}`,
    `Facts (clearance, degree, years, pay): ${pct(s.factsAccuracy)}`,
    `Made up ${s.unsupported} · malformed ${s.malformed} · forbidden ${s.forbiddenHits} · long labels ${s.longLabels} · failed ${s.failed} · guard mismatches ${s.guardMismatches}`,
    '',
    '| posting | status | found | must | kept | extras | made up | level | years |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const p of s.postings) {
    lines.push(
      `| ${p.id} | ${p.status} | ${p.requiredFound}/${p.required} | ${p.mustFound}/${p.must} | ${p.kept} | ${p.extras.length} | ${p.unsupported} | ${p.levelAgree}/${p.matched.length} | ${p.yearsAgree}/${p.yearsChecked} |`,
    );
  }
  const missed = s.postings.flatMap((p) => p.missed.map((e) => `- ${p.id}: missed ${e.level} "${e.skill}"`));
  const levels = s.postings.flatMap((p) =>
    p.matched
      .filter((m) => m.got.level !== m.expected.level)
      .map((m) => `- ${p.id}: "${m.got.skill}" read as ${m.got.level}, expected ${m.expected.level}`),
  );
  const extras = s.postings.flatMap((p) =>
    p.extras.map((k) => `- ${p.id}: added ${k.level} "${k.skill}" from "${k.quote.slice(0, 80)}"`),
  );
  const facts = s.postings.flatMap((p) => p.factMisses.map((m) => `- ${p.id}: ${m}`));
  if (missed.length) lines.push('', '### Missed', ...missed);
  if (facts.length) lines.push('', '### Wrong facts', ...facts);
  if (levels.length) lines.push('', '### Wrong level', ...levels);
  if (extras.length)
    lines.push('', '### Added (not in the set: check, and add to the set if right)', ...extras);
  return lines.join('\n');
}
