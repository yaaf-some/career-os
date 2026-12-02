import type { ReactNode } from 'react';
import { Button, FloatingBar } from '@/components/ui';

export interface StepAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
}

/**
 * One decision per screen: a title, a short lead, the fields, and a bar in the
 * thumb zone with the one primary action. Skip and Back are always there.
 */
export function StepFrame({
  title,
  lead,
  children,
  primary,
  onSkip,
  skipLabel = 'Skip for now',
  onBack,
}: {
  title: string;
  lead?: string;
  children: ReactNode;
  primary: StepAction;
  onSkip?: () => void;
  skipLabel?: string;
  onBack?: () => void;
}) {
  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-labelledby="step-title">
      <div className="flex-1 space-y-4 px-4 pb-4 pt-2 md:px-0">
        <div className="space-y-1">
          <h1 id="step-title" className="font-serif text-2xl font-semibold text-primary">
            {title}
          </h1>
          {lead ? <p className="text-sm text-secondary">{lead}</p> : null}
        </div>
        {children}
      </div>
      <FloatingBar
        className="sticky bottom-0 mx-2 mb-2 flex items-center gap-2 p-2 pb-[max(var(--space-2,0.5rem),env(safe-area-inset-bottom,0px))] md:mx-0 md:mb-0"
        role="group"
        aria-label="Step actions"
      >
        {onBack ? (
          <Button variant="ghost" onClick={onBack}>
            Back
          </Button>
        ) : null}
        {onSkip ? (
          <Button variant="ghost" onClick={onSkip}>
            {skipLabel}
          </Button>
        ) : null}
        <Button
          variant="primary"
          className="ml-auto"
          disabled={primary.disabled || primary.busy}
          onClick={primary.onClick}
        >
          {primary.busy ? 'Working…' : primary.label}
        </Button>
      </FloatingBar>
    </section>
  );
}

/** A labelled field. The label is a real `<label>` so it reads out and focuses. */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-secondary">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}
