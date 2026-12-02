import { AlarmClock, Check } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { stageFromApi } from '@/api/jobs';
import { Badge, Button, Input, Notice, StageBadge, useToast } from '@/components/ui';
import { errorText } from '@/features/job/activity/api';
import { formatWhen, inputToIso, isAfterNow, morningIn } from '@/features/job/activity/format';
import { useCompleteFollowUpMutation, useSnoozeMutation, type FollowUpItem } from './api';
import { RowTitle } from './parts';

const SNOOZE = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'Next week', days: 7 },
];

export function FollowUpRow({
  item,
  onOpen,
}: {
  item: FollowUpItem;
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

  // `mutateAsync`: the row can leave the list before the request settles, and
  // `mutate` callbacks don't run for a row that is gone.
  const snoozeTo = (until: string | null) => {
    if (!until || busy) return;
    done.reset();
    snooze.mutateAsync({ jobId: item.jobId, until }).then(
      () => {
        setChoosing(false);
        const message = `Snoozed ${item.company} to ${formatWhen(until)}`;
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
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <StageBadge stage={stageFromApi(item.stage)} />
        <span>
          {item.overdue ? 'Was due' : 'Due'} {formatWhen(item.dueAt)}
        </span>
        {item.followupCount > 0 ? <span>· {item.followupCount} done before</span> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={busy}
          aria-label={`Mark ${name} done`}
          onClick={markDone}
        >
          <Check aria-hidden="true" className="h-4 w-4" />
          <span>Done</span>
        </Button>
        <Button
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
        <div className="space-y-2 rounded-lg border border-hairline p-3">
          <div className="flex flex-wrap gap-2">
            {SNOOZE.map((option) => (
              <Button
                key={option.days}
                size="sm"
                disabled={busy}
                onClick={() => snoozeTo(inputToIso(morningIn(option.days)))}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted">These are 9:00 in the morning, your time.</p>
          <form onSubmit={submitCustom} className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 space-y-1">
              <span className="text-xs text-muted">Or pick a time</span>
              <Input
                type="datetime-local"
                className="block min-w-0 max-w-full appearance-none"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            </label>
            <Button type="submit" disabled={!customOk || busy}>
              Set
            </Button>
          </form>
          {custom && !customOk ? (
            <p className="text-xs text-bad">Pick a time that is still ahead.</p>
          ) : null}
        </div>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error)}</Notice> : null}
    </li>
  );
}
