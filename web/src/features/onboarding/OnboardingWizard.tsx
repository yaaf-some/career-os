/**
 * JOB-15: first-run setup for an invited household user. Each step saves as it
 * goes, so the user can leave and come back. Only "Connect Google" is needed
 * to finish; every other step can be skipped and changed later in Settings.
 */
import { Check, ChevronLeft, ChevronRight, ExternalLink, FolderPlus } from 'lucide-react';
import { useState } from 'react';
import { useGoogleAuthMutation } from '@/api/queries';
import { Button, Notice, PaperSheet, Skeleton } from '@/components/ui';
import { ConfirmDialog } from '@/features/jobs/ConfirmDialog';
import { errorText } from '@/features/job/activity/api';
import { GoogleCallbackNotice } from '@/features/settings/connections/ConnectionsSection';
import { DriveFoldersCard } from '@/features/settings/connections/DriveFoldersCard';
import { goToGoogleSignIn } from '@/features/settings/connections/google';
import { folderUrl } from '@/features/settings/connections/outsideWrites';
import { RulesSection } from '@/features/settings/rules/RulesSection';
import { SourcesView } from '@/features/sources/SourcesView';
import { cn } from '@/lib/cn';
import {
  useCreateFolderMutation,
  useCreateProfileDocsMutation,
  useFinishMutation,
  useOnboardingQuery,
  useProfileTemplatesMutation,
  type OnboardingStatus,
  type ProfileTemplates,
} from './api';

const STEPS = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'google', label: 'Google' },
  { id: 'folders', label: 'Drive folders' },
  { id: 'rules', label: 'Targeting' },
  { id: 'docs', label: 'Profile Docs' },
  { id: 'sources', label: 'Job boards' },
] as const;

type StepId = (typeof STEPS)[number]['id'];

/** Coming back from Google sign-in lands on the next step that needs doing. */
function firstStep(status: OnboardingStatus): StepId {
  if (!status.google_connected) return 'welcome';
  if (!status.output_folder_id) return 'folders';
  if (status.rules_saved.length === 0) return 'rules';
  if (status.profile_docs === 0) return 'docs';
  return 'sources';
}

export function OnboardingWizard() {
  const query = useOnboardingQuery();
  return (
    <div className="min-h-dvh bg-[var(--wp-paper)] px-4 py-6" data-testid="onboarding">
      <div className="mx-auto max-w-[760px] space-y-5">
        <GoogleCallbackNotice />
        {query.isError ? (
          <Notice tone="danger">Setup could not be loaded: {errorText(query.error)}</Notice>
        ) : query.data ? (
          <Wizard status={query.data} />
        ) : (
          <Skeleton className="h-64 w-full" />
        )}
      </div>
    </div>
  );
}

function Wizard({ status }: { status: OnboardingStatus }) {
  const [step, setStep] = useState<StepId>(() => firstStep(status));
  const index = STEPS.findIndex((s) => s.id === step);
  const last = index === STEPS.length - 1;
  const go = (delta: number) => setStep(STEPS[index + delta].id);

  return (
    <>
      <header className="space-y-1">
        <p className="text-xs font-medium text-[var(--wp-accent)]">
          Step {index + 1} of {STEPS.length}
        </p>
        <h1 className="font-serif-title text-3xl text-[var(--wp-ink)]">Set up Career OS</h1>
      </header>
      <ol className="flex flex-wrap gap-1.5" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => setStep(s.id)}
              aria-current={s.id === step ? 'step' : undefined}
              className={cn(
                'tap-control rounded-full px-3 py-1.5 text-xs font-medium',
                s.id === step
                  ? 'bg-[var(--wp-accent)] text-white'
                  : i < index
                    ? 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent)]'
                    : 'bg-[var(--wp-raised)] text-[var(--wp-muted)]',
              )}
            >
              {s.label}
            </button>
          </li>
        ))}
      </ol>

      {step === 'welcome' ? <WelcomeStep name={status.display_name} /> : null}
      {step === 'google' ? <GoogleStep connected={status.google_connected} /> : null}
      {step === 'folders' ? <FoldersStep status={status} /> : null}
      {step === 'rules' ? <RulesSection compact /> : null}
      {step === 'docs' ? <DocsStep status={status} /> : null}
      {step === 'sources' ? <SourcesView /> : null}

      <nav className="flex items-center justify-between gap-2 border-t border-[var(--wp-hairline)] pt-4">
        <Button variant="ghost" disabled={index === 0} onClick={() => go(-1)}>
          <ChevronLeft className="h-4 w-4" />
          <span>Back</span>
        </Button>
        {last ? (
          <FinishButton status={status} />
        ) : (
          <Button variant="primary" onClick={() => go(1)}>
            <span>{step === 'welcome' ? 'Start' : 'Next'}</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        )}
      </nav>
    </>
  );
}

