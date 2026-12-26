/**
 * The job page's brief (S4-01): one reason you fit and one gap, for this posting. Pure, no model.
 * A claim appears only with its evidence: the posting's own words, still in the posting, and for a
 * fit a fact of yours, copied as written, that a letter may quote.
 *
 * It asks more of a fact than the score does. The score credits a relative (AWS work toward an
 * Azure ask, through the `cloud` tag); here that is said as "something close", never as a fit.
 */
import { type RequirementInput, stripWithSupport } from '../scoring/adapter';
import { STRENGTH } from '../scoring/parts';
import { tagsFor } from '../scoring/vocab';
import { citableReason, pickBest } from './compose';
import { type CompactFindings, liveRequirements } from './findings';
import type { Requirement, TailorFact } from './types';

/**
 * Products that share a tag with their rivals. When a posting names one, only a fact that names it
 * too counts as having it.
 */
const PRODUCTS = [
  'apache|argo cd|argocd|argo workflows|azure devops|bazel|buildkite|cdk|centos|ceph|chef|checkov',
  'circleci|cloudformation|cosign|crossplane|cypress|datadog|debian|docker|ec2|ecs|eks|aks|gke',
  'elasticsearch|envoy|fluent bit|fluentd|flux|gatekeeper|iam|istio|jenkins|kafka|kyverno|lambda',
  'linkerd|loki|minio|mysql|nats|new relic|nginx|nx|opentelemetry|openshift|opsgenie|pagerduty',
  'playwright|podman|postgres|postgresql|pulumi|puppet|rabbitmq|rhel|s3|saltstack|selenium',
  'sentinel|splunk|sqlite|sqs|traefik|trivy|turborepo|ubuntu|vault',
].join('|');
const productsIn = (text: string): string[] =>
  [...text.matchAll(new RegExp(`(?<![a-z0-9])(?:${PRODUCTS})(?![a-z0-9])`, 'gi'))].map((m) =>
    m[0].toLowerCase(),
  );
const names = (statement: string, product: string) =>
  new RegExp(`(?<![a-z0-9])${product}(?![a-z0-9])`, 'i').test(statement);

type Asked = Requirement & { years: number | null };

type Short = 'missing' | 'stretch' | 'close';

export interface Brief {
  /** API projection for compact in-world notes; absent on pure composer output. */
  findings?: CompactFindings;
  /** How many stated requirements could be weighed against your facts. Zero says nothing either way. */
  checked: number;
  /** Required skills the app knows no tag for, by the posting's labels: neither fit nor gap. */
  unchecked: string[];
  /** A requirement your facts name, with the fact that does. Null when none can be shown. */
  point: (Asked & { fact: string; factId: string }) | null;
  /**
   * A requirement your facts don't have: `missing`, `stretch` (only lab or unfinished work) or
   * `close` (they show something close, but not this).
   */
  gap: (Asked & { reason: Short; fact: string | null }) | null;
  /** The other requirements your facts fall short of, by label. */
  also: { skill: string; reason: Short }[];
  /**
   * With no `point`, the closest thing your facts do show: a relative of what they ask, with a fact
   * a letter may quote when there is one. Null when nothing is close.
   */
  near: { skill: string; fact: string | null } | null;
  /** No `point` only because no fact that fits is cleared to be quoted in a letter. */
  unquotable: boolean;
}

/** How well your facts answer one requirement, as the job page says it everywhere. */
export type Match = 'covered' | 'stretch' | 'close' | 'missing' | 'unknown';

/**
 * `covered` needs finished work that carries every tag the label names and names every product the
 * posting names; only lab or unfinished work like that is `stretch`. A fact the score would credit
 * that falls short of this is `close`.
 */
