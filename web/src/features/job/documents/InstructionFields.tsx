import { useState } from 'react';
import { Badge, Button, Notice, Textarea } from '@/components/ui';
import {
  MAX_INSTRUCTION_CHARS,
  charCount,
  useSavePreferencesMutation,
  useTailorPreferencesQuery,
} from './api';

/** Starting points that only change how things are said. */
const SUGGESTIONS = [
  'Keep the resume to one page.',
  'Lead with the most relevant experience.',
  'Make the cover letter warmer and less formal.',
  'Shorten the cover letter to three short paragraphs.',
];

function CharCount({ value }: { value: string }) {
  const used = charCount(value);
  return (
    <span
      className={`font-mono-meta text-[11px] ${
        used > MAX_INSTRUCTION_CHARS ? 'text-[var(--wp-bad)]' : 'text-[var(--wp-muted)]'
      }`}
    >
      {used} / {MAX_INSTRUCTION_CHARS}
    </span>
  );
}

export function OneOffInstructions({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="space-y-2">
      <label className="block space-y-1.5">
        <span className="flex items-center justify-between gap-2 text-xs font-medium">
          <span>Instructions for this version</span>
          <CharCount value={value} />
        </span>
        <Textarea
          aria-label="Instructions for this version"
          rows={3}
          value={value}
          placeholder="Optional. For example: put the platform work first."
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((text) => (
          <button
            key={text}
            type="button"
            disabled={value.includes(text)}
            onClick={() => onChange([value.trim(), text].filter(Boolean).join('\n'))}
            className="tap-control rounded-full border border-transparent bg-[var(--wp-accent-soft)] px-2.5 py-1 text-left text-xs text-[var(--wp-accent)] disabled:opacity-45"
          >
            + {text.replace(/\.$/, '')}
          </button>
        ))}
      </div>
      <p className="text-xs text-[var(--wp-muted)]">
        Instructions change tone, emphasis, length and order. They are never used as facts: to add
        something new, put it in your profile first.
      </p>
    </div>
  );
}

export function StandingInstructions() {
  const query = useTailorPreferencesQuery();
  const save = useSavePreferencesMutation();
  /** Null until the user types, so the saved text shows through. */
  const [draft, setDraft] = useState<string | null>(null);
  const saved = query.data?.standing_instructions ?? '';
  const value = draft ?? saved;
  const dirty = draft !== null && draft.trim() !== saved;

  return (
    <details className="rounded-[12px] border border-[var(--wp-hairline)] bg-[var(--wp-raised)] px-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 py-2.5 text-xs font-medium">
        <span>Standing instructions</span>
        {saved ? <Badge variant="success">On for every job</Badge> : null}
        {dirty ? <Badge variant="warning">Not saved</Badge> : null}
      </summary>
      <div className="space-y-2 pb-3">
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--wp-muted)]">
          <span>Applied to every new version, for all jobs.</span>
          <CharCount value={value} />
        </div>
        <Textarea
          aria-label="Standing instructions"
          rows={3}
          value={value}
          disabled={!query.data}
          placeholder="For example: plain language, no buzzwords."
          onChange={(e) => setDraft(e.target.value)}
        />
        {query.isError ? (
          <Notice tone="warning">Could not load standing instructions: {query.error.message}</Notice>
        ) : null}
        {save.isError ? <Notice tone="danger">Not saved: {save.error.message}</Notice> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={!dirty || save.isPending || charCount(value) > MAX_INSTRUCTION_CHARS}
            onClick={() => save.mutate(value, { onSuccess: () => setDraft(null) })}
          >
            {save.isPending ? 'Saving…' : 'Save standing instructions'}
          </Button>
          {dirty ? (
            <span className="text-xs text-[var(--wp-warn)]">
              New versions use the saved text until you save.
            </span>
          ) : null}
        </div>
      </div>
    </details>
  );
}