function WelcomeStep({ name }: { name: string }) {
  return (
    <PaperSheet>
      <div className="space-y-3 px-4 py-4 text-sm text-[var(--wp-secondary)]">
        <p className="text-base text-[var(--wp-ink)]">Hi {name}, welcome to Career OS.</p>
        <p>
          Career OS finds jobs that fit you, keeps track of where you applied, and helps write
          resumes and cover letters from what you tell it. Your data is your own: other people in
          the household can't see it.
        </p>
        <p className="font-medium text-[var(--wp-ink)]">What it does with your Google account:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Creates Google Docs only in the folder you pick, and never edits other files.</li>
          <li>Writes Gmail drafts for you to review. It never sends email.</li>
          <li>Adds Calendar reminders only when you ask, after a confirm.</li>
        </ul>
        <p>Each step saves as you go. Everything except Google can be skipped.</p>
      </div>
    </PaperSheet>
  );
}

function GoogleStep({ connected }: { connected: boolean }) {
  const connect = useGoogleAuthMutation();
  return (
    <PaperSheet>
      <div className="space-y-3 px-4 py-4" data-testid="onboarding-google">
        {connected ? (
          <Notice tone="success">Google is connected.</Notice>
        ) : (
          <>
            <p className="text-sm text-[var(--wp-secondary)]">
              Sign in with the Google account you gave the admin. Google may warn that the app isn't
              verified: it's a private household app, so that's expected.
            </p>
            <Button
              variant="primary"
              disabled={connect.isPending}
              onClick={() =>
                connect.mutate(undefined, {
                  onSuccess: (r) => goToGoogleSignIn(r.authUrl),
                })
              }
            >
              {connect.isPending ? 'Opening Google…' : 'Connect Google'}
            </Button>
            {connect.isError ? <Notice tone="danger">{errorText(connect.error)}</Notice> : null}
          </>
        )}
      </div>
    </PaperSheet>
  );
}

function FoldersStep({ status }: { status: OnboardingStatus }) {
  const create = useCreateFolderMutation();
  const link = folderUrl(status.output_folder_id);
  return (
    <div className="space-y-4">
      <PaperSheet>
        <div className="space-y-3 px-4 py-4" data-testid="onboarding-folder">
          <p className="text-sm text-[var(--wp-secondary)]">
            New Docs (resumes, cover letters, your profile) go in one folder. Career OS can make a
            "Career OS" folder in your Drive, or you can paste a folder link below.
          </p>
          {link ? (
            <Notice tone="success">
              Your output folder is set.{' '}
              <a
                className="font-medium underline"
                href={link}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open it in Drive
              </a>
            </Notice>
          ) : (
            <Button
              variant="primary"
              disabled={!status.google_connected || create.isPending}
              onClick={() => create.mutate()}
            >
              <FolderPlus className="h-4 w-4" />
              <span>{create.isPending ? 'Creating…' : 'Create a "Career OS" folder'}</span>
            </Button>
          )}
          {!status.google_connected ? (
            <p className="text-xs text-[var(--wp-muted)]">Connect Google first.</p>
          ) : null}
          {create.isError ? <Notice tone="danger">{errorText(create.error)}</Notice> : null}
        </div>
      </PaperSheet>
      <DriveFoldersCard />
    </div>
  );
}

