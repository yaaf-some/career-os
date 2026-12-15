/**
 * From stored rows to the engine's input (ADR-015, ADR-021, ADR-022).
 *
 * Pure: no database, no clock. A field the stored rows cannot answer stays null
 * ("the posting does not say"), and the engine treats null as unknown, never as a
 * reason to drop. Clearance, degree, years and pay come from the reader's checked quotes
 * (extract/facts.ts); where the posting is comes from the owner's home (lib/visibility.ts).
 */
import { z } from 'zod';
import {
  clearanceRequired,
  degreeRequired,
  factsFromSignals,
  isFactSignal,
  payBaseMin,
  yearsStated,
} from '../extract/facts';
import { TECHNICAL_TITLE_TERMS } from '../extract/order';
import { type HomeLocation, locationVerdict } from '../lib/visibility';
import { titleHasTerm, titleNames } from './gates';
import { type Coverage, coverageOf } from './parts';
import {
  type Fact,
  OUTSIDE_VOCABULARY,
  type PostingFacts,
  type RemotePolicy,
  type Requirement,
  type RoleFamily,
  type ScoringConfig,
} from './types';
import { tagsFor } from './vocab';

/** The owner's config as stored in config_versions.body: the engine's config plus targeting. */
export interface ProfileConfig extends ScoringConfig {
  /** Title words or phrases that mark a domain the owner does not work in (a dealbreaker). */
  excludedTitleTerms: string[];
  /** Where the owner lives (lib/visibility.ts). Unset: location is unknown, never a reason to drop. */
  location?: HomeLocation;
}

const words = z.array(z.string().min(1).max(80)).max(200);
const weight = z.number().int().min(0);
const homeLocationSchema = z.object({
  base: z.string().min(1).max(120),
  area: words,
  remoteOk: words,
  state: z
    .object({
      code: z.string().regex(/^[A-Za-z]{2}$/),
      names: z.array(z.string().min(1).max(40)).max(5),
    })
    .optional(),
});
/**
 * A stored config body. Configs written before engine 5 still parse: their culture weight moves to
 * the stack part (the culture part is gone, grill round 11), and their `dropOnClearance`,
 * `dropOnRequiredDegree`, `cultureUp` and `cultureDown` are read and dropped. A copy that says
 * nothing about a clearance or a degree holds none; one that names no work terms gets the defaults.
 */
export const profileConfigSchema = z
  .object({
    version: z.string().min(1).max(80),
    weights: z
      .object({ stack: weight, level: weight, logistics: weight, culture: weight.optional() })
      .refine((w) => w.stack + w.level + w.logistics + (w.culture ?? 0) === 100, 'weights must sum to 100'),
    maxRequiredYears: z.number().int().min(0).max(40),
    ownerYears: z.number().int().min(0).max(60),
    baseFloor: z.number().int().min(0),
    seniorTitleTerms: words,
    workTitleTerms: words.optional(),
    clearanceHeld: z.boolean().optional(),
    degreeHeld: z.boolean().optional(),
    excludedTitleTerms: words,
    location: homeLocationSchema.optional(),
    dropOnRequiredDegree: z.boolean().optional(),
    dropOnClearance: z.boolean().optional(),
    cultureUp: words.optional(),
    cultureDown: words.optional(),
  })
  .transform(
    (c): ProfileConfig => ({
      version: c.version,
      weights: {
        stack: c.weights.stack + (c.weights.culture ?? 0),
        level: c.weights.level,
        logistics: c.weights.logistics,
      },
      maxRequiredYears: c.maxRequiredYears,
      ownerYears: c.ownerYears,
      baseFloor: c.baseFloor,
      seniorTitleTerms: c.seniorTitleTerms,
      workTitleTerms: c.workTitleTerms ?? [...TECHNICAL_TITLE_TERMS],
      clearanceHeld: c.clearanceHeld ?? false,
      degreeHeld: c.degreeHeld ?? false,
      excludedTitleTerms: c.excludedTitleTerms,
      ...(c.location ? { location: c.location } : {}),
    }),
  );

/**
 * Words that put a posting above the owner's level (II and below are in; III and above are out).
 * A copy's own `seniorTitleTerms` add to these; they never replace them. Whole words, so "Lead"
 * fires on "Team Lead" and not on "Leadership". "Architect" is not here: a solutions architect is
 * a role family the owner wants. Numbered levels other than "III" and "IV" (Engineer 3) are not
 * matched, because a bare number also appears in titles that are not levels.
 */
