import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { describeGoogleError } from '@/api/client';
import { ApiError, request } from '@/api/core';
import { queryKeys } from '@/api/queries';

export const ACTIVITY_KINDS = ['note', 'call', 'email', 'interview', 'other'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const REMINDER_KINDS = ['followup', 'prep', 'interview'] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export interface TimelineItem {
  id: string;
  source: 'activity' | 'event' | 'calendar' | 'mail';
  kind: string;
  title: string;
  detail: string | null;
  occurredAt: string;
  url: string | null;
  fromValue: string | null;
  toValue: string | null;
  threadId: string | null;
  sender: string | null;
  needsReply: boolean;
}

export interface JobActivity {
  applicationId: string | null;
  nextFollowUpAt: string | null;
  notes: string;
  timeline: TimelineItem[];
}

export interface ActivityInput {
  kind: ActivityKind;
  title: string;
  body: string;
  occurredAt?: string;
}

export interface ContactInput {
  name: string;
  role: string;
  company: string;
  email: string;
  phone: string;
  profileUrl: string;
  notes: string;
}

export interface Contact {
  id: string;
  name: string;
  role: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  profileUrl: string | null;
  notes: string | null;
  jobs: { id: string; company: string; title: string }[];
}

export interface UnlinkedThread {
  id: string;
  thread_id: string;
  subject: string | null;
  from_email: string | null;
  snippet: string | null;
  needs_reply: boolean;
  last_message_at: string | null;
}

export interface ReminderInput {
  kind: ReminderKind;
  title: string;
  startsAt: string;
  notes: string;
  location?: string | null;
}

/** Only the fields that are sent change; `null` clears the follow-up date. */
export interface NextStepPatch {
  nextFollowUpAt?: string | null;
  notes?: string;
}

const jobPath = (id: string) => `/api/jobs/${encodeURIComponent(id)}`;
const send = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

/** The API prefixes its messages with the error kind; people don't need it. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError && err.code === 'MAIL_NOT_CONFIGURED') {
    return 'Apple Mail is not set up, so nothing was added to Drafts. Connect it in Settings.';
  }
  if (err instanceof ApiError && err.code?.startsWith('GOOGLE_')) return describeGoogleError(err);
  const message = err instanceof Error ? err.message : '';
  return message.replace(/^(bad request|conflict|not found): /, '') || 'Something went wrong';
}

/** Under the job's detail key, so anything that refreshes the job reaches it. */
const activityKey = (jobId: string) => [...queryKeys.jobDetail(jobId), 'activity'] as const;
const contactsKey = (jobId: string) => [...queryKeys.jobDetail(jobId), 'contacts'] as const;
const CONTACT_SEARCH = 'contact-search';
const UNLINKED = 'unlinked-threads';

export function useJobActivityQuery(jobId: string) {
  return useQuery({
    queryKey: activityKey(jobId),
    queryFn: () => request<JobActivity>(`${jobPath(jobId)}/activity`),
  });
}

export type ActivityChange =
  | { type: 'add'; input: ActivityInput }
  | { type: 'edit'; id: string; input: ActivityInput }
  | { type: 'delete'; id: string };

export function activityRequest(jobId: string, change: ActivityChange): [string, RequestInit] {
  const base = `${jobPath(jobId)}/activities`;
  switch (change.type) {
    case 'add':
      return [base, send('POST', change.input)];
    case 'edit':
      return [`${base}/${encodeURIComponent(change.id)}`, send('PUT', change.input)];
    case 'delete':
      return [`${base}/${encodeURIComponent(change.id)}`, send('DELETE')];
  }
}

/** Every entry change answers with the whole activity payload. */
export function useActivityMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: ActivityChange) =>
      request<JobActivity>(...activityRequest(jobId, change)),
    onSuccess: (data) => qc.setQueryData(activityKey(jobId), data),
  });
}

export function useJobContactsQuery(jobId: string) {
  return useQuery({
    queryKey: contactsKey(jobId),
    queryFn: async () =>
      (await request<{ contacts: Contact[] }>(`${jobPath(jobId)}/contacts`)).contacts,
  });
}

