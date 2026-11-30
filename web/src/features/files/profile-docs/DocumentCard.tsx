import {
  BriefcaseBusiness,
  ChevronDown,
  ExternalLink,
  FileUp,
  Hammer,
  Heart,
  RefreshCw,
  Unlink,
  UserRound,
} from 'lucide-react';
import { useState } from 'react';
import { describeGoogleError } from '@/api/client';
import { Badge, Button, Notice, PaperSheet, Select, useToast, type BadgeVariant } from '@/components/ui';
import { cn } from '@/lib/cn';
import { tint } from '@/lib/stages';
import {
  useDocStatusMutation,
  useSyncDocsMutation,
  type EditableStatus,
  type ProfileDocItem,
} from './api';
import { UntrustedMarkdown } from '@/lib/untrusted/UntrustedMarkdown';
import { describeSync, formatWhen } from './format';

const LOOKS = {
  identity: { icon: UserRound, color: 'var(--hue-1)' },
  experience: { icon: BriefcaseBusiness, color: 'var(--hue-3)' },
  'psych-and-vibe': { icon: Heart, color: 'var(--hue-6)' },
  project: { icon: Hammer, color: 'var(--hue-5)' },
} as const;

export function docLabel(doc: Pick<ProfileDocItem, 'key' | 'name'>): string {
  switch (doc.key) {
    case 'identity':
      return 'Identity';
    case 'experience':
      return 'Experience';
    case 'psych-and-vibe':
      return 'Voice and vibe';
    default:
      return doc.name.replace(/\.md$/, '');
  }
}

