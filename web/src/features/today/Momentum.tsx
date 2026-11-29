import { Trophy } from 'lucide-react';
import { stageFromApi } from '@/api/jobs';
import { Badge, Skeleton } from '@/components/ui';
import { formatWhen } from '@/features/job/activity/format';
import { LoadFailure, Section } from '@/features/job/activity/parts';
import type { JobTab } from '@/features/job/tabs';
import { stageStyle } from '@/lib/stages';
import { useMomentumQuery, type Momentum as MomentumData } from './api';
import { Funnel, WeeksChart } from './Charts';
import { GoalCard } from './GoalCard';
import { Quiet, RowTitle, Rows } from './parts';
import { dayKey, isSince, startOfWeek, streak, weeklyCounts } from './time';

type OpenJob = (jobId: string, tab?: JobTab) => void;

const WIN_KINDS = [
  { kind: 'followup', one: 'follow-up done', many: 'follow-ups done' },
  { kind: 'triage', one: 'triage decision', many: 'triage decisions' },
  { kind: 'activity', one: 'activity logged', many: 'activities logged' },
];

function Wins({
  data,
  applied,
  now,
  onOpenJob,
}: {
  data: MomentumData;
  applied: number;
  now: Date;
  onOpenJob: OpenJob;
}) {
  const monday = startOfWeek(now);
  const thisWeek = data.actions.filter((a) => isSince(a.at, monday));
  const chips = [
    { count: applied, one: 'application sent', many: 'applications sent' },
    ...WIN_KINDS.map((win) => ({
      ...win,
      count: thisWeek.filter((a) => a.kind === win.kind).length,
    })),
  ].filter((chip) => chip.count > 0);
  return (
    <Section id="today-wins" title="Small wins" icon={Trophy} color="var(--stage-offer)">
      {chips.length > 0 ? (
        <ul aria-label="This week" className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <li key={chip.many}>
              <Badge variant="success">
                {chip.count} {chip.count === 1 ? chip.one : chip.many} this week
              </Badge>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>Nothing yet this week. The first step counts.</Quiet>
      )}
      {data.milestones.length > 0 ? (
        <div className="space-y-1">
          <h4 className="text-xs font-semibold text-[var(--wp-secondary)]">
            Reached in the last 14 days
          </h4>
          <Rows>
            {data.milestones.map((m) => (
              <li key={`${m.jobId}-${m.stage}`} className="py-2">
                <RowTitle
                  company={m.company}
                  role={`${stageStyle(stageFromApi(m.stage)).label} · ${m.role}`}
                  onOpen={() => onOpenJob(m.jobId, 'activity')}
                />
                <p className="pl-[52px] text-xs text-[var(--wp-muted)]">{formatWhen(m.reachedAt)}</p>
              </li>
            ))}
          </Rows>
        </div>
      ) : null}
    </Section>
  );
}

function thisAndPastWeeks(data: MomentumData, now: Date) {
  const weeks = weeklyCounts(
    data.applications.map((a) => a.appliedAt),
    now,
  );
  return { weeks, applied: weeks[weeks.length - 1].count };
}

/** The weekly goal and the streak. */
export function GoalBlock() {
  const query = useMomentumQuery();
  const data = query.data;
  if (!data) {
    return query.isError ? (
      <LoadFailure
        what="your goal and progress"
        error={query.error}
        retry={() => void query.refetch()}
      />
    ) : (
      <Skeleton className="h-32 w-full" />
    );
  }
  const now = new Date();
  return (
    <GoalCard
      goal={data.weeklyGoal}
      applied={thisAndPastWeeks(data, now).applied}
      week={dayKey(startOfWeek(now))}
      streak={streak(
        data.actions.map((a) => a.at),
        now,
      )}
    />
  );
}

/** Small wins and the charts. A load failure is reported by `GoalBlock`. */
export function ProgressBlock({ onOpenJob }: { onOpenJob: OpenJob }) {
  const data = useMomentumQuery().data;
  if (!data) return null;
  const now = new Date();
  const { weeks, applied } = thisAndPastWeeks(data, now);
  return (
    <>
      <Wins data={data} applied={applied} now={now} onOpenJob={onOpenJob} />
      <WeeksChart weeks={weeks} goal={data.weeklyGoal} />
      <Funnel steps={data.funnel} />
    </>
  );
}
