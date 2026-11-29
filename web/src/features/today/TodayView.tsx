import {
  AlarmClock,
  ArrowRightCircle,
  CalendarDays,
  Inbox,
  Layers,
  Plus,
  Send,
} from 'lucide-react';
import { stageFromApi } from '@/api/jobs';
import { useAppActions } from '@/components/AppShell';
import { Button, PageHeader, ScoreRing, Skeleton, StageBadge, StatTile } from '@/components/ui';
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

function summary(data: TodayBoard): string {
  const parts: string[] = [];
  const due = data.followUpsDue.length;
  const replies = data.unreadReplies.length;
  if (due > 0) {
    parts.push(`${capped(due, FOLLOW_UP_LIMIT)} follow-up${due === 1 ? '' : 's'} due`);
  }
  if (replies > 0) {
    parts.push(`${capped(replies, REPLY_LIMIT)} ${replies === 1 ? 'email' : 'emails'} to answer`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'No follow-ups due and no emails waiting.';
}

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView?.({ block: 'start' });
}

/** The counts, first on the screen. Each one jumps to its list. */
function Counts({ data }: { data: TodayBoard }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <StatTile
        label="Follow-ups due"
        value={capped(data.followUpsDue.length, FOLLOW_UP_LIMIT)}
        color="var(--hue-1)"
        onClick={() => scrollTo('today-followups')}
      />
      <StatTile
        label="Emails to answer"
        value={capped(data.unreadReplies.length, REPLY_LIMIT)}
        color="var(--hue-5)"
        onClick={() => scrollTo('today-replies')}
      />
      <StatTile
        label="In triage"
        value={data.triageWaiting}
        color="var(--stage-new)"
        onClick={() => scrollTo('today-triage')}
      />
      <StatTile
        label="Saved, not applied"
        value={data.toApplyTotal}
        color="var(--stage-saved)"
        onClick={() => scrollTo('today-apply')}
      />
    </div>
  );
}

function Board({
  data,
  onOpenJob,
  onOpenTriage,
}: {
  data: TodayBoard;
  onOpenJob: OpenJob;
  onOpenTriage?: () => void;
}) {
  const email = useGoogleAccountEmail();
  const upcoming = data.followUpsUpcoming.length + data.agenda.length;
  return (
    <>
      <Section id="today-followups" title="Follow-ups due" icon={AlarmClock} color="var(--hue-1)">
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

      <Section id="today-replies" title="Needs a reply" icon={Inbox} color="var(--hue-5)">
        {data.unreadReplies.length === 0 ? (
          <Quiet>No emails waiting on you, as of the last Google sync.</Quiet>
        ) : (
          <Rows>
            {data.unreadReplies.map((reply) => {
              const href = gmailLink(reply.gmailThreadId, email);
              const subject = reply.subject || '(no subject)';
              return (
                <li key={reply.threadId} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                  <RowTitle
                    company={reply.company}
                    role={reply.role}
                    onOpen={() => onOpenJob(reply.jobId, 'activity')}
                  />
                  <p className="break-words text-sm text-[var(--wp-ink)]">{subject}</p>
                  <p className="truncate text-xs text-[var(--wp-muted)]">
                    {reply.sender} · {formatWhen(reply.receivedAt)}
                  </p>
                  {reply.snippet ? (
                    <p className="line-clamp-2 break-words text-xs text-[var(--wp-secondary)]">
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

      <Section id="today-apply" title="Ready to apply" icon={Send} color="var(--stage-saved)">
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

      <Section id="today-triage" title="Waiting in triage" icon={Layers} color="var(--stage-new)">
        {data.triageWaiting === 0 ? (
          <Quiet>The triage queue is clear.</Quiet>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-[var(--wp-ink)]">
                {data.triageWaiting} {data.triageWaiting === 1 ? 'job' : 'jobs'} to decide on
              </p>
              {onOpenTriage ? (
                <Button variant="primary" className="min-h-11" onClick={onOpenTriage}>
                  Open triage
                </Button>
              ) : null}
            </div>
            {data.topMatches.length > 0 ? (
              <>
                <h4 className="text-xs font-semibold text-[var(--wp-secondary)]">Best scored</h4>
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
          color="var(--stage-screen)"
        >
          <Rows>
            {data.recentMoves.map((move) => (
              <li key={move.jobId} className="space-y-1 py-2.5 first:pt-0 last:pb-0">
                <RowTitle
                  company={move.company}
                  role={move.role}
                  onOpen={() => onOpenJob(move.jobId, 'activity')}
                />
                <div className="flex flex-wrap items-center gap-1.5 pl-[52px] text-xs text-[var(--wp-muted)]">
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

      {upcoming > 0 ? (
        <Section id="today-upcoming" title="Coming up" icon={CalendarDays} color="var(--hue-6)">
          <Rows>
            {data.followUpsUpcoming.map((item) => (
              <li key={`fu-${item.jobId}`} className="space-y-1 py-2.5 first:pt-0 last:pb-0">
                <RowTitle
                  company={item.company}
                  role={item.role}
                  onOpen={() => onOpenJob(item.jobId, 'activity')}
                />
                <p className="pl-[52px] text-xs text-[var(--wp-muted)]">
                  Follow-up {formatWhen(item.dueAt)}
                </p>
              </li>
            ))}
            {data.agenda.map((item) => {
              const href = calendarLink(item.htmlLink, email);
              const jobId = item.jobId;
              return (
                <li key={item.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                  <p className="break-words text-sm font-medium text-[var(--wp-ink)]">
                    {item.title}
                  </p>
                  <p className="text-xs text-[var(--wp-muted)]">{agendaTime(item)}</p>
                  <div className="flex flex-wrap gap-2">
                    {jobId ? (
                      <Button
                        size="sm"
                        className="min-h-10"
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
    </>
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
  const { openQuickAdd } = useAppActions();
  const data = query.data;
  const dateLabel = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div className="mx-auto max-w-[640px] space-y-4" data-testid="today-view">
      <PageHeader
        title={dateLabel}
        subtitle={data ? summary(data) : query.isError ? 'Today did not load.' : 'Loading…'}
        actions={
          <Button className="min-h-11" aria-label="Add job posting" onClick={openQuickAdd}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            <span>Add job</span>
          </Button>
        }
      />
      {data ? <Counts data={data} /> : null}
      <GoalBlock />
      {query.isError ? (
        <LoadFailure what="Today" error={query.error} retry={() => void query.refetch()} />
      ) : null}
      {data ? (
        <Board data={data} onOpenJob={onSelectRole} onOpenTriage={onOpenTriage} />
      ) : query.isError ? null : (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      )}
      <ProgressBlock onOpenJob={onSelectRole} />
    </div>
  );
}