export function statusLabel(status: string): string {
  if (status === 'tbd') return 'TBD';
  if (status === 'unspecified') return 'No status';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function statusVariant(status: string): BadgeVariant {
  if (status === 'verified') return 'success';
  if (status === 'draft') return 'warning';
  if (status === 'tbd') return 'danger';
  return 'neutral';
}

const STATUS_OPTIONS: { value: EditableStatus | 'unspecified'; label: string }[] = [
  { value: 'verified', label: 'Verified' },
  { value: 'draft', label: 'Draft' },
  { value: 'tbd', label: 'TBD (leave out)' },
];

const LINK_BUTTON =
  'tap-control inline-flex h-8 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--wp-btn-bg)] px-3 text-xs font-medium text-[var(--wp-btn-ink)] hover:opacity-92';

export function DocumentCard({
  doc,
  googleConnected,
  onMove,
  onUnlink,
}: {
  doc: ProfileDocItem;
  googleConnected: boolean;
  onMove: () => void;
  onUnlink: () => void;
}) {
  const [open, setOpen] = useState(false);
  const sync = useSyncDocsMutation();
  const setStatus = useDocStatusMutation();
  const { showToast } = useToast();
  const look = LOOKS[doc.key as keyof typeof LOOKS] ?? LOOKS.project;
  const Icon = look.icon;
  const label = docLabel(doc);
  const linked = doc.source === 'google_doc';
  const excluded = doc.status === 'tbd';
  const error = sync.error ?? setStatus.error;

  const runSync = (acceptNewVersion: boolean) =>
    sync.mutate(
      { key: doc.key, acceptNewVersion },
      {
        onSuccess: (res) =>
          showToast({
            tone: res.failed ? 'danger' : 'success',
            message: `${label}: ${describeSync(res)}`,
          }),
      },
    );

  return (
    <PaperSheet className="overflow-hidden">
      <article className="space-y-3 px-4 py-4" data-testid={`profile-doc-${doc.key}`}>
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]"
            style={{ color: look.color, backgroundColor: tint(look.color, 17) }}
          >
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-serif-title text-xl leading-tight break-words">{label}</h3>
            <p className="font-mono-meta mt-0.5 text-xs break-all text-[var(--wp-muted)]">
              {doc.path}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Badge variant={linked ? 'brand' : 'neutral'}>
            {linked ? 'Google Doc' : 'File on your Mac'}
          </Badge>
          <Badge variant={statusVariant(doc.status)}>{statusLabel(doc.status)}</Badge>
          {doc.neverInResumes ? <Badge>Never in resumes</Badge> : null}
        </div>

        {linked && doc.syncedAt ? (
          <p className="text-xs text-[var(--wp-muted)]">Last synced {formatWhen(doc.syncedAt)}</p>
        ) : null}

        {doc.lastError ? (
          <Notice tone="danger">
            <p className="break-words">{doc.lastError}</p>
            <p className="mt-1 font-medium">Career OS is still using the last good copy.</p>
            {doc.canAcceptNewVersion ? (
              <Button
                size="sm"
                variant="secondary"
                className="mt-2"
                disabled={!googleConnected || sync.isPending}
                onClick={() => runSync(true)}
              >
                Use the new version
              </Button>
            ) : null}
          </Notice>
        ) : null}
        {error ? <Notice tone="danger">{describeGoogleError(error)}</Notice> : null}

        <div className="flex flex-wrap items-center gap-2">
          {linked && doc.driveUrl ? (
            <a href={doc.driveUrl} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON}>
              <ExternalLink className="h-3.5 w-3.5" />
              Open in Google Docs
            </a>
          ) : null}
          {linked ? (
            <>
              <Button
                size="sm"
                disabled={!googleConnected || sync.isPending}
                onClick={() => runSync(false)}
                aria-label={`Sync ${label}`}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', sync.isPending && 'animate-spin')} />
                Sync
              </Button>
              <Select
                ariaLabel={`Status of ${label}`}
                value={doc.status as EditableStatus | 'unspecified'}
                options={
                  doc.status === 'unspecified'
                    ? [{ value: 'unspecified', label: 'No status' }, ...STATUS_OPTIONS]
                    : STATUS_OPTIONS
                }
                disabled={setStatus.isPending}
                onValueChange={(status) => {
                  if (status !== 'unspecified') setStatus.mutate({ key: doc.key, status });
                }}
                className="h-8"
              />
              <Button size="sm" variant="ghost" onClick={onUnlink} aria-label={`Unlink ${label}`}>
                <Unlink className="h-3.5 w-3.5" />
                Unlink
              </Button>
            </>
          ) : doc.moveTitle ? (
            <Button
              size="sm"
              disabled={!googleConnected}
              onClick={onMove}
              aria-label={`Move ${label} to Google Docs`}
            >
              <FileUp className="h-3.5 w-3.5" />
              Move to Google Docs
            </Button>
          ) : (
            <p className="text-xs text-[var(--wp-muted)]">This file is empty.</p>
          )}
        </div>
      </article>

      <div className="border-t border-[var(--wp-hairline)]">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} text in use for ${label}`}
          onClick={() => setOpen((v) => !v)}
          className="tap-control flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-[var(--wp-secondary)] hover:bg-[var(--wp-raised)]"
        >
          <span>{open ? 'Hide' : 'Show'} text in use</span>
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
        </button>
        {open ? (
          <div className="space-y-3 border-t border-[var(--wp-hairline)] px-4 py-3">
            {excluded ? (
              <p className="text-sm text-[var(--wp-secondary)]">
                Marked TBD, so Career OS leaves this whole document out.
              </p>
            ) : (
              <>
                {doc.neverInResumes ? (
                  <p className="text-xs text-[var(--wp-muted)]">
                    Used for scoring and evaluation tone only. Never in resumes or cover letters.
                  </p>
                ) : null}
                {doc.heldBackLines > 0 ? (
                  <Notice tone="warning">
                    {doc.heldBackLines} TBD {doc.heldBackLines === 1 ? 'line is' : 'lines are'} hidden
                    here because the app does not use {doc.heldBackLines === 1 ? 'it' : 'them'}.
                  </Notice>
                ) : null}
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={`Text in use for ${label}`}
                  className="max-h-96 overflow-y-auto"
                >
                  {doc.content ? (
                    <UntrustedMarkdown source={doc.content} variant="document" />
                  ) : (
                    <p className="text-sm text-[var(--wp-secondary)]">Nothing is in use.</p>
                  )}
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
    </PaperSheet>
  );
}
