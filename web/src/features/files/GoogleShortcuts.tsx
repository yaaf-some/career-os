import { CalendarDays, ExternalLink, FolderOpen, FolderOutput, HardDrive, Mail } from 'lucide-react';
import type { ComponentType } from 'react';
import { useGoogleAccountEmail } from '@/features/settings/connections/api';
import { withGoogleAccount } from '@/features/settings/connections/google';
import { tint } from '@/lib/stages';
import { useFilesIndexQuery } from './api';

interface Shortcut {
  label: string;
  hint: string;
  url: string | null;
  icon: ComponentType<{ className?: string }>;
  color: string;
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
      color: 'var(--hue-1)',
    },
    {
      label: 'Project Reports',
      hint: 'Reports the app reads',
      url: folders?.projects_folder_url ?? null,
      icon: FolderOpen,
      color: 'var(--hue-3)',
    },
    {
      label: 'Recent in Drive',
      hint: 'Everything you edited lately',
      url: 'https://drive.google.com/drive/recent',
      icon: HardDrive,
      color: 'var(--hue-5)',
    },
    {
      label: 'Gmail drafts',
      hint: 'Drafts wait here for you to send',
      url: 'https://mail.google.com/mail/#drafts',
      icon: Mail,
      color: 'var(--hue-8)',
    },
    {
      label: 'Calendar',
      hint: 'Follow-ups and interviews',
      url: 'https://calendar.google.com/calendar/r',
      icon: CalendarDays,
      color: 'var(--hue-6)',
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
      <h2 className="px-1 text-xs font-medium text-[var(--wp-muted)]">Open in Google</h2>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {shortcuts.map(({ label, hint, url, icon: Icon, color }) =>
          url ? (
            <li key={label} className="min-w-0">
              <a
                href={withGoogleAccount(url, email)}
                target="_blank"
                rel="noopener noreferrer"
                className="paper-sheet tap-control flex h-full flex-col gap-2 rounded-[14px] p-3 hover:bg-[var(--wp-raised)]/45"
              >
                <span className="flex items-center justify-between">
                  <span
                    className="flex h-9 w-9 items-center justify-center rounded-[11px]"
                    style={{ color, backgroundColor: tint(color, 17) }}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 text-[var(--wp-muted)]" />
                </span>
                <span className="text-sm font-medium text-[var(--wp-ink)]">{label}</span>
                <span className="text-[11px] leading-snug text-[var(--wp-muted)]">{hint}</span>
              </a>
            </li>
          ) : null,
        )}
      </ul>
      {unset.length > 0 ? (
        <p className="break-words px-1 text-[11px] text-[var(--wp-muted)]">
          To link more folders here, set {unset.join(' and ')} in .env.
        </p>
      ) : null}
    </section>
  );
}