export function useContactSearchQuery(jobId: string, search: string) {
  return useQuery({
    queryKey: [CONTACT_SEARCH, jobId, search],
    queryFn: async () => {
      const params = new URLSearchParams({ exclude_job: jobId });
      if (search) params.set('q', search);
      return (await request<{ contacts: Contact[] }>(`/api/contacts?${params}`)).contacts;
    },
  });
}

export type ContactChange =
  | { type: 'create'; input: ContactInput }
  | { type: 'edit'; id: string; input: ContactInput }
  | { type: 'attach'; id: string }
  | { type: 'detach'; id: string }
  | { type: 'delete'; id: string };

export function contactRequest(jobId: string, change: ContactChange): [string, RequestInit] {
  const onJob = `${jobPath(jobId)}/contacts`;
  switch (change.type) {
    case 'create':
      return [onJob, send('POST', change.input)];
    case 'edit':
      return [`/api/contacts/${encodeURIComponent(change.id)}`, send('PUT', change.input)];
    case 'attach':
      return [`${onJob}/${encodeURIComponent(change.id)}`, send('PUT')];
    case 'detach':
      return [`${onJob}/${encodeURIComponent(change.id)}`, send('DELETE')];
    case 'delete':
      return [`/api/contacts/${encodeURIComponent(change.id)}`, send('DELETE')];
  }
}

export function useContactMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: ContactChange) => request<unknown>(...contactRequest(jobId, change)),
    // A contact can be on several jobs, so every job's list may be stale.
    // Returned, so callers close their form once the new list is in.
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({
          predicate: (query) =>
            query.queryKey[0] === queryKeys.jobs[0] && query.queryKey[2] === 'contacts',
        }),
        qc.invalidateQueries({ queryKey: [CONTACT_SEARCH] }),
      ]),
  });
}

export function useUnlinkedThreadsQuery(search: string) {
  return useQuery({
    queryKey: [UNLINKED, search],
    queryFn: () => {
      const params = new URLSearchParams({ limit: '20' });
      if (search) params.set('q', search);
      return request<{ threads: UnlinkedThread[]; total: number }>(
        `/api/mail-threads/unlinked?${params}`,
      );
    },
  });
}

/** Links a thread to an application, or unlinks it with `null`. Kept across syncs. */
export function useLinkThreadMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ threadRowId, applicationId }: { threadRowId: string; applicationId: string | null }) =>
      request<unknown>(
        `/api/mail-threads/${encodeURIComponent(threadRowId)}/application`,
        send('PUT', { applicationId }),
      ),
    onSuccess: () =>
      Promise.all([
        // `jobs` covers every job detail and its activity.
        qc.invalidateQueries({ queryKey: queryKeys.jobs }),
        qc.invalidateQueries({ queryKey: queryKeys.today }),
        qc.invalidateQueries({ queryKey: queryKeys.tracker }),
        qc.invalidateQueries({ queryKey: [UNLINKED] }),
      ]),
  });
}

export function useNextStepMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: NextStepPatch) =>
      request<unknown>('/api/tracker', send('PATCH', { jobId, ...patch })),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.jobs }),
        qc.invalidateQueries({ queryKey: queryKeys.today }),
        qc.invalidateQueries({ queryKey: queryKeys.tracker }),
      ]),
  });
}

export function useReminderMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ReminderInput) =>
      request<unknown>(`${jobPath(jobId)}/calendar-reminder`, send('POST', input)),
    onSuccess: () =>
      Promise.all([
        // A reminder can add the job to the pipeline, move the follow-up date, or queue CalDAV push.
        qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId) }),
        qc.invalidateQueries({ queryKey: queryKeys.jobs }),
        qc.invalidateQueries({ queryKey: queryKeys.today }),
        qc.invalidateQueries({ queryKey: queryKeys.tracker }),
        qc.invalidateQueries({ queryKey: queryKeys.caldavStatus }),
      ]),
  });
}

export function useDeleteCalendarReminderMutation(jobId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (eventId: string) =>
      request<{ deleted: string }>(`/api/calendar-events/${encodeURIComponent(eventId)}`, send('DELETE')),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.jobDetail(jobId) }),
        qc.invalidateQueries({ queryKey: queryKeys.today }),
        qc.invalidateQueries({ queryKey: queryKeys.caldavStatus }),
      ]),
  });
}
