import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, request } from '@/api/core';
import { alertsKeys } from '@/features/settings/connections/alerts';
import { mailKeys } from '@/features/settings/connections/mail';
import { setupKeys } from './api';

export type GroupName = 'mail' | 'smtp' | 'caldav' | 'push';

export interface SettingView {
  key: string;
  secret: boolean;
  value: string | null;
  set: boolean;
  source: 'app' | 'env' | 'unset';
}

export interface GroupView {
  name: GroupName;
  configured: boolean;
  savedInApp: boolean;
  secretsLocked: boolean;
  problems: string[];
  settings: SettingView[];
}

export interface DetectedMail {
  source: 'builtin' | 'autoconfig';
  provider: string | null;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: 'starttls' | 'smtps';
  login: 'address' | 'local-part';
  appPassword: { steps: string; url: string } | null;
  note: string | null;
}

export interface ProbeReport {
  ok: boolean;
  failure: string | null;
  reason: string | null;
  draftsFolder: string | null;
  sentFolder: string | null;
}

export interface SettingsBody {
  settings: Record<string, string>;
  secrets: Record<string, string>;
}

export function useIntegrationsQuery() {
  return useQuery({
    queryKey: setupKeys.integrations,
    queryFn: () =>
      request<{ groups: GroupView[] }>('/api/integrations').then((r) => r.groups),
    staleTime: 10_000,
  });
}

/** What is saved or set in `.env` for one setting, or null. Secrets never have a value. */
export function settingOf(groups: GroupView[] | undefined, group: GroupName, key: string) {
  return groups?.find((g) => g.name === group)?.settings.find((s) => s.key === key) ?? null;
}

const send = <T>(method: string, path: string, body?: unknown) =>
  request<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

export function useDetectMailMutation() {
  return useMutation({
    mutationFn: (email: string) =>
      send<{ settings: DetectedMail | null }>('POST', '/api/setup/detect/mail', { email }).then(
        (r) => r.settings,
      ),
  });
}

export function useSaveIntegrationMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ group, body }: { group: GroupName; body: SettingsBody }) =>
      send<{ groups: GroupView[] }>('PUT', `/api/integrations/${group}`, body).then(
        (r) => r.groups,
      ),
    onSuccess: (groups) => {
      qc.setQueryData(setupKeys.integrations, groups);
      void qc.invalidateQueries({ queryKey: mailKeys.status });
      void qc.invalidateQueries({ queryKey: alertsKeys.status });
    },
  });
}

export function useTestMailMutation() {
  return useMutation({
    mutationFn: (body: SettingsBody) =>
      send<ProbeReport>('POST', '/api/integrations/mail/test', body),
  });
}

export function useTestSmtpMutation() {
  return useMutation({
    mutationFn: (body: SettingsBody) =>
      send<ProbeReport>('POST', '/api/integrations/smtp/test', body),
  });
}

export function useGeneratePushMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: { subject?: string; rotate?: boolean }) =>
      send<{ groups: GroupView[] }>('POST', '/api/integrations/push/generate', req).then(
        (r) => r.groups,
      ),
    onSuccess: (groups) => {
      qc.setQueryData(setupKeys.integrations, groups);
      void qc.invalidateQueries({ queryKey: alertsKeys.status });
    },
  });
}

export interface CaldavProvisioned {
  groups: GroupView[];
  publicUrl: string;
  tailscaleCommand: string;
}

/** Makes the calendar login, saves it and checks it. A new one replaces the old password. */
export function useProvisionCaldavMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => send<CaldavProvisioned>('POST', '/api/integrations/caldav/provision', {}),
    onSuccess: (res) => {
      qc.setQueryData(setupKeys.integrations, res.groups);
    },
  });
}

/** A failed check (the server answered, but the connection did not work). */
export class CheckFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckFailed';
  }
}

/** One plain sentence for a failure while saving or testing a connection. */
export function describeIntegrationError(err: unknown): string {
  if (err instanceof CheckFailed) return err.message;
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'PUSH_ALREADY_SET':
        return 'Alert keys already exist.';
      case 'CALDAV_LOGIN_UNCONFIRMED':
        return 'The calendar login was made, but the calendar server did not accept it yet. Try again in a moment.';
      case 'PUSH_SUBJECT_NEEDED':
        return 'Enter an email address that push services can reach you at.';
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : 'Something went wrong. Try again.';
}
