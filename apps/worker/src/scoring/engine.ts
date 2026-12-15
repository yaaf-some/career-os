import { runGates } from './gates';
import { levelPart, logisticsPart, stackPart } from './parts';
import { ENGINE_VERSION, type Fact, type FitResult, type PostingFacts, type ScoringConfig } from './types';

export * from './types';
export { ENGINE_VERSION } from './types';

/**
 * Gates first, then scores (ADR-015). A drop carries no score and names every
 * rule that fired. A scored posting carries each part with a reason built by
 * code. The result depends only on its arguments: same inputs, same output,
 * whatever the order of the lists inside them.
 */
export function evaluate(p: PostingFacts, bank: readonly Fact[], c: ScoringConfig): FitResult {
  const info = { travelPercent: p.travelPercent };
  const fired = runGates(p, c);
  const first = fired[0];
  if (first !== undefined) {
    return {
      engineVersion: ENGINE_VERSION,
      configVersion: c.version,
      verdict: 'drop',
      primaryRule: first,
      matchedRules: fired,
      info,
    };
  }

  const stack = stackPart(p, bank, c);
  const level = levelPart(p, c);
  const parts = [stack.part, level.part, logisticsPart(p, c)];
  const total = parts.reduce((sum, part) => sum + part.hundredths, 0);
  const flags = [...stack.flags, ...level.flags];
  if (p.years.min === null) flags.push('years_unknown');
  if (p.comp.baseMin === null) flags.push('pay_unknown');
  if (p.remotePolicy === 'unknown') flags.push('remote_policy_unknown');
  flags.sort();

  return {
    engineVersion: ENGINE_VERSION,
    configVersion: c.version,
    verdict: 'score',
    score: Math.min(10000, total),
    parts,
    gaps: stack.gaps,
    flags,
    info,
  };
}