function DocsStep({ status }: { status: OnboardingStatus }) {
  const templates = useProfileTemplatesMutation();
  const createDocs = useCreateProfileDocsMutation();
  const [pending, setPending] = useState<ProfileTemplates | null>(null);
  const results = createDocs.data?.results ?? [];
  const created = results.filter((r) => r.outcome === 'created');
  const failed = results.filter(
    (r) => r.outcome === 'failed' || r.outcome === 'created_not_linked',
  );
  // JOB-16: Docs always go into the output folder, never the top of My Drive.
  const where = status.output_folder_id
    ? 'your output folder'
    : 'your output folder (choose one in the folder step first)';

  const prepare = () =>
    templates.mutate(undefined, {
      onSuccess: (found) => (found.keys.length > 0 ? setPending(found) : setPending(null)),
    });

  return (
    <PaperSheet>
      <div className="space-y-3 px-4 py-4" data-testid="onboarding-docs">
        <p className="text-sm text-[var(--wp-secondary)]">
          Your profile is three Google Docs with headings only: Identity, Experience, and Voice and
          vibe (never used in resumes). You fill them in, in your own words. Career OS only uses
          what you write.
        </p>
        {status.profile_docs > 0 ? (
          <Notice tone="success">
            {status.profile_docs} profile {status.profile_docs === 1 ? 'Doc is' : 'Docs are'}{' '}
            linked. Open them from Files once setup is done.
          </Notice>
        ) : (
          <Button
            variant="primary"
            disabled={
              !status.google_connected ||
              !status.output_folder_id ||
              templates.isPending ||
              createDocs.isPending
            }
            onClick={prepare}
          >
            {createDocs.isPending ? 'Creating Docs…' : 'Create my profile Docs'}
          </Button>
        )}
        {!status.google_connected ? (
          <p className="text-xs text-[var(--wp-muted)]">Connect Google first.</p>
        ) : null}
        {templates.isSuccess && templates.data.keys.length === 0 && status.profile_docs === 0 ? (
          <Notice tone="warning">There are no profile Docs left to create.</Notice>
        ) : null}
        {created.length > 0 ? (
          <ul className="space-y-1 text-sm">
            {created.map((r) => (
              <li key={r.key} className="flex items-center gap-2">
                <Check className="h-4 w-4 text-[var(--wp-good)]" />
                {r.driveUrl ? (
                  <a
                    className="underline"
                    href={r.driveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {r.key} <ExternalLink className="inline h-3 w-3" />
                  </a>
                ) : (
                  r.key
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {failed.map((r) => (
          <Notice key={r.key} tone="danger">
            {r.key}: {r.message ?? 'Could not create the Doc.'}
          </Notice>
        ))}
        {templates.isError ? <Notice tone="danger">{errorText(templates.error)}</Notice> : null}
        {createDocs.isError ? <Notice tone="danger">{errorText(createDocs.error)}</Notice> : null}
        <p className="text-xs text-[var(--wp-muted)]">
          You can create {status.docs_left_today} more Google{' '}
          {status.docs_left_today === 1 ? 'Doc' : 'Docs'} today.
        </p>
      </div>
      <ConfirmDialog
        open={pending !== null}
        title={`Create ${pending?.keys.length ?? 0} new Google Docs?`}
        description={`They go in ${where}: ${pending?.titles.join(', ') ?? ''}.`}
        confirmLabel="Create Docs"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) createDocs.mutate(pending.keys);
          setPending(null);
        }}
      />
    </PaperSheet>
  );
}

function FinishButton({ status }: { status: OnboardingStatus }) {
  const finish = useFinishMutation();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="primary"
        disabled={!status.can_finish || finish.isPending}
        onClick={() => finish.mutate()}
      >
        <Check className="h-4 w-4" />
        <span>{finish.isPending ? 'Finishing…' : 'Finish setup'}</span>
      </Button>
      {!status.can_finish ? (
        <span className="text-xs text-[var(--wp-muted)]">Connect Google to finish.</span>
      ) : null}
      {finish.isError ? <Notice tone="danger">{errorText(finish.error)}</Notice> : null}
    </div>
  );
}