export const DEFAULT_SENIOR_TITLE_TERMS: readonly string[] = [
  'senior',
  'sr',
  'staff',
  'principal',
  'lead',
  'manager',
  'director',
  'head of',
  'vp',
  'vice president',
  'chief',
  'iii',
  'iv',
];

/** The config with the default senior-title words added to its own, each once. */
export function withDefaultSeniorTerms(config: ProfileConfig): ProfileConfig {
  const seen = new Set<string>();
  const seniorTitleTerms: string[] = [];
  for (const term of [...DEFAULT_SENIOR_TITLE_TERMS, ...config.seniorTitleTerms]) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    seniorTitleTerms.push(term);
  }
  return { ...config, seniorTitleTerms };
}

/** A stored config body to the config the gates use, or null when it does not parse. */
export function parseProfileConfig(body: string): ProfileConfig | null {
  try {
    return withDefaultSeniorTerms(profileConfigSchema.parse(JSON.parse(body)));
  } catch {
    return null;
  }
}

export interface JobInput {
  title: string;
  location: string | null;
  roleFamily: string | null;
  workplaceType: string | null;
  salaryMin: number | null;
  salaryCurrency: string | null;
}
export interface SignalInput {
  kind: string;
  phrase: string;
}
export interface RequirementInput {
  level: 'must' | 'nice';
  skill: string;
  years: number | null;
  quote: string;
}

const POLICIES: readonly RemotePolicy[] = ['remote', 'hybrid', 'onsite'];

function remotePolicy(job: JobInput, signals: readonly SignalInput[]): RemotePolicy {
  if (job.workplaceType && (POLICIES as readonly string[]).includes(job.workplaceType)) {
    return job.workplaceType as RemotePolicy;
  }
  // From the posting's own words, only when they agree on one policy.
  const seen = new Set<RemotePolicy>();
  for (const s of signals) {
    if (s.kind !== 'workplace') continue;
    const p = s.phrase.toLowerCase();
    seen.add(p.includes('remote') ? 'remote' : p.includes('hybrid') ? 'hybrid' : 'onsite');
  }
  return seen.size === 1 ? [...seen][0]! : 'unknown';
}

/** The lower bound of each "N years" or "N-M years" phrase; the largest one asked. */
function yearsAsked(signals: readonly SignalInput[], reqs: readonly RequirementInput[]): number | null {
  const found: number[] = [];
  for (const s of signals) {
    if (s.kind !== 'years_experience') continue;
    const m = /(\d{1,2})\s*(?:\+|-|–|to)?\s*(?:\d{1,2})?\s*\+?\s*(?:years?|yrs?)/i.exec(s.phrase);
    if (m) found.push(Number(m[1]));
  }
  for (const r of reqs) if (r.years !== null) found.push(r.years);
  const valid = found.filter((n) => n >= 0 && n <= 40);
  return valid.length ? Math.max(...valid) : null;
}

function travelPercent(signals: readonly SignalInput[]): number | null {
  for (const s of signals) {
    if (s.kind !== 'travel') continue;
    const m = /(\d{1,3})\s*%/.exec(s.phrase);
    if (m && Number(m[1]) <= 100) return Number(m[1]);
  }
  return null;
}

/**
 * The gates a title alone can fire, checked before any model reads the posting, in GATE_ORDER:
 * the kind of work (`kind`), the owner's excluded fields (`dealbreakers`) and seniority
 * (`level_title`). The scoring run applies the same tests, so a posting skipped here is dropped
 * there with the same reason.
 */
export function titlePrefilter(
  title: string,
  config: ProfileConfig,
): 'kind' | 'dealbreakers' | 'level_title' | null {
  if (config.workTitleTerms.length > 0 && !titleNames(title, config.workTitleTerms)) return 'kind';
  if (phraseHits(title, config.excludedTitleTerms).length > 0) return 'dealbreakers';
  if (titleHasTerm(title, config.seniorTitleTerms)) return 'level_title';
  return null;
}

/** Runs of whole words, so "SAP" matches "SAP Basis Engineer" and not "Sapphire". */
export function phraseHits(text: string, terms: readonly string[]): string[] {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter(Boolean)
      .join(' ');
  const hay = ` ${norm(text)} `;
  return terms.filter((t) => norm(t).length > 0 && hay.includes(` ${norm(t)} `)).sort();
}

/** A requirement's own words as a key: lowercase, words only, at most 80 characters. */
function outsideKey(skill: string): string | null {
  const text = skill
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean)
    .join(' ')
    .slice(0, 80)
    .trim();
  return text === '' ? null : `${OUTSIDE_VOCABULARY}${text}`;
}

