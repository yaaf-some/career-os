import { Bookmark, ExternalLink, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTriageMutation } from '@/api/queries';
import type { JobDetail } from '@/api/types';
import { Button, Notice, PaperSheet, useToast } from '@/components/ui';
import { tint } from '@/lib/stages';
import { errorText } from './api';

export function KindIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"
      style={{ color, backgroundColor: tint(color, 17) }}
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}

/** One section of the Activity tab, with its own color. */
export function Section({
  id,
  title,
  icon,
  color,
  trailing,
  children,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  color: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PaperSheet id={id} className="scroll-mt-4 space-y-3 overflow-hidden p-4">
      <div
        className="-mx-4 -mt-4 flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3"
        style={{ backgroundImage: `linear-gradient(100deg, ${tint(color, 14)}, transparent 70%)` }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <KindIcon icon={icon} color={color} />
          <h3 className="text-sm font-semibold text-[var(--wp-ink)]">{title}</h3>
        </div>
        {trailing}
      </div>
      {children}
    </PaperSheet>
  );
}

const LINK_CLASS =
  'tap-control inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-[var(--wp-hairline)] bg-[var(--wp-surface)] px-3 text-xs font-medium text-[var(--wp-ink)] hover:bg-[var(--wp-raised)]';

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
      <button type="button" className="underline" onClick={retry}>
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
    <div className="space-y-2 rounded-[12px] bg-[var(--wp-warn-soft)] p-3">
      <p className="text-xs text-[var(--wp-ink)]">{reason}</p>
      <Button
        variant="primary"
        className="min-h-11"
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