export function matchOf(
  r: RequirementInput,
  bank: readonly TailorFact[],
): { match: Match; have: TailorFact[]; tags: string[] } {
  const tags = tagsFor(r.skill);
  if (tags.length === 0) return { match: 'unknown', have: [], tags };
  const products = productsIn(`${r.skill}\n${r.quote}`);
  const have = bank.filter(
    (f) =>
      f.status !== 'tbd' &&
      !f.retired &&
      f.current &&
      tags.every((t) => f.tags.includes(t)) &&
      products.every((p) => names(f.statement, p)),
  );
  const done = have.filter((f) => STRENGTH[f.kind] >= STRENGTH.project);
  if (done.length > 0) return { match: 'covered', have: done, tags };
  if (have.length > 0) return { match: 'stretch', have, tags };
  const close = stripWithSupport([r], bank)[0]!.coverage !== 'missing';
  return { match: close ? 'close' : 'missing', have, tags };
}

export function briefFor(
  postingText: string | null,
  requirements: readonly RequirementInput[],
  bank: readonly TailorFact[],
  citableUses: readonly string[],
): Brief {
  return briefFromVerified(liveRequirements(postingText, requirements), bank, citableUses);
}

/** Only for input just checked against the same posting snapshot by liveRequirements. */
export function briefFromVerified(
  requirements: ReturnType<typeof liveRequirements<RequirementInput>>,
  bank: readonly TailorFact[],
  citableUses: readonly string[],
): Brief {
  if (requirements.length === 0)
    return { checked: 0, unchecked: [], point: null, gap: null, also: [], near: null, unquotable: false };
  // Must before nice, the posting's order otherwise.
  const live = [...requirements].sort((a, b) => Number(a.level === 'nice') - Number(b.level === 'nice'));

  const unchecked: string[] = [];
  const weighed = live.flatMap((r) => {
    const { match, have, tags } = matchOf(r, bank);
    if (match === 'unknown') {
      if (r.level === 'must') unchecked.push(r.skill);
      return [];
    }
    const usable = have.filter((f) => citableReason(f, citableUses) === null);
    const asked: Asked = { skill: r.skill, level: r.level, quote: r.quote, years: r.years };
    return [{ requirement: r, asked, state: match, fact: usable.length > 0 ? pickBest(usable, tags) : null }];
  });

  // A requirement that states years is only half answered by a fact, so one without comes first.
  const fits = weighed.filter((w) => w.state === 'covered' && w.fact !== null);
  const fit =
    fits.find((w) => w.asked.level === 'must' && w.asked.years === null) ??
    fits.find((w) => w.asked.level === 'must') ??
    fits[0];
  const point = fit?.fact ? { ...fit.asked, fact: fit.fact.statement, factId: fit.fact.id } : null;

  // Within must, then within nice: what is missing outright says the most.
  const short = (level: Requirement['level']) =>
    (['missing', 'close', 'stretch'] as const)
      .map((reason) => ({
        reason,
        found: weighed.find((w) => w.asked.level === level && w.state === reason),
      }))
      .find((s) => s.found);
  const worst = short('must') ?? short('nice');
  const gap = worst?.found
    ? { ...worst.found.asked, reason: worst.reason, fact: worst.found.fact?.statement ?? null }
    : null;

  const seen = new Set([gap?.skill]);
  const also = weighed.flatMap(({ asked, state }) => {
    if (state === 'covered' || seen.has(asked.skill)) return [];
    seen.add(asked.skill);
    return [{ skill: asked.skill, reason: state }];
  });
  const unquotable = !point && weighed.some((w) => w.state === 'covered');

  let near: Brief['near'] = null;
  const relative = point ? undefined : weighed.find((w) => w.state === 'close');
  if (relative) {
    const usable = stripWithSupport([relative.requirement], bank)[0]!.support.filter(
      (f) => citableReason(f, citableUses) === null,
    );
    const best = usable.length > 0 ? pickBest(usable, tagsFor(relative.asked.skill)) : null;
    near = { skill: relative.asked.skill, fact: best?.statement ?? null };
  }

  return { checked: weighed.length, unchecked, point, gap, also, near, unquotable };
}
