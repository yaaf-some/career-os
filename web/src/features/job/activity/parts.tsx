import { Bookmark, ExternalLink, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTriageMutation } from '@/api/queries';
import type { JobDetail } from '@/api/types';
import { Button, Notice, PaperSheet, useToast } from '@/components/ui';
import { errorText } from './api';

export function KindIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-raised text-secondary"
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}

/** One titled section, used by the Activity tab and Today. */
export function Section({
  id,
  title,
  icon: Icon,
  trailing,
  children,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PaperSheet id={id} className="scroll-mt-4 space-y-3 p-4">
      <div className="flex min-h-control-sm flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
          <h3 className="text-sm font-semibold text-primary">{title}</h3>
        </div>
        {trailing}
      </div>
      {children}
    </PaperSheet>
  );
}

const LINK_CLASS =
  'tap-control inline-flex min-h-control-sm items-center gap-2 rounded-md border border-hairline bg-surface px-3 text-xs font-medium text-primary hover:bg-raised';

export function OutsideLink({
  href,
  label,
  children,
}: {
  href: string;
  /** Accessible name, when the visible text repeats across rows. */
  label?: string;
  children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} className={LINK_CLASS}>
      <span>{children}</span>
      <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
    </a>
  );
}

export function LoadFailure({
  what,
  error,
  retry,
}: {
  what: string;
  error: unknown;
  retry: () => void;
}) {
  return (
    <Notice tone="danger">
      Could not load {what}: {errorText(error)}{' '}
      <button type="button" className="hit-target underline" onClick={retry}>
        Try again
      </button>
    </Notice>
  );
}

/** For things that need the job in the pipeline: say why, and offer to save it. */
export function SaveJobPrompt({ job, reason }: { job: JobDetail; reason: string }) {
  const triage = useTriageMutation();
  const { showToast } = useToast();
  return (
    <div className="space-y-2 rounded-lg bg-warn-soft p-3">
      <p className="text-xs text-primary">{reason}</p>
      <Button
        variant="primary"
        disabled={triage.isPending}
        onClick={() =>
          triage.mutate(
            { id: job.id, payload: { action: 'shortlist' } },
            {
              onSuccess: () => showToast({ tone: 'success', message: `Saved ${job.company}` }),
            },
          )
        }
      >
        <Bookmark className="h-4 w-4" />
        <span>Save this job</span>
      </Button>
      {triage.isError ? <Notice tone="danger">{errorText(triage.error)}</Notice> : null}
    </div>
  );
}
