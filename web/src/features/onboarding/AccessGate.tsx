/**
 * JOB-15: decides what this login sees. Unknown or disabled logins get the
 * not-set-up page, invited users get onboarding, everyone else the app.
 */
import type { ReactNode } from 'react';
import { Button, Notice, Skeleton } from '@/components/ui';
import { isLockedOut, useMeQuery } from './api';
import { OnboardingWizard } from './OnboardingWizard';

export function AccessGate({ children }: { children: ReactNode }) {
  const me = useMeQuery();

  if (me.isPending) {
    return (
      <div className="mx-auto max-w-[680px] space-y-3 px-4 py-10" aria-busy="true">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (me.isError) {
    if (isLockedOut(me.error)) return <NotSetUp code={me.error.code} />;
    // A demo build has no API; show the app with its demo data.
    if (import.meta.env.VITE_DEMO_MODE === 'true') return <>{children}</>;
    return (
      <div className="mx-auto max-w-[520px] space-y-3 px-4 py-10" data-testid="access-error">
        <Notice tone="danger">{me.error.message}</Notice>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    );
  }
  if (me.data.status === 'invited') return <OnboardingWizard />;
  return <>{children}</>;
}

function NotSetUp({ code }: { code: string | null }) {
  const disabled = code === 'USER_DISABLED';
  return (
    <div className="min-h-dvh bg-[var(--wp-paper)] px-4 py-10" data-testid="not-set-up">
      <div className="mx-auto max-w-[520px] space-y-3">
        <h1 className="font-serif-title text-3xl text-[var(--wp-ink)]">
          {disabled ? 'Your access is turned off' : "You're not set up yet"}
        </h1>
        <p className="text-sm text-[var(--wp-secondary)]">
          {disabled
            ? 'The admin turned off your Career OS account. Ask them if you need it back.'
            : "Career OS knows who you are from your Tailscale login, but that login isn't in this household yet. Ask the admin to add you, then reload this page."}
        </p>
      </div>
    </div>
  );
}
