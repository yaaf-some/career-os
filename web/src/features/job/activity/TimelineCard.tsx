import { History, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { JobDetail } from '@/api/types';
import { Badge, Button, Input, Notice, Textarea } from '@/components/ui';
import { tint } from '@/lib/stages';
import {
  ACTIVITY_KINDS,
  errorText,
  useActivityMutation,
  useJobActivityQuery,
  type ActivityInput,
  type ActivityKind,
  type TimelineItem,
} from './api';
import {
  decodeEntities,
  formatWhen,
  gmailThreadUrl,
  inputToIso,
  isAfterNow,
  isoToInput,
  webUrl,
} from './format';
import { ACTIVITY_STYLES, describeItem } from './kinds';
import { KindIcon, LoadFailure, OutsideLink, Section } from './parts';

const SHOWN_AT_FIRST = 8;

function EntryForm({
  initial,
  submitLabel,
  pending,
  onSubmit,
  onCancel,
}: {
  initial?: TimelineItem;
  submitLabel: string;
  pending: boolean;
  onSubmit: (input: ActivityInput) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<ActivityKind>((initial?.kind as ActivityKind) ?? 'note');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.detail ?? '');
  // `null` means "leave the time alone": now for a new entry.
  const [when, setWhen] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || pending) return;
    const occurredAt = when === null ? null : inputToIso(when);
    onSubmit({ kind, title, body, ...(occurredAt ? { occurredAt } : {}) });
  };

  return (
    <form
      onSubmit={submit}
      aria-label={initial ? 'Edit entry' : 'New entry'}
      className="space-y-2.5 rounded-[12px] border border-[var(--wp-hairline)] bg-[var(--wp-canvas)] p-3"
    >
      <div role="radiogroup" aria-label="Kind" className="flex flex-wrap gap-1.5">
        {ACTIVITY_KINDS.map((id) => {
          const { label, color, icon: Icon } = ACTIVITY_STYLES[id];
          const selected = id === kind;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              className="tap-control inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-medium"
              style={{
                color: selected ? color : 'var(--wp-secondary)',
                backgroundColor: selected ? tint(color, 18) : 'transparent',
                borderColor: selected ? color : 'var(--wp-hairline)',
              }}
              onClick={() => setKind(id)}
            >
              <Icon aria-hidden="true" className="h-3.5 w-3.5" />
              {label}
            </button>
          );
        })}
      </div>
      <Input
        aria-label="What happened"
        className="min-h-11"
        placeholder="What happened"
        maxLength={200}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <label className="block space-y-1">
        <span className="text-xs text-[var(--wp-muted)]">
          When{!initial && when === null ? ' (now unless you change it)' : ''}
        </span>
        <Input
          type="datetime-local"
          className="block min-h-11 min-w-0 max-w-full appearance-none"
          value={when ?? isoToInput(initial?.occurredAt)}
          onChange={(e) => setWhen(e.target.value)}
        />
      </label>
      <Textarea
        aria-label="Details"
        rows={3}
        placeholder="Details (optional)"
        maxLength={10000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          className="min-h-11"
          disabled={!title.trim() || pending}
        >
          {pending ? 'Saving…' : submitLabel}
        </Button>
        <Button variant="ghost" className="min-h-11" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function TimelineRow({ jobId, item, last }: { jobId: string; item: TimelineItem; last: boolean }) {
  const mutation = useActivityMutation(jobId);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { label, color, icon, title } = describeItem(item);
  // Email text comes from other people: plain text only.
  const detail = item.source === 'gmail' ? decodeEntities(item.detail ?? '') : item.detail;
  const calendarUrl = item.source === 'calendar' ? webUrl(item.url) : null;

  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {last ? null : (
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-4 top-9 w-px bg-[var(--wp-hairline)]"
        />
      )}
      <KindIcon icon={icon} color={color} />
      <div className="min-w-0 flex-1 space-y-1">
        {editing ? (
          <EntryForm
            initial={item}
            submitLabel="Save entry"
            pending={mutation.isPending}
            onCancel={() => setEditing(false)}
            onSubmit={(input) =>
              mutation.mutate(
                { type: 'edit', id: item.id, input },
                { onSuccess: () => setEditing(false) },
              )
            }
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--wp-muted)]">
              <span className="font-medium" style={{ color }}>
                {label}
              </span>
              <span>{formatWhen(item.occurredAt)}</span>
              {isAfterNow(item.occurredAt) ? <Badge variant="brand">Upcoming</Badge> : null}
              {item.needsReply ? <Badge variant="warning">Reply waiting</Badge> : null}
            </div>
            <p className="break-words text-sm font-medium text-[var(--wp-ink)]">{title}</p>
            {item.sender ? (
              <p className="truncate text-xs text-[var(--wp-muted)]">{item.sender}</p>
            ) : null}
            {detail ? (
              <p
                className={`whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--wp-secondary)] ${item.source === 'activity' ? '' : 'line-clamp-3'}`}
              >
                {detail}
              </p>
            ) : null}
            {item.source === 'gmail' && item.threadId ? (
              <OutsideLink href={gmailThreadUrl(item.threadId)}>Open in Gmail</OutsideLink>
            ) : null}
            {calendarUrl ? (
              <OutsideLink href={calendarUrl}>Open in Calendar</OutsideLink>
            ) : null}
            {item.source === 'activity' ? (
              <div className="flex flex-wrap gap-1.5">
                {confirming ? (
                  <>
                    <Button
                      size="sm"
                      variant="danger"
                      className="min-h-10"
                      disabled={mutation.isPending}
                      onClick={() => mutation.mutate({ type: 'delete', id: item.id })}
                    >
                      Delete for good
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-10"
                      onClick={() => setConfirming(false)}
                    >
                      Keep
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-10 !px-2"
                      aria-label={`Edit entry ${title}`}
                      onClick={() => setEditing(true)}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-10 !px-2"
                      aria-label={`Delete entry ${title}`}
                      onClick={() => setConfirming(true)}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            ) : null}
          </>
        )}
        {mutation.isError ? <Notice tone="danger">{errorText(mutation.error)}</Notice> : null}
      </div>
    </li>
  );
}