/**
 * Requirement rows to weighted tags: a must is 3, a nice-to-have 1; a tag keeps its highest weight.
 * A requirement that names no tag keeps its own words (`other:...`), so it still weighs in the stack
 * part instead of counting for nothing.
 */
export function requirementTags(reqs: readonly RequirementInput[]): Requirement[] {
  const best = new Map<string, 1 | 3>();
  for (const r of reqs) {
    const w = r.level === 'must' ? 3 : 1;
    const tags = tagsFor(r.skill);
    const keys = tags.length > 0 ? tags : [outsideKey(r.skill)].filter((k): k is string => k !== null);
    for (const key of keys) best.set(key, Math.max(best.get(key) ?? 1, w) as 1 | 3);
  }
  return [...best.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, weight]) => ({ key, weight }));
}

export function toPostingFacts(
  job: JobInput,
  signals: readonly SignalInput[],
  reqs: readonly RequirementInput[],
  config: ProfileConfig,
): PostingFacts {
  const family: RoleFamily = job.roleFamily === 'customer_facing' ? 'customer_facing' : 'platform';
  // The four facts the reader quoted (extract/facts.ts); code decides each value from its quote.
  const stated = factsFromSignals(signals);
  const found = signals.filter((s) => !isFactSignal(s.kind));
  const usd = job.salaryCurrency === null || job.salaryCurrency.toUpperCase() === 'USD';
  // Below 1,000 is an hourly or monthly figure, not an annual base: unknown, not low.
  const listed = usd && job.salaryMin !== null && job.salaryMin >= 1000 ? job.salaryMin : null;
  // The pay a feed or board listed comes first; the posting's own words fill the gap.
  const baseMin = listed ?? payBaseMin(stated.pay);
  const years = yearsStated(stated.years);
  // The same rule the lists hide by, so a score and the lists never disagree about where a job is.
  const where = locationVerdict(job.location, config.location);
  return {
    title: job.title,
    family,
    remotePolicy: remotePolicy(job, found),
    place: where === 'drop' ? 'elsewhere' : where === 'keep' ? 'fits' : null,
    clearanceRequired: clearanceRequired(stated.clearance),
    years: years ?? { min: yearsAsked(found, reqs), hard: false },
    degreeRequired: degreeRequired(stated.degree),
    comp: { baseMin, commissionOnly: false },
    dealbreakerHits: phraseHits(job.title, config.excludedTitleTerms),
    requirements: requirementTags(reqs),
    travelPercent: travelPercent(found),
  };
}

export interface StripItem {
  skill: string;
  level: 'must' | 'nice';
  quote: string;
  tags: string[];
  /** 'unknown' when the label names no known skill tag: it is not scored. */
  coverage: Coverage | 'unknown';
}

const RANK: Record<Coverage, number> = { covered: 2, stretch: 1, missing: 0 };

/** A strip item plus the facts behind its coverage (the composer cites from these, ADR-026). */
export interface SupportedStripItem<F extends Fact = Fact> extends StripItem {
  /** Facts that produced the item's coverage, deduplicated by id, sorted by id. Empty when missing or unknown. */
  support: F[];
}

/**
 * One item per stated requirement, in the posting's order. An item is as covered as
 * its best tag, through the same `coverageOf` the stack part scores with. Its support is
 * the facts of the tags that reach that coverage.
 */
export function stripWithSupport<F extends Fact>(
  reqs: readonly RequirementInput[],
  bank: readonly F[],
): SupportedStripItem<F>[] {
  return reqs.map((r) => {
    const tags = tagsFor(r.skill);
    let coverage: Coverage | 'unknown' = 'unknown';
    let found: F[] = [];
    for (const t of tags) {
      const c = coverageOf(t, bank);
      if (coverage === 'unknown' || RANK[c.coverage] > RANK[coverage]) {
        coverage = c.coverage;
        found = [...c.facts];
      } else if (RANK[c.coverage] === RANK[coverage]) {
        found.push(...c.facts);
      }
    }
    const byId = new Map<string, F>();
    for (const f of found) byId.set(f.id, f);
    const support = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { skill: r.skill, level: r.level, quote: r.quote, tags, coverage, support };
  });
}

/** The strip the decide card and the fit route return: `stripWithSupport` without the facts. */
export function stripFor(reqs: readonly RequirementInput[], bank: readonly Fact[]): StripItem[] {
  return stripWithSupport(reqs, bank).map(({ support: _support, ...item }) => item);
}
