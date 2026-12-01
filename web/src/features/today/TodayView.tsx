import {
  AlarmClock,
  ArrowRightCircle,
  CalendarDays,
  Inbox,
  Layers,
  Send,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { stageFromApi } from '@/api/jobs';
import { Button, PageHeader, PaperSheet, ScoreRing, Skeleton, StageBadge } from '@/components/ui';
import { decodeEntities, formatWhen } from '@/features/job/activity/format';
import { LoadFailure, OutsideLink, Section } from '@/features/job/activity/parts';
import type { JobTab } from '@/features/job/tabs';
import { useGoogleAccountEmail } from '@/features/settings/connections/api';
import { stageStyle } from '@/lib/stages';
import { useTodayBoardQuery, type AgendaItem, type TodayBoard } from './api';
import { FollowUpRow } from './FollowUps';
import { calendarLink, gmailLink } from './links';
import { GoalBlock, ProgressBlock } from './Momentum';
import { Quiet, RowTitle, Rows } from './parts';
import { isAllDay } from './time';

// Subjects, senders, snippets and titles come from other people: plain text only.

type OpenJob = (jobId: string, tab?: JobTab) => void;

/** The list limits in `routes/workspace.rs`, so a full list reads as "30+". */
const FOLLOW_UP_LIMIT = 30;
const REPLY_LIMIT = 20;

const capped = (count: number, limit: number) => (count >= limit ? `${limit}+` : String(count));

const ALL_DAY = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function agendaTime(item: AgendaItem): string {
  return isAllDay(item.startsAt, item.endsAt)
    ? `${ALL_DAY.format(new Date(item.startsAt))} · All day`
    : formatWhen(item.startsAt);
}

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView?.({ block: 'start' });
}

