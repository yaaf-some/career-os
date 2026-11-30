import { CalendarDays, ExternalLink, FolderOpen, FolderOutput, HardDrive, Mail } from 'lucide-react';
import type { ComponentType } from 'react';
import { PaperSheet } from '@/components/ui';
import { useGoogleAccountEmail } from '@/features/settings/connections/api';
import { withGoogleAccount } from '@/features/settings/connections/google';
import { useFilesIndexQuery } from './api';

interface Shortcut {
  label: string;
  hint: string;
  url: string | null;
  icon: ComponentType<{ className?: string }>;
}

/** Your Google folders and inboxes, opened as the connected account. */
export function GoogleShortcuts() {
  const folders = useFilesIndexQuery().data?.folders;
  const email = useGoogleAccountEmail();
  const shortcuts: Shortcut[] = [
    {
      label: 'Output folder',
      hint: 'Where tailored Docs are saved',
      url: folders?.output_folder_url ?? null,
      icon: FolderOutput,
    },
    {
      label: 'Project Reports',
      hint: 'Reports the app reads',
      url: folders?.projects_folder_url ?? null,
      icon: FolderOpen,
    },
    {
      label: 'Recent in Drive',
      hint: 'Everything you edited lately',
      url: 'https://drive.google.com/drive/recent',
      icon: HardDrive,
    },
    {
      label: 'Gmail drafts',
      hint: 'Drafts wait here for you to send',
      url: 'https://mail.google.com/mail/#drafts',
      icon: Mail,
    },
    {
      label: 'Calendar',
      hint: 'Follow-ups and interviews',
      url: 'https://calendar.google.com/calendar/r',
      icon: CalendarDays,
    },
  ];
  const unset = folders
    ? [
        folders.output_folder_url ? null : 'GOOGLE_DRIVE_OUTPUT_FOLDER_ID',
        folders.projects_folder_url ? null : 'GOOGLE_DRIVE_PROJECTS_FOLDER_ID',
      ].filter(Boolean)
    : [];

  return (
    <section className="space-y-2" aria-label="Open in Google" data-testid="google-shortcuts">
      <h2 className="px-1 text-xs font-medium text-muted">Open in Google</h2>
      <PaperSheet className="overflow-hidden">
        <ul className="divide-y divide-hairline">
          {shortcuts.map(({ label, hint, url, icon: Icon }) =>
            url ? (
              <li key={label}>
                <a
                  href={withGoogleAccount(url, email)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-control items-center gap-3 px-4 py-row hover:bg-raised"
                >
                  <Icon className="h-4 w-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-primary">{label}</span>
                    <span className="block text-xs text-muted">{hint}</span>
                  </span>
                  <ExternalLink className="h-4 w-4 shrink-0 text-muted" />
                </a>
              </li>
            ) : null,
          )}
        </ul>
      </PaperSheet>
      {unset.length > 0 ? (
        <p className="break-words px-1 text-xs text-muted">
          To link more folders here, set {unset.join(' and ')} in .env.
        </p>
      ) : null}
    </section>
  );
}
