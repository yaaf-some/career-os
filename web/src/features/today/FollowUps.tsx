import { AlarmClock, Check } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { stageFromApi } from '@/api/jobs';
import { Badge, Button, Input, Notice, StageBadge, useToast } from '@/components/ui';
import { errorText } from '@/features/job/activity/api';
import { formatWhen, inputToIso, isAfterNow, morningIn } from '@/features/job/activity/format';
import { OutsideLink } from '@/features/job/activity/parts';
import { useCompleteFollowUpMutation, useSnoozeMutation, type FollowUpItem } from './api';
import { calendarLink } from './links';
import { RowTitle } from './parts';

const SNOOZE = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'Next week', days: 7 },
];

export function FollowUpRow({
  item,
  email,
  onOpen,
}: {
  item: FollowUpItem;
  email: string | null;
  onOpen: () => void;
}) {
  const done = useCompleteFollowUpMutation();
  const snooze = useSnoozeMutation();
  const { showToast } = useToast();
  const [choosing, setChoosing] = useState(false);
  const [custom, setCustom] = useState('');
  const busy = done.isPending || snooze.isPending;
  const error = done.error ?? snooze.error;
  const name = `${item.company} follow-up`;
  const customIso = inputToIso(custom);
  const customOk = customIso !== null && isAfterNow(customIso);
  const eventLink = calendarLink(item.calendarLink, email);

  // `mutateAsync`: the row can leave the list before the request settles, and
  // `mutate` callbacks don't run for a row that is gone.
  const snoozeTo = (until: string | null) => {
    if (!until || busy) return;
    done.reset();
    const unchanged = item.calendarStartsAt ? '. The Calendar reminder did not move.' : '';
    snooze.mutateAsync({ jobId: item.jobId, until }).then(
      () => {
        setChoosing(false);
        const message = `Snoozed ${item.company} to ${formatWhen(until)}${unchanged}`;
        showToast({ tone: 'success', message });
      },
      () => {},
    );
  };

  const markDone = () => {
    snooze.reset();
    done.mutateAsync({ jobId: item.jobId, dueAt: item.dueAt }).then(
      () => showToast({ tone: 'success', message: `Follow-up with ${item.company} marked done` }),
      () => {},
    );
  };

  const submitCustom = (event: FormEvent) => {
    event.preventDefault();
    if (customOk) snoozeTo(customIso);
  };

  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <RowTitle company={item.company} role={item.role} onOpen={onOpen}>
        {item.overdue ? <Badge variant="danger">Overdue</Badge> : null}
      </RowTitle>
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--wp-muted)]">
        <StageBadge stage={stageFromApi(item.stage)} />
        <span>
          {item.overdue ? 'Was due' : 'Due'} {formatWhen(item.dueAt)}
        </span>
        {item.followupCount > 0 ? <span>· {item.followupCount} done before</span> : null}
      </div>
      {item.calendarStartsAt ? (
        <div className="space-y-1.5 rounded-[10px] bg-[var(--wp-raised)] px-3 py-2 text-xs text-[var(--wp-secondary)]">
          <p>
            Calendar reminder: {formatWhen(item.calendarStartsAt)}. Done and Snooze don’t change
            it; move or delete it in Google Calendar.
          </p>
          {eventLink ? (
            <OutsideLink href={eventLink} label={`Open reminder in Calendar: ${item.company}`}>
              Open in Calendar
            </OutsideLink>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          className="min-h-11"
          disabled={busy}
          aria-label={`Mark ${name} done`}
          onClick={markDone}
        >
          <Check aria-hidden="true" className="h-4 w-4" />
          <span>Done</span>
        </Button>
        <Button
          className="min-h-11"
          disabled={busy}
          aria-expanded={choosing}
          aria-label={`Snooze ${name}`}
          onClick={() => setChoosing((open) => !open)}
        >
          <AlarmClock aria-hidden="true" className="h-4 w-4" />
          <span>Snooze</span>
        </Button>
      </div>
      {choosing ? (
        <div className="space-y-2 rounded-[12px] border border-[var(--wp-hairline)] p-3">
          <div className="flex flex-wrap gap-2">
            {SNOOZE.map((option) => (
              <Button
                key={option.days}
                size="sm"
                className="min-h-10"
                disabled={busy}
                onClick={() => snoozeTo(inputToIso(morningIn(option.days)))}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-[var(--wp-muted)]">These are 9:00 in the morning, your time.</p>
          <form onSubmit={submitCustom} className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 space-y-1">
              <span className="text-xs text-[var(--wp-muted)]">Or pick a time</span>
              <Input
                type="datetime-local"
                className="block min-h-11 min-w-0 max-w-full appearance-none"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            </label>
            <Button type="submit" className="min-h-11" disabled={!customOk || busy}>
              Set
            </Button>
          </form>
          {custom && !customOk ? (
            <p className="text-xs text-[var(--wp-bad)]">Pick a time that is still ahead.</p>
          ) : null}
        </div>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error)}</Notice> : null}
    </li>
  );
}
