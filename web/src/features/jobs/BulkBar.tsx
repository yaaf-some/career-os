import { useState } from 'react';
import type { JobSummary, PipelineStage } from '@/api/types';
import { Button, Input } from '@/components/ui';
import { STAGES, stageStyle } from '@/lib/stages';
import { ConfirmDialog } from './ConfirmDialog';
import type { BulkOp } from './api';
import { matchesStatus } from './filters';

export interface BulkPlan {
  op: BulkOp;
  /** The jobs the change is sent for. */
  ids: string[];
  /** Selected jobs the change does not apply to. */
  leftAlone: number;
  /** Past tense for the report, such as "Archived". */
  done: string;
}

function plural(n: number): string {
  return `${n} ${n === 1 ? 'job' : 'jobs'}`;
}

/** Which of the selected jobs a change applies to. */
export function planBulk(op: BulkOp, selected: readonly JobSummary[]): BulkPlan {
  const applies = (job: JobSummary): boolean => {
    // Triage verdicts are for jobs that are not in the pipeline yet.
    if (op.type === 'save') return !job.inPipeline;
    if (op.type === 'skip') return !job.inPipeline && !matchesStatus(job, 'skipped');
    // Not blacklisted jobs: that verdict is not undone in bulk.
    if (op.type === 'restore') return job.triageStatus === 'skipped' && !job.inPipeline;
    if (op.type === 'stage') return !(job.inPipeline && job.stage === op.stage);
    return true;
  };
  const ids = selected.filter(applies).map((j) => j.id);
  const done = {
    save: 'Saved',
    skip: 'Skipped',
    restore: 'Returned to review:',
    archive: 'Archived',
    unarchive: 'Restored',
    stage: op.type === 'stage' ? `Moved to ${stageStyle(op.stage).label}:` : '',
    tag: op.type === 'tag' ? `Tagged "${op.tag}":` : '',
  }[op.type];
  return { op, ids, leftAlone: selected.length - ids.length, done };
}

function confirmCopy(plan: BulkPlan) {
  const count = plural(plan.ids.length);
  const alone = plan.leftAlone;
  if (plan.op.type === 'skip') {
    return {
      title: `Skip ${count}?`,
      description: `They leave your review queue.${alone ? ` ${plural(alone)} already skipped or in your pipeline will be left alone.` : ''}`,
      label: `Skip ${count}`,
      danger: true,
    };
  }
  if (plan.op.type === 'archive') {
    return {
      title: `Archive ${count}?`,
      description:
        'They are hidden from your list and board. You can restore them from the archived view.',
      label: `Archive ${count}`,
      danger: true,
    };
  }
  if (plan.op.type === 'stage') {
    const stage = stageStyle(plan.op.stage).label;
    return {
      title: `Move ${count} to ${stage}?`,
      description: [
        plan.op.stage === 'applied'
          ? 'Jobs without an applied date get today. If Linear is connected, an issue is created for each one that has none.'
          : 'Jobs not yet in your pipeline are added to it.',
        alone ? `${plural(alone)} already there.` : '',
      ].join(' '),
      label: `Move ${count}`,
      danger: plan.op.stage === 'archived',
    };
  }
  return null;
}

export function BulkBar({
  selected,
  matching,
  archived,
  busy,
  onSelectAll,
  onClear,
  onDone,
  onRun,
}: {
  selected: readonly JobSummary[];
  /** How many jobs match the current filters. */
  matching: number;
  archived: boolean;
  busy: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onDone: () => void;
  onRun: (plan: BulkPlan) => void;
}) {
  const [pending, setPending] = useState<BulkPlan | null>(null);
  const [tagOpen, setTagOpen] = useState(false);
  const [tag, setTag] = useState('');

  const choose = (op: BulkOp) => {
    const plan = planBulk(op, selected);
    if (confirmCopy(plan)) setPending(plan);
    else onRun(plan);
  };
  const none = busy || selected.length === 0;
  const can = (op: BulkOp) => !busy && planBulk(op, selected).ids.length > 0;
  const copy = pending ? confirmCopy(pending) : null;

  return (
    <div
      role="region"
      aria-label="Bulk actions"
      className="paper-floating sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-30 space-y-2 rounded-[16px] p-3 md:bottom-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[var(--wp-ink)]" aria-live="polite">
          {busy ? 'Working…' : `${selected.length} selected`}
        </span>
        <span className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={onSelectAll} disabled={busy || !matching}>
            Select all {matching}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClear} disabled={none}>
            Clear
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone} disabled={busy}>
            Done
          </Button>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {archived ? (
          <Button
            size="sm"
            variant="primary"
            disabled={none}
            onClick={() => choose({ type: 'unarchive' })}
          >
            Restore
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="primary"
              disabled={!can({ type: 'save' })}
              onClick={() => choose({ type: 'save' })}
            >
              Save
            </Button>
            <Button
              size="sm"
              disabled={!can({ type: 'skip' })}
              onClick={() => choose({ type: 'skip' })}
            >
              Skip
            </Button>
            {can({ type: 'restore' }) ? (
              <Button size="sm" onClick={() => choose({ type: 'restore' })}>
                Back to review
              </Button>
            ) : null}
            <select
              aria-label="Set stage for selected jobs"
              value=""
              disabled={none}
              onChange={(e) =>
                choose({ type: 'stage', stage: e.target.value as PipelineStage })
              }
              className="h-8 rounded-[10px] border border-[var(--wp-hairline)] bg-[var(--wp-surface)] px-2 text-xs font-medium text-[var(--wp-ink)] disabled:opacity-45"
            >
              <option value="" disabled>
                Set stage…
              </option>
              {STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <Button size="sm" disabled={none} onClick={() => setTagOpen(true)}>
              Tag
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={none}
              onClick={() => choose({ type: 'archive' })}
            >
              Archive
            </Button>
          </>
        )}
      </div>

      <ConfirmDialog
        open={pending !== null}
        title={copy?.title ?? ''}
        description={copy?.description}
        confirmLabel={copy?.label ?? 'Confirm'}
        danger={copy?.danger}
        confirmDisabled={!pending?.ids.length}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) onRun(pending);
          setPending(null);
        }}
      />
      <ConfirmDialog
        open={tagOpen}
        title={`Tag ${plural(selected.length)}`}
        confirmLabel="Add tag"
        confirmDisabled={!tag.trim()}
        onCancel={() => setTagOpen(false)}
        onConfirm={() => {
          setTagOpen(false);
          onRun(planBulk({ type: 'tag', tag: tag.trim() }, selected));
          setTag('');
        }}
      >
        <Input
          autoFocus
          aria-label="Tag for selected jobs"
          placeholder="Tag name"
          maxLength={40}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}
