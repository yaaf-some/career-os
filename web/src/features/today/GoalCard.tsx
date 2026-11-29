import { Flame, Target } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Confetti, Input, Notice } from '@/components/ui';
import { errorText } from '@/features/job/activity/api';
import { Section } from '@/features/job/activity/parts';
import { useWeeklyGoalMutation } from './api';
import type { Streak } from './time';

export const CELEBRATED_KEY = 'career-os-goal-celebrated';

/** True once per week on this device, the first time the goal is seen reached. */
function useCelebration(reached: boolean, week: string): boolean {
  const [celebratedWeek, setCelebratedWeek] = useState<string | null>(null);
  useEffect(() => {
    if (!reached) return;
    try {
      if (window.localStorage.getItem(CELEBRATED_KEY) === week) return;
      window.localStorage.setItem(CELEBRATED_KEY, week);
    } catch {
      // Without storage it would replay on every visit, so it stays quiet.
      return;
    }
    setCelebratedWeek(week);
  }, [reached, week]);
  return reached && celebratedWeek === week;
}

function GoalForm({ goal, onClose }: { goal: number | null; onClose?: () => void }) {
  const save = useWeeklyGoalMutation();
  const [draft, setDraft] = useState(String(goal ?? 5));
  const value = Number(draft);
  const valid = Number.isInteger(value) && value >= 1 && value <= 200;
  const send = (next: number) => save.mutate(next, { onSuccess: () => onClose?.() });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && !save.isPending) send(value);
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block text-xs text-[var(--wp-muted)]">Applications each week</span>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={200}
            className="min-h-11 w-28"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <Button type="submit" variant="primary" className="min-h-11" disabled={!valid || save.isPending}>
          Save goal
        </Button>
        {goal !== null ? (
          <Button variant="ghost" className="min-h-11" disabled={save.isPending} onClick={() => send(0)}>
            Remove goal
          </Button>
        ) : null}
        {onClose ? (
          <Button variant="ghost" className="min-h-11" onClick={onClose}>
            Cancel
          </Button>
        ) : null}
      </div>
      {save.isError ? <Notice tone="danger">{errorText(save.error)}</Notice> : null}
    </form>
  );
}

function StreakLine({ streak }: { streak: Streak }) {
  const { days, activeToday } = streak;
  const text =
    days === 0
      ? 'No streak yet. One step today starts one.'
      : `${days}-day streak${activeToday ? '' : '. Do one thing today to keep it.'}`;
  return (
    <div className="space-y-0.5">
      <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--wp-ink)]">
        <Flame
          aria-hidden="true"
          className="h-4 w-4 shrink-0"
          style={{ color: days > 0 ? 'var(--hue-1)' : 'var(--wp-muted)' }}
        />
        <span>{text}</span>
      </p>
      <p className="text-xs text-[var(--wp-muted)]">
        A day counts when you triage a job, move a stage, finish a follow-up or log activity.
      </p>
    </div>
  );
}

export function GoalCard({
  goal,
  applied,
  week,
  streak,
}: {
  goal: number | null;
  /** Applications so far this week. */
  applied: number;
  /** The week's first day, which names it. */
  week: string;
  streak: Streak;
}) {
  const [editing, setEditing] = useState(false);
  const reached = goal !== null && applied >= goal;
  const celebrate = useCelebration(reached, week);
  const noun = (n: number) => (n === 1 ? 'application' : 'applications');
  return (
    <div className="relative" data-testid="goal-card">
      <Section id="today-goal" title="This week" icon={Target} color="var(--hue-3)">
        {goal === null ? (
          <>
            <p className="text-sm text-[var(--wp-secondary)]">
              {applied} {noun(applied)} so far. Set a weekly goal to track your pace.
            </p>
            <GoalForm goal={null} />
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-[var(--wp-ink)]">
                {applied} of {goal} {noun(goal)}
              </p>
              {!editing ? (
                <Button size="sm" variant="ghost" className="min-h-10" onClick={() => setEditing(true)}>
                  Edit goal
                </Button>
              ) : null}
            </div>
            <div
              role="progressbar"
              aria-label="Weekly application goal"
              aria-valuemin={0}
              aria-valuemax={goal}
              aria-valuenow={Math.min(applied, goal)}
              aria-valuetext={`${applied} of ${goal} ${noun(goal)}`}
              className="h-3 overflow-hidden rounded-full bg-[var(--wp-raised)]"
            >
              <div
                className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none"
                style={{
                  width: `${Math.min(100, (applied / goal) * 100)}%`,
                  backgroundColor: reached ? 'var(--wp-good)' : 'var(--hue-3)',
                }}
              />
            </div>
            <p className="text-xs text-[var(--wp-secondary)]">
              {reached
                ? 'Goal reached. Nice work.'
                : `${goal - applied} to go before Monday.`}
            </p>
            {editing ? <GoalForm goal={goal} onClose={() => setEditing(false)} /> : null}
          </>
        )}
        <StreakLine streak={streak} />
      </Section>
      {celebrate ? <Confetti /> : null}
    </div>
  );
}