/** Everything that happened (or is booked) for this job, newest first. */
export function TimelineCard({ job }: { job: JobDetail }) {
  const query = useJobActivityQuery(job.id);
  const mutation = useActivityMutation(job.id);
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const timeline = query.data?.timeline ?? [];
  const shown = showAll ? timeline : timeline.slice(0, SHOWN_AT_FIRST);

  return (
    <Section
      id="activity-timeline"
      title="Timeline"
      icon={History}
      color="var(--hue-6)"
      trailing={
        adding ? null : (
          <Button
            variant="primary"
            size="sm"
            className="min-h-10"
            onClick={() => {
              mutation.reset();
              setAdding(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Log activity</span>
          </Button>
        )
      }
    >
      {adding ? (
        <EntryForm
          submitLabel="Add to timeline"
          pending={mutation.isPending}
          onCancel={() => setAdding(false)}
          onSubmit={(input) =>
            mutation.mutate({ type: 'add', input }, { onSuccess: () => setAdding(false) })
          }
        />
      ) : null}
      {mutation.isError ? <Notice tone="danger">{errorText(mutation.error)}</Notice> : null}
      {query.isError && !query.data ? (
        <LoadFailure
          what="the timeline"
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : null}
      {query.data && timeline.length === 0 ? (
        <p className="text-xs text-[var(--wp-muted)]">
          Nothing yet. Log a call or a note; stage changes, reminders and linked email show up here
          on their own.
        </p>
      ) : null}
      {shown.length > 0 ? (
        <ol aria-label="Job timeline">
          {shown.map((item, index) => (
            <TimelineRow
              key={`${item.source}-${item.id}`}
              jobId={job.id}
              item={item}
              last={index === shown.length - 1}
            />
          ))}
        </ol>
      ) : null}
      {timeline.length > SHOWN_AT_FIRST ? (
        <Button variant="ghost" className="min-h-11 w-full" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show less' : `Show ${timeline.length - SHOWN_AT_FIRST} more`}
        </Button>
      ) : null}
    </Section>
  );
}