function greeting(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The counts as a quiet strip of pills (EVO-22). Each one jumps to its list. */
function StatusStrip({ data, onOpenNew }: { data: TodayBoard; onOpenNew?: () => void }) {
  const due = data.followUpsDue.length;
  const replies = data.unreadReplies.length;
  const pills: { key: string; count: string; label: string; onClick: () => void }[] = [
    {
      key: 'followups',
      count: capped(due, FOLLOW_UP_LIMIT),
      label: plural(due, 'follow-up due', 'follow-ups due'),
      onClick: () => scrollTo('today-followups'),
    },
    {
      key: 'replies',
      count: capped(replies, REPLY_LIMIT),
      label: plural(replies, 'reply waiting', 'replies waiting'),
      onClick: () => scrollTo('today-replies'),
    },
    {
      key: 'new',
      count: String(data.triageWaiting),
      label: plural(data.triageWaiting, 'new job', 'new jobs'),
      onClick: () => (onOpenNew ? onOpenNew() : scrollTo('today-triage')),
    },
    {
      key: 'apply',
      count: String(data.toApplyTotal),
      label: 'saved to apply',
      onClick: () => scrollTo('today-apply'),
    },
  ];
  return (
    <nav aria-label="Today at a glance" className="flex flex-wrap gap-2">
      {pills.map((pill) => (
        <button
          key={pill.key}
          type="button"
          onClick={pill.onClick}
          className="tap-control inline-flex min-h-control-sm items-center gap-1 rounded-full border border-hairline bg-surface px-3 text-xs text-secondary hover:text-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="font-mono-meta font-semibold text-primary">{pill.count}</span>
          <span>{pill.label}</span>
        </button>
      ))}
    </nav>
  );
}

interface NextStep {
  headline: string;
  detail: string;
  action: string;
  run: () => void;
}

/** The one thing worth doing first, in this order: an overdue follow-up, an
 * interview today, a reply waiting, new jobs to review, a saved job to apply to. */
export function pickNextStep(
  data: TodayBoard,
  now: Date,
  onOpenJob: OpenJob,
  onOpenNew?: () => void,
): NextStep | null {
  const followUp = data.followUpsDue[0];
  if (followUp) {
    return {
      headline: `Follow up with ${followUp.company}`,
      detail: `${followUp.role} · due ${formatWhen(followUp.dueAt)}`,
      action: 'Open follow-up',
      run: () => onOpenJob(followUp.jobId, 'activity'),
    };
  }
  const today = now.toDateString();
  const interview = data.agenda.find(
    (item) => item.jobId && new Date(item.startsAt).toDateString() === today,
  );
  if (interview?.jobId) {
    const jobId = interview.jobId;
    return {
      headline: interview.title,
      detail: agendaTime(interview),
      action: 'Open job',
      run: () => onOpenJob(jobId, 'activity'),
    };
  }
  const reply = data.unreadReplies[0];
  if (reply) {
    return {
      headline: `Reply to ${reply.company}`,
      detail: reply.subject || '(no subject)',
      action: 'Open job',
      run: () => onOpenJob(reply.jobId, 'activity'),
    };
  }
  if (data.triageWaiting > 0 && onOpenNew) {
    return {
      headline: `Review ${data.triageWaiting} new ${plural(data.triageWaiting, 'job', 'jobs')}`,
      detail: 'Save the ones worth applying to and skip the rest.',
      action: 'Review new jobs',
      run: onOpenNew,
    };
  }
  const apply = data.toApply[0];
  if (apply) {
    return {
      headline: `Apply to ${apply.company}`,
      detail: apply.role,
      action: 'Open documents',
      run: () => onOpenJob(apply.jobId, 'documents'),
    };
  }
  return null;
}

function UpNext({ step }: { step: NextStep | null }) {
  return (
    <PaperSheet className="flex flex-wrap items-center gap-4 p-5" data-testid="today-up-next">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs text-muted">Up next</p>
        <p className="break-words text-base font-medium text-primary">
          {step ? step.headline : 'You’re all caught up'}
        </p>
        <p className="break-words text-sm text-secondary">
          {step ? step.detail : 'Nothing is waiting on you. New jobs arrive after the next scan.'}
        </p>
      </div>
      {step ? (
        <Button variant="primary" onClick={step.run}>
          {step.action}
        </Button>
      ) : null}
    </PaperSheet>
  );
}

function Board({
  data,
  onOpenJob,
  onOpenTriage,
  sideExtra,
}: {
  data: TodayBoard;
  onOpenJob: OpenJob;
  onOpenTriage?: () => void;
  /** Goal and progress, which sit in the side column. */
  sideExtra: ReactNode;
}) {
  const email = useGoogleAccountEmail();
  const upcoming = data.followUpsUpcoming.length + data.agenda.length;
  const stream = (
    <>
      <Section id="today-followups" title="Follow-ups due" icon={AlarmClock}>
        {data.followUpsDue.length === 0 ? (
          <Quiet>Nothing due today.</Quiet>
        ) : (
          <Rows>
            {data.followUpsDue.map((item) => (
              <FollowUpRow
                key={`${item.jobId}-${item.dueAt}`}
                item={item}
                email={email}
                onOpen={() => onOpenJob(item.jobId, 'activity')}
              />
            ))}
          </Rows>
        )}
      </Section>

      <Section id="today-replies" title="Needs a reply" icon={Inbox}>
        {data.unreadReplies.length === 0 ? (
          <Quiet>No emails waiting on you, as of the last Google sync.</Quiet>
        ) : (
          <Rows>
            {data.unreadReplies.map((reply) => {
              const href = gmailLink(reply.gmailThreadId, email);
              const subject = reply.subject || '(no subject)';
              return (
                <li key={reply.threadId} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <RowTitle
                    company={reply.company}
                    role={reply.role}
                    onOpen={() => onOpenJob(reply.jobId, 'activity')}
                  />
                  <p className="break-words text-sm text-primary">{subject}</p>
                  <p className="truncate text-xs text-muted">
                    {reply.sender} · {formatWhen(reply.receivedAt)}
                  </p>
                  {reply.snippet ? (
                    <p className="line-clamp-2 break-words text-xs text-secondary">
                      {decodeEntities(reply.snippet)}
                    </p>
                  ) : null}
                  {href ? (
                    <OutsideLink href={href} label={`Open in Gmail: ${subject}`}>
                      Open in Gmail
                    </OutsideLink>
                  ) : null}
                </li>
              );
            })}
          </Rows>
        )}
      </Section>

      <Section id="today-apply" title="Ready to apply" icon={Send}>
        {data.toApply.length === 0 ? (
          <Quiet>No saved jobs are waiting on an application.</Quiet>
        ) : (
          <>
            <Rows>
              {data.toApply.map((job) => (
                <li key={job.jobId} className="py-2">
                  <RowTitle
                    company={job.company}
                    role={job.role}
                    onOpen={() => onOpenJob(job.jobId, 'documents')}
                  >
                    <ScoreRing score={job.score} size={36} />
                  </RowTitle>
                </li>
              ))}
            </Rows>
            {data.toApplyTotal > data.toApply.length ? (
              <Quiet>
                Showing the {data.toApply.length} best of {data.toApplyTotal}.
              </Quiet>
            ) : null}
          </>
        )}
      </Section>

      <Section id="today-triage" title="Waiting in New" icon={Layers}>
        {data.triageWaiting === 0 ? (
          <Quiet>Nothing new to review.</Quiet>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-primary">
                {data.triageWaiting} {data.triageWaiting === 1 ? 'job' : 'jobs'} to decide on
              </p>
              {onOpenTriage ? (
                <Button onClick={onOpenTriage}>Open New</Button>
              ) : null}
            </div>
            {data.topMatches.length > 0 ? (
              <>
                <h4 className="text-xs font-medium text-secondary">Best scored</h4>
                <Rows>
                  {data.topMatches.slice(0, 3).map((job) => (
                    <li key={job.id} className="py-2">
                      <RowTitle
                        company={job.company}
                        role={job.title}
                        onOpen={() => onOpenJob(job.id)}
                      >
                        <ScoreRing score={job.matchScore} size={36} />
                      </RowTitle>
                    </li>
                  ))}
                </Rows>
              </>
            ) : null}
          </>
        )}
      </Section>

      {data.recentMoves.length > 0 ? (
        <Section
          id="today-moves"
          title="Recently moved"
          icon={ArrowRightCircle}
        >
          <Rows>
            {data.recentMoves.map((move) => (
              <li key={move.jobId} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <RowTitle
                  company={move.company}
                  role={move.role}
                  onOpen={() => onOpenJob(move.jobId, 'activity')}
                />
                <div className="flex flex-wrap items-center gap-2 pl-13 text-xs text-muted">
                  {move.fromStage ? (
                    <span>{stageStyle(stageFromApi(move.fromStage)).label} to</span>
                  ) : null}
                  <StageBadge stage={stageFromApi(move.toStage)} />
                  <span>{formatWhen(move.movedAt)}</span>
                </div>
              </li>
            ))}
          </Rows>
        </Section>
      ) : null}

    </>
  );
  const side = (
    <>
      {upcoming > 0 ? (
        <Section id="today-upcoming" title="Coming up" icon={CalendarDays}>
          <Rows>
            {data.followUpsUpcoming.map((item) => (
              <li key={`fu-${item.jobId}`} className="space-y-1 py-3 first:pt-0 last:pb-0">
                <RowTitle
                  company={item.company}
                  role={item.role}
                  onOpen={() => onOpenJob(item.jobId, 'activity')}
                />
                <p className="pl-13 text-xs text-muted">
                  Follow-up {formatWhen(item.dueAt)}
                </p>
              </li>
            ))}
            {data.agenda.map((item) => {
              const href = calendarLink(item.htmlLink, email);
              const jobId = item.jobId;
              return (
                <li key={item.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <p className="break-words text-sm font-medium text-primary">
                    {item.title}
                  </p>
                  <p className="text-xs text-muted">{agendaTime(item)}</p>
                  <div className="flex flex-wrap gap-2">
                    {jobId ? (
                      <Button
                        size="sm"
                        aria-label={`Open job for ${item.title}`}
                        onClick={() => onOpenJob(jobId, 'activity')}
                      >
                        Open job
                      </Button>
                    ) : null}
                    {href ? (
                      <OutsideLink href={href} label={`Open in Calendar: ${item.title}`}>
                        Open in Calendar
                      </OutsideLink>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </Rows>
        </Section>
      ) : null}
      {sideExtra}
    </>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] lg:items-start">
      <div className="min-w-0 space-y-4">{stream}</div>
      <div className="min-w-0 space-y-4">{side}</div>
    </div>
  );
}

export function TodayView({
  onSelectRole,
  onOpenTriage,
}: {
  onSelectRole: OpenJob;
  onOpenTriage?: () => void;
}) {
  const query = useTodayBoardQuery();
  const data = query.data;
  const now = new Date();
  const dateLabel = now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const momentum = (
    <>
      <GoalBlock />
      <ProgressBlock onOpenJob={onSelectRole} />
    </>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4" data-testid="today-view">
      <PageHeader
        title={greeting(now)}
        subtitle={query.isError ? 'Today did not load.' : dateLabel}
      />
      {data ? <StatusStrip data={data} onOpenNew={onOpenTriage} /> : null}
      {data ? <UpNext step={pickNextStep(data, now, onSelectRole, onOpenTriage)} /> : null}
      {query.isError ? (
        <LoadFailure what="Today" error={query.error} retry={() => void query.refetch()} />
      ) : null}
      {data ? (
        <Board data={data} onOpenJob={onSelectRole} onOpenTriage={onOpenTriage} sideExtra={momentum} />
      ) : query.isError ? (
        momentum
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      )}
    </div>
  );
}
