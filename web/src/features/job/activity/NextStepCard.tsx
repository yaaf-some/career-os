import { AlarmClock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { JobDetail } from '@/api/types';
import { Badge, Button, Input, Notice, Textarea, useToast } from '@/components/ui';
import { errorText, useJobActivityQuery, useNextStepMutation, type NextStepPatch } from './api';
import { formatWhen, inputToIso, isAfterNow, isoToInput, morningIn } from './format';
import { LoadFailure, Section } from './parts';

const QUICK = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'In a week', days: 7 },
];

/** The follow-up date and the application notes. */
export function NextStepCard({ job }: { job: JobDetail }) {
  const query = useJobActivityQuery(job.id);
  const save = useNextStepMutation(job.id);
  const { showToast } = useToast();
  // `null` shows what is stored, so a refetch never overwrites what is typed.
  const [followUpDraft, setFollowUpDraft] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);

  const data = query.data;
  const storedFollowUp = isoToInput(data?.nextFollowUpAt);
  const followUp = followUpDraft ?? storedFollowUp;
  const notes = notesDraft ?? data?.notes ?? '';
  const followUpChanged = followUpDraft !== null && followUpDraft !== storedFollowUp;
  const notesChanged = notesDraft !== null && notesDraft !== (data?.notes ?? '');
  const dirty = followUpChanged || notesChanged;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || save.isPending) return;
    const patch: NextStepPatch = {};
    if (followUpChanged) patch.nextFollowUpAt = inputToIso(followUp);
    if (notesChanged) patch.notes = notes;
    save.mutate(patch, {
      onSuccess: () => {
        // Anything typed while saving stays.
        setFollowUpDraft((now) => (now === followUpDraft ? null : now));
        setNotesDraft((now) => (now === notesDraft ? null : now));
        showToast({ tone: 'success', message: 'Next step saved' });
      },
    });
  };

  const due = data?.nextFollowUpAt ?? null;

  return (
    <Section
      id="activity-next"
      title="Next step"
      icon={AlarmClock}
      color="var(--hue-1)"
      trailing={
        due ? (
          <Badge variant={isAfterNow(due) ? 'brand' : 'danger'}>
            {isAfterNow(due) ? 'Follow up' : 'Overdue'} · {formatWhen(due)}
          </Badge>
        ) : null
      }
    >
      {query.isError && !data ? (
        <LoadFailure
          what="the follow-up and notes"
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : null}
      {data && !data.applicationId ? (
        <p className="text-xs text-[var(--wp-muted)]">
          This job isn’t in your pipeline yet. Saving a follow-up or notes adds it as Saved.
        </p>
      ) : null}
      <form onSubmit={submit} className="space-y-3">
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-xs text-[var(--wp-muted)]">Follow up on</span>
            <Input
              type="datetime-local"
              className="block min-h-11 min-w-0 max-w-full appearance-none"
              value={followUp}
              disabled={!data}
              onChange={(e) => setFollowUpDraft(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map((quick) => (
              <Button
                key={quick.days}
                size="sm"
                className="min-h-10"
                disabled={!data}
                onClick={() => setFollowUpDraft(morningIn(quick.days))}
              >
                {quick.label}
              </Button>
            ))}
            {followUp ? (
              <Button
                size="sm"
                variant="ghost"
                className="min-h-10"
                onClick={() => setFollowUpDraft('')}
              >
                Clear date
              </Button>
            ) : null}
          </div>
        </div>
        <label className="block space-y-1">
          <span className="text-xs text-[var(--wp-muted)]">Application notes</span>
          <Textarea
            rows={3}
            placeholder="Where things stand, who to nudge, what to ask"
            maxLength={10000}
            value={notes}
            disabled={!data}
            onChange={(e) => setNotesDraft(e.target.value)}
          />
        </label>
        <Button type="submit" className="min-h-11" disabled={!dirty || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save next step'}
        </Button>
        <p className="text-xs text-[var(--wp-muted)]">
          Saving the date doesn’t create a calendar event; add a reminder below for that.
        </p>
        {save.isError ? <Notice tone="danger">{errorText(save.error)}</Notice> : null}
      </form>
    </Section>
  );
}
