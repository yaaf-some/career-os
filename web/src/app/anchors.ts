import type { Reach } from '@/api/api';

/**
 * Anchors (ADR-029): for a job just under the match floor, the one ask that holds it there.
 *
 * Built from `GET /api/reach`, which already runs the real scorer with each uncovered skill
 * assumed. A job is anchored only when one skill alone would bring it over the floor; the anchor
 * is the skill that lifts it highest. Nothing here assumes the owner has the skill: the view
 * only names what holds a job down, and the owner answers with what is true.
 */

/** How far under the floor still counts as the shallows, in match points. */
export const SHALLOWS = 10;

/** The Worker's match floor (MIN_MATCH_SCORE), used until `GET /api/reach` answers with it. */
export const DEFAULT_FLOOR = 65;

/** How a skill tag reads in a sentence. Tags are lowercase keys (`ci-cd`, `go`); most read as they are. */
const NAMES: Readonly<Record<string, string>> = {
  aws: 'AWS',
  gcp: 'GCP',
  azure: 'Azure',
  go: 'Go',
  'ci-cd': 'CI/CD',
  iac: 'infrastructure as code',
  'on-call': 'on-call',
  'customer-facing': 'customer-facing work',
  kubernetes: 'Kubernetes',
  terraform: 'Terraform',
  python: 'Python',
};

export const skillName = (tag: string): string => NAMES[tag] ?? tag.replace(/-/g, ' ');

export interface AnchoredJob {
  id: string;
  title: string;
  company: string | null;
  /** The match now and with the skill covered, 0 to 100. */
  from: number;
  to: number;
  must: boolean;
}

export interface Anchor {
  skill: string;
  jobs: AnchoredJob[];
  /** How many of those jobs call it a must. */
  musts: number;
}

export interface Anchors {
  anchors: Anchor[];
  /** Job id to the skill that holds it under. */
  heldBy: Map<string, string>;
}

/**
 * The anchors for the jobs in `shallow` (their ids), most jobs held first, then most musts,
 * then by name. A job no single skill can lift over the floor has no anchor.
 */
export function anchorsFor(reach: Reach, shallow: ReadonlySet<string>): Anchors {
  const best = new Map<string, { skill: string; job: AnchoredJob }>();
  for (const s of reach.skills) {
    for (const j of s.jobs) {
      if (!shallow.has(j.id) || j.from >= reach.floor || j.to < reach.floor) continue;
      const held = best.get(j.id);
      const better =
        !held ||
        j.to > held.job.to ||
        (j.to === held.job.to && (Number(j.must) > Number(held.job.must) || (j.must === held.job.must && s.skill < held.skill)));
      if (better) best.set(j.id, { skill: s.skill, job: { ...j } });
    }
  }

  const bySkill = new Map<string, AnchoredJob[]>();
  const heldBy = new Map<string, string>();
  for (const [id, { skill, job }] of best) {
    heldBy.set(id, skill);
    bySkill.set(skill, [...(bySkill.get(skill) ?? []), job]);
  }
  const anchors: Anchor[] = [...bySkill].map(([skill, jobs]) => ({
    skill,
    jobs: jobs.sort((a, b) => b.from - a.from || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    musts: jobs.filter((j) => j.must).length,
  }));
  anchors.sort(
    (a, b) => b.jobs.length - a.jobs.length || b.musts - a.musts || (a.skill < b.skill ? -1 : a.skill > b.skill ? 1 : 0),
  );
  return { anchors, heldBy };
}

/** The skills the owner said they will work on, kept on this device only. */
const PLAN_KEY = 'career-os:plan';

export function readPlan(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PLAN_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export function savePlan(skills: string[]): void {
  localStorage.setItem(PLAN_KEY, JSON.stringify([...new Set(skills)].sort()));
}
