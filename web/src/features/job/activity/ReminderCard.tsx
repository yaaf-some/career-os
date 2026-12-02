import { CalendarPlus, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import type { JobDetail } from '@/api/types';
import { Badge, Button, Input, Notice, SegmentedControl, Textarea, useToast } from '@/components/ui';
import {
  REMINDER_KINDS,
  errorText,
  useDeleteCalendarReminderMutation,
  useReminderMutation,
  type ReminderKind,
} from './api';
import { formatWhen, inputToIso, isAfterNow, morningIn } from './format';
import { REMINDER_STYLES } from './kinds';
import { KindIcon, Section } from './parts';

const KIND_OPTIONS = REMINDER_KINDS.map((id) => ({ value: id, label: REMINDER_STYLES[id].label }));

const EXPLAIN: Record<ReminderKind, string> = {
  followup:
    'Creates a follow-up reminder in Apple Reminders (VTODO) and also sets this job’s follow-up date.',
  prep: 'Creates a 30-minute Apple Calendar prep event (VEVENT); leaves the follow-up date as it is.',
  interview:
    'Creates a 30-minute Apple Calendar interview event (VEVENT); leaves the follow-up date as it is.',
};

const DEFAULT_TITLE: Record<ReminderKind, string> = {
  followup: 'Follow up',
  prep: 'Interview prep',
  interview: 'Interview',
};

export function ReminderCard({ job }: { job: JobDetail }) {
  const mutation = useReminderMutation(job.id);
  const removeMutation = useDeleteCalendarReminderMutation(job.id);
  const { showToast } = useToast();
  const [kind, setKind] = useState<ReminderKind>('followup');
  // `null` follows the kind until the title is typed over.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState(() => morningIn(1));
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const title = titleDraft ?? `${job.company}: ${DEFAULT_TITLE[kind]}`;
  const startsAtIso = inputToIso(startsAt);
  const explainId = useId();
  const titleErrorId = useId();
  const startsErrorId = useId();
  const titleInvalid = submitted && !title.trim();
  const startsInvalid = submitted && !startsAtIso;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!title.trim() || !startsAtIso || mutation.isPending) return;
    const trimmedLocation = kind !== 'followup' ? location.trim() : '';
    mutation.mutate(
      {
        kind,
        title: title.trim(),
        startsAt: startsAtIso,
        notes,
        ...(trimmedLocation ? { location: trimmedLocation } : {}),
      },
      {
        onSuccess: () => {
          setSubmitted(false);
          setTitleDraft(null);
          setLocation('');
          setNotes('');
          showToast({
            tone: 'success',
            message:
              kind === 'followup'
                ? 'Follow-up reminder saved'
                : 'Calendar reminder added',
          });
        },
      },
    );
  };

  return (
    <Section id="activity-calendar" title="Calendar reminder" icon={CalendarPlus}>
      <form onSubmit={submit} className="space-y-3">
        <SegmentedControl
          ariaLabel="Reminder kind"
          fullWidth
          value={kind}
          onValueChange={(next) => {
            setKind(next);
            mutation.reset();
          }}
          options={KIND_OPTIONS}
        />
        <p id={explainId} className="text-xs text-muted">
          {EXPLAIN[kind]}
          {job.inPipeline ? '' : ' Adding it also saves this job to your pipeline.'}
        </p>
        <label className="block space-y-1">
          {/* Not "Title": the job editor on the overview tab stays mounted. */}
          <span className="text-xs text-muted">Event name</span>
          <Input
            name="title"
            type="text"
            maxLength={200}
            aria-invalid={titleInvalid || undefined}
            aria-describedby={titleInvalid ? titleErrorId : explainId}
            value={title}
            onChange={(e) => setTitleDraft(e.target.value)}
          />
        </label>
        {titleInvalid ? (
          <p id={titleErrorId} role="alert" className="text-xs text-bad">
            Enter an event name.
          </p>
        ) : null}
        <label className="block space-y-1">
          <span className="text-xs text-muted">Starts (your time, 30 minutes)</span>
          <Input
            name="startsAt"
            type="datetime-local"
            className="block min-w-0 max-w-full appearance-none"
            aria-invalid={startsInvalid || undefined}
            aria-describedby={startsInvalid ? startsErrorId : undefined}
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
          />
        </label>
        {startsInvalid ? (
          <p id={startsErrorId} role="alert" className="text-xs text-bad">
            Choose a valid date and time.
          </p>
        ) : null}
        {kind !== 'followup' ? (
          <label className="block space-y-1">
            <span className="text-xs text-muted">Location (optional)</span>
            <Input
              name="location"
              type="text"
              maxLength={500}
              placeholder="Video call link or office address"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
        ) : null}
        <Textarea
          name="notes"
          aria-label="Prep notes"
          rows={2}
          placeholder="Notes for the event (optional)"
          maxLength={8000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Adding…' : 'Add calendar reminder'}
        </Button>
        {mutation.isError ? <Notice tone="danger">{errorText(mutation.error)}</Notice> : null}
      </form>

      {removeMutation.isError ? (
        <Notice tone="danger">{errorText(removeMutation.error)}</Notice>
      ) : null}

      {job.calendarReminders.length > 0 ? (
        <ul aria-label="Calendar events" className="space-y-2">
          {job.calendarReminders.map((event) => {
            const style = REMINDER_STYLES[event.kind ?? 'followup'] ?? REMINDER_STYLES.followup;
            return (
              <li key={event.id} className="flex items-start gap-3 rounded-lg bg-raised p-3">
                <KindIcon icon={style.icon} />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words text-sm font-medium text-primary">{event.title}</p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="text-secondary">{style.label}</span>
                    <span>{formatWhen(event.startsAt)}</span>
                    {isAfterNow(event.startsAt) ? <Badge>Upcoming</Badge> : null}
                    {event.syncState === 'pending_push' ? (
                      <Badge variant="warning">Pending sync</Badge>
                    ) : null}
                  </p>
                  {event.location ? (
                    <p className="break-words text-xs text-muted">{event.location}</p>
                  ) : null}
                  {event.notes ? (
                    <p className="whitespace-pre-wrap break-words text-xs text-secondary">
                      {event.notes}
                    </p>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={removeMutation.isPending}
                  aria-label={`Remove ${event.title}`}
                  onClick={() =>
                    removeMutation.mutate(event.id, {
                      onSuccess: () =>
                        showToast({ tone: 'success', message: `Removed ${event.title}` }),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" className="h-4 w-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Section>
  );
}
