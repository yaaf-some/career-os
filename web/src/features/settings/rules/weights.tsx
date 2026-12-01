import { Button } from '@/components/ui';
import type { ScoringWeights } from './api';

export const WEIGHT_FIELDS: readonly {
  key: keyof ScoringWeights;
  label: string;
  hint: string;
  color: string;
}[] = [
  { key: 'role_stack', label: 'Role', hint: 'The work and the tools match', color: 'var(--hue-1)' },
  { key: 'level_reachability', label: 'Level', hint: 'You can realistically get it', color: 'var(--hue-3)' },
  { key: 'vibe_culture', label: 'Company', hint: 'How the team works, and how the company is doing', color: 'var(--hue-5)' },
  { key: 'logistics_comp', label: 'Logistics', hint: 'Location, visa and pay', color: 'var(--hue-7)' },
];

export function weightTotal(weights: ScoringWeights): number {
  return WEIGHT_FIELDS.reduce((sum, f) => sum + weights[f.key], 0);
}

/** Scales the weights to total exactly 100, keeping their proportions. */
export function balanceWeights(weights: ScoringWeights): ScoringWeights {
  const total = weightTotal(weights);
  const exact = WEIGHT_FIELDS.map((f) => ({
    key: f.key,
    value: total === 0 ? 100 / WEIGHT_FIELDS.length : (weights[f.key] * 100) / total,
  }));
  const out = { ...weights };
  for (const { key, value } of exact) out[key] = Math.floor(value);
  // Hand the rounding remainder to the largest fractions.
  const byFraction = [...exact].sort((a, b) => (b.value % 1) - (a.value % 1));
  for (let i = 0; weightTotal(out) < 100; i += 1) {
    out[byFraction[i % byFraction.length].key] += 1;
  }
  return out;
}

export function WeightBar({ weights }: { weights: ScoringWeights }) {
  const total = Math.max(weightTotal(weights), 100);
  return (
    <div
      className="flex h-3 w-full overflow-hidden rounded-full bg-raised"
      role="img"
      aria-label={WEIGHT_FIELDS.map((f) => `${f.label} ${weights[f.key]}`).join(', ')}
    >
      {WEIGHT_FIELDS.map((f) => (
        <span
          key={f.key}
          className="h-full transition-[width] motion-reduce:transition-none"
          style={{ width: `${(weights[f.key] / total) * 100}%`, background: f.color }}
        />
      ))}
    </div>
  );
}

export function WeightsEditor({
  weights,
  defaults,
  onChange,
}: {
  weights: ScoringWeights;
  defaults: ScoringWeights;
  onChange: (next: ScoringWeights) => void;
}) {
  const total = weightTotal(weights);
  return (
    <div className="space-y-4">
      <WeightBar weights={weights} />
      {WEIGHT_FIELDS.map((f) => (
        <label key={f.key} className="block">
          <span className="flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0">
              <span className="font-medium text-primary">{f.label}</span>
              <span className="text-muted"> · {f.hint}</span>
            </span>
            <span className="font-mono-meta text-sm font-medium text-primary">
              {weights[f.key]}
            </span>
          </span>
          <input
            type="range"
            aria-label={`${f.label} weight`}
            min={0}
            max={100}
            step={1}
            value={weights[f.key]}
            onChange={(e) => onChange({ ...weights, [f.key]: Number(e.target.value) })}
            className="min-h-control w-full cursor-pointer"
            style={{ accentColor: f.color }}
          />
        </label>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          role="status"
          className={`text-xs font-medium ${total === 100 ? 'text-good' : 'text-bad'}`}
        >
          {total === 100
            ? 'Total 100'
            : `Total ${total}: ${total > 100 ? `take away ${total - 100}` : `add ${100 - total}`} to save`}
        </p>
        <div className="flex gap-2">
          <Button size="sm" disabled={total === 100} onClick={() => onChange(balanceWeights(weights))}>
            Balance to 100
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onChange({ ...defaults })}>
            Defaults
          </Button>
        </div>
      </div>
    </div>
  );
}
