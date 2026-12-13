import type { Fact, FactKind, FactList } from '@/api/api';

/** The kinds in the order the facts page lists them. */
export const KIND_ORDER: readonly FactKind[] = ['production', 'project', 'lab', 'wip'];

/** The heading over each group on the facts page. */
export const KIND_HEADING: Record<FactKind, string> = {
  production: 'Production work',
  project: 'Projects',
  lab: 'Labs',
  wip: 'In progress',
};

/** How a count reads inside the count line: "28 from production work". */
const KIND_PHRASE: Record<FactKind, string> = {
  production: 'from production work',
  project: 'from projects',
  lab: 'from labs',
  wip: 'in progress',
};

/** Shown under a fact with no skill tag. */
export const NO_TAG_NOTE = 'No skill the app knows, so it does not count toward a match.';

/**
 * The count line: "50 facts: 28 from production work, 12 from projects, 6 from labs, 4 in progress."
 * Kinds with no facts are left out; one fact reads "1 fact".
 */
export function countLine(list: Pick<FactList, 'total' | 'counts'>): string {
  if (list.total === 0) return 'No facts yet.';
  const parts = KIND_ORDER.filter((k) => (list.counts[k] ?? 0) > 0).map(
    (k) => `${list.counts[k]} ${KIND_PHRASE[k]}`,
  );
  return `${list.total} ${list.total === 1 ? 'fact' : 'facts'}: ${parts.join(', ')}.`;
}

export interface FactGroup {
  kind: FactKind;
  heading: string;
  facts: Fact[];
}

/** The facts grouped by kind, in `KIND_ORDER`. A kind with no facts gets no group. */
export function groupFacts(facts: readonly Fact[]): FactGroup[] {
  return KIND_ORDER.map((kind) => ({
    kind,
    heading: KIND_HEADING[kind],
    facts: facts.filter((f) => f.kind === kind),
  })).filter((g) => g.facts.length > 0);
}
