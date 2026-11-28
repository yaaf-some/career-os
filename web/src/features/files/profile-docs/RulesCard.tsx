import { ChevronDown, SlidersHorizontal, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Badge, PaperSheet } from '@/components/ui';
import { cn } from '@/lib/cn';
import { tint } from '@/lib/stages';
import type { ProfileRulesView } from './api';

const LOOKS = {
  targeting: { label: 'Targeting', icon: SlidersHorizontal, color: 'var(--hue-2)' },
  skills: { label: 'Skills', icon: Wrench, color: 'var(--hue-4)' },
} as const;

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && Object.values(value).every(isEmpty);
}

function Value({ value }: { value: unknown }): ReactNode {
  if (Array.isArray(value)) {
    return (
      <ul className="flex flex-wrap gap-1">
        {value.map((entry, i) => (
          <li key={i} className="min-w-0 rounded-[8px] bg-[var(--wp-raised)] px-2 py-0.5 break-words">
            <Value value={entry} />
          </li>
        ))}
      </ul>
    );
  }
  if (value !== null && typeof value === 'object') return <Fields data={value} />;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function Fields({ data }: { data: object }) {
  return (
    <dl className="space-y-2">
      {Object.entries(data)
        .filter(([, value]) => !isEmpty(value))
        .map(([key, value]) => (
          <div key={key}>
            <dt className="text-[var(--wp-muted)] first-letter:uppercase">
              {key.replace(/_/g, ' ')}
            </dt>
            <dd className="mt-0.5 min-w-0 border-l-2 border-[var(--wp-hairline)] pl-2 break-words text-[var(--wp-ink)]">
              <Value value={value} />
            </dd>
          </div>
        ))}
    </dl>
  );
}

function RulesRow({ rules }: { rules: ProfileRulesView }) {
  const [open, setOpen] = useState(false);
  const { label, icon: Icon, color } = LOOKS[rules.kind];
  const path = `profile/${rules.kind}.yml`;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="tap-control flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--wp-raised)]"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
          style={{ color, backgroundColor: tint(color, 17) }}
        >
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{label}</span>
          {rules.source === 'file' ? (
            <span className="font-mono-meta block text-xs break-all text-[var(--wp-muted)]">
              {path}
            </span>
          ) : null}
        </span>
        <Badge variant={rules.source === 'app' ? 'brand' : 'neutral'}>
          {rules.source === 'app' ? 'Set in the app' : 'File on your Mac'}
        </Badge>
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 text-[var(--wp-muted)]', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <div className="max-h-96 overflow-y-auto border-t border-[var(--wp-hairline)] px-4 py-3 text-xs">
          <Fields data={rules.data} />
        </div>
      ) : null}
    </div>
  );
}

/** Read-only here; editing lives in Settings. */
export function RulesCard({ rules }: { rules: ProfileRulesView[] }) {
  if (rules.length === 0) return null;
  return (
    <div className="space-y-2" data-testid="profile-rules">
      <div className="flex items-center justify-between gap-2 px-1 text-xs font-medium text-[var(--wp-muted)]">
        <span>Search and scoring rules (read-only here)</span>
        <a href="/settings" className="shrink-0 text-[var(--wp-accent)] hover:underline">
          Edit in Settings
        </a>
      </div>
      <PaperSheet className="divide-y divide-[var(--wp-hairline)] overflow-hidden">
        {rules.map((r) => (
          <RulesRow key={r.kind} rules={r} />
        ))}
      </PaperSheet>
    </div>
  );
}
