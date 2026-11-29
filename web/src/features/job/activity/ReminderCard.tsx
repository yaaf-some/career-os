import { CalendarPlus } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { newIdempotencyKey } from '@/api/core';
import type { JobDetail } from '@/api/types';
import { Badge, Button, Input, Notice, SegmentedControl, Textarea, useToast } from '@/components/ui';
import { REMINDER_KINDS, errorText, useReminderMutation, type ReminderKind } from './api';
import { formatWhen, inputToIso, isAfterNow, morningIn, webUrl } from './format';
import { REMINDER_STYLES } from './kinds';
import { KindIcon, OutsideLink, Section } from './parts';
import { ConfirmDialog } from '@/features/jobs/ConfirmDialog';

const KIND_OPTIONS = REMINDER_KINDS.map((id) => ({ value: id, label: REMINDER_STYLES[id].label }));

const EXPLAIN: Record<ReminderKind, string> = {
  followup: 'A follow-up reminder also sets this job’s follow-up date to this time.',
  prep: 'A prep reminder leaves the follow-up date as it is.',
  interview: 'An interview reminder leaves the follow-up date as it is.',
};

const DEFAULT_TITLE: Record<ReminderKind, string> = {
  followup: 'Follow up',
  prep: 'Interview prep',
  interview: 'Interview',
};

export function ReminderCard({ job }: { job: JobDetail }) {
  const mutation = useReminderMutation(job.id);
  const { showToast } = useToast();
  const [kind, setKind] = useState<ReminderKind>('followup');
  // `null` follows the kind until the title is typed over.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState(() => morningIn(1));
  const [notes, setNotes] = useState('');
  const title = titleDraft ?? `${job.company}: ${DEFAULT_TITLE[kind]}`;
  const startsAtIso = inputToIso(startsAt);
  const [confirming, setConfirming] = useState(false);
  // JOB-16: one key per confirm dialog, so a double-fired confirm makes nothing new.
  const confirmKey = useRef('');

  // JOB-15: a Calendar event is created only after you confirm it.
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !startsAtIso || mutation.isPending) return;
    confirmKey.current = newIdempotencyKey();
    setConfirming(true);
  };

  const create = () => {
    setConfirming(false);
    if (!startsAtIso) return;
    mutation.mutate(
      {
        kind,
        title: title.trim(),
        startsAt: startsAtIso,
        notes,
        idempotencyKey: confirmKey.current,
      },
      {
        onSuccess: () => {
          setTitleDraft(null);
          setNotes('');
          showToast({ tone: 'success', message: 'Calendar reminder added' });
        },
      },
    );
  };

  return (
    <Section
      id="activity-calendar"
      title="Calendar Reminder"
      icon={CalendarPlus}
      color="var(--hue-3)"
    >
      <form onSubmit={submit} className="space-y-2.5">
        <SegmentedControl
          ariaLabel="Reminder kind"
          fullWidth
          className="[&>button]:min-h-10"
          value={kind}
          onValueChange={setKind}
          options={KIND_OPTIONS}
        />
        <p className="text-xs text-[var(--wp-muted)]">
          {EXPLAIN[kind]}
          {job.inPipeline ? '' : ' Adding it also saves this job to your pipeline.'}
        </p>
        <label className="block space-y-1">
          {/* Not "Title": the job editor on the overview tab stays mounted. */}
          <span className="text-xs text-[var(--wp-muted)]">Event name</span>
          <Input
            type="text"
            className="min-h-11"
            maxLength={200}
            value={title}
            onChange={(e) => setTitleDraft(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-[var(--wp-muted)]">Starts (your time, 30 minutes)</span>
          <Input
            type="datetime-local"
            className="block min-h-11 min-w-0 max-w-full appearance-none"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
          />
        </label>
        <Textarea
          aria-label="Prep notes"
          rows={2}
          placeholder="Notes for the event (optional)"
          maxLength={8000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <Button
          type="submit"
          className="min-h-11"
          disabled={!title.trim() || !startsAtIso || mutation.isPending}
        >
          {mutation.isPending ? 'Adding…' : 'Add Calendar Reminder'}
        </Button>
        {mutation.isError ? <Notice tone="danger">{errorText(mutation.error)}</Notice> : null}
      </form>
      <ConfirmDialog
        open={confirming}
        title="Add this to your Google Calendar?"
        description={`This creates 1 event, “${title.trim()}”, on ${startsAtIso ? formatWhen(startsAtIso) : 'the chosen time'}, in your Google Calendar.`}
        confirmLabel="Add to Calendar"
        onConfirm={create}
        onCancel={() => setConfirming(false)}
      />

      {job.calendarReminders.length > 0 ? (
        <ul aria-label="Calendar events" className="space-y-2">
          {job.calendarReminders.map((event) => {
            const style = REMINDER_STYLES[event.kind ?? 'followup'] ?? REMINDER_STYLES.followup;
            const link = webUrl(event.htmlLink);
            return (
              <li
                key={event.id}
                className="flex gap-3 rounded-[12px] bg-[var(--wp-raised)] p-3"
              >
                <KindIcon icon={style.icon} color={style.color} />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words text-sm font-medium text-[var(--wp-ink)]">
                    {event.title}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--wp-muted)]">
                    <span style={{ color: style.color }}>{style.label}</span>
                    <span>{formatWhen(event.startsAt)}</span>
                    {isAfterNow(event.startsAt) ? <Badge variant="brand">Upcoming</Badge> : null}
                  </p>
                  {event.notes ? (
                    <p className="whitespace-pre-wrap break-words text-xs text-[var(--wp-secondary)]">
                      {event.notes}
                    </p>
                  ) : null}
                  {link ? (
                    <OutsideLink href={link} label={`Open in Calendar: ${event.title}`}>
                      Open in Calendar
                    </OutsideLink>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Section>
  );
}
