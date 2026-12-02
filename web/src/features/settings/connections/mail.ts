import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, request } from '@/api/core';
import { queryKeys } from '@/api/queries';

export interface MailSyncRun {
  id: string;
  status: string;
  items_fetched: number;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface MailStatus {
  configured: boolean;
  host: string | null;
  inboxMailbox: string;
  draftsMailbox: string | null;
  sentMailbox: string | null;
  syncIntervalHours: number;
  problems: string[];
  lastSync: string | null;
  lastRun: MailSyncRun | null;
}

export const mailKeys = { status: ['mail', 'status'] as const };

export function useMailStatusQuery() {
  return useQuery({
    queryKey: mailKeys.status,
    queryFn: () => request<MailStatus>('/api/mail/status'),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useSyncMailMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => request<MailSyncRun>('/api/sync/mail', { method: 'POST' }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.status });
      void qc.invalidateQueries({ queryKey: queryKeys.today });
      void qc.invalidateQueries({ queryKey: queryKeys.tracker });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

/** Actionable one-line error text for mail status and sync failures. */
export function describeMailError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'MAIL_NOT_CONFIGURED':
        return 'Apple Mail is not configured. Set IMAP_HOST, IMAP_USER and IMAP_PASSWORD in .env and restart.';
      case 'SYNC_IN_PROGRESS':
        return 'A mail sync is already running.';
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : 'Mail sync failed';
}
