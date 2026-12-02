import { Inbox, Link2 } from 'lucide-react';
import { useState } from 'react';
import type { MailThreadSummary, JobDetail } from '@/api/types';
import { Badge, Button, Input, Notice, useToast } from '@/components/ui';
import {
  errorText,
  useJobActivityQuery,
  useLinkThreadMutation,
  useUnlinkedThreadsQuery,
} from './api';
import { decodeEntities, formatWhen } from './format';
import { LoadFailure, SaveJobPrompt, Section } from './parts';
import { useDebounced } from './useDebounced';

// Subjects, senders and snippets come from other people: plain text only.

function LinkedThread({ thread }: { thread: MailThreadSummary }) {
  const link = useLinkThreadMutation();
  const { showToast } = useToast();
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-medium text-primary">{thread.subject}</p>
        {thread.needsReply ? (
          <Badge variant="warning" className="shrink-0 whitespace-nowrap">
            Needs reply
          </Badge>
        ) : null}
      </div>
      <div className="truncate text-xs text-muted">
        {thread.from}
        {thread.lastMessageAt ? ` · ${formatWhen(thread.lastMessageAt)}` : ''}
      </div>
      {thread.snippet ? (
        <p className="line-clamp-2 break-words text-xs text-secondary">
          {decodeEntities(thread.snippet)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Unlink ${thread.subject}`}
          disabled={link.isPending}
          onClick={() =>
            link.mutate(
              { threadRowId: thread.id, applicationId: null },
              { onSuccess: () => showToast({ message: 'Thread unlinked. It stays unlinked.' }) },
            )
          }
        >
          Unlink
        </Button>
      </div>
      {link.isError ? <Notice tone="danger">{errorText(link.error)}</Notice> : null}
    </li>
  );
}

function ThreadPicker({ applicationId, onClose }: { applicationId: string; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const query = useUnlinkedThreadsQuery(useDebounced(search.trim()));
  const link = useLinkThreadMutation();
  const { showToast } = useToast();
  const threads = query.data?.threads ?? [];
  const total = query.data?.total ?? 0;

  return (
    <div className="space-y-2 rounded-lg border border-hairline bg-canvas p-3">
      <Input
        aria-label="Search unlinked threads"
        placeholder="Search subject, sender or text"
        maxLength={200}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {query.isError ? (
        <LoadFailure what="threads" error={query.error} retry={() => void query.refetch()} />
      ) : null}
      {query.data && threads.length === 0 ? (
        <p className="text-xs text-muted">
          {search.trim() ? 'No unlinked thread matches.' : 'No unlinked threads.'} Only mail that
          Career OS has synced can be linked.
        </p>
      ) : null}
      <ul aria-label="Unlinked threads" className="max-h-96 space-y-2 overflow-y-auto">
        {threads.map((thread) => {
          const subject = thread.subject ?? '(no subject)';
          return (
            <li key={thread.id} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-primary">{subject}</p>
                <p className="truncate text-xs text-muted">
                  {[
                    thread.from_email,
                    thread.last_message_at ? formatWhen(thread.last_message_at) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {thread.snippet ? (
                  <p className="truncate text-xs text-secondary">
                    {decodeEntities(thread.snippet)}
                  </p>
                ) : null}
              </div>
              <Button
                size="sm"
                className="shrink-0"
                aria-label={`Link ${subject}`}
                disabled={link.isPending}
                onClick={() =>
                  link.mutate(
                    { threadRowId: thread.id, applicationId },
                    {
                      onSuccess: () =>
                        showToast({ tone: 'success', message: 'Thread linked to this job' }),
                    },
                  )
                }
              >
                Link
              </Button>
            </li>
          );
        })}
      </ul>
      {total > threads.length ? (
        <p className="text-xs text-muted">
          Showing {threads.length} of {total}. Search to narrow it down.
        </p>
      ) : null}
      {link.isError ? <Notice tone="danger">{errorText(link.error)}</Notice> : null}
      <Button variant="ghost" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}

export function ThreadsCard({ job }: { job: JobDetail }) {
  const activity = useJobActivityQuery(job.id);
  const [picking, setPicking] = useState(false);
  const applicationId = activity.data?.applicationId ?? null;

  return (
    <Section id="activity-email" title="Linked mail threads" icon={Inbox}>
      {job.mailThreads.length === 0 ? (
        <p className="text-xs text-muted">
          No mail threads linked yet. Apple Mail syncs on a schedule, or sync now in Settings.
        </p>
      ) : (
        <ul className="divide-y divide-hairline">
          {job.mailThreads.map((thread) => (
            <LinkedThread key={thread.id} thread={thread} />
          ))}
        </ul>
      )}
      {!job.inPipeline ? (
        <SaveJobPrompt
          job={job}
          reason="Threads link to your pipeline entry, and this job isn’t in your pipeline yet. Save it to link email."
        />
      ) : picking && applicationId ? (
        <ThreadPicker applicationId={applicationId} onClose={() => setPicking(false)} />
      ) : (
        <Button disabled={!applicationId} onClick={() => setPicking(true)}>
          <Link2 className="h-4 w-4" />
          <span>Link a thread</span>
        </Button>
      )}
    </Section>
  );
}
