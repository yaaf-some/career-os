import { useState } from 'react';
import { describeAiError } from '@/api/client';
import { useGoogleAuthMutation, useGoogleAuthStatusQuery } from '@/api/queries';
import { GoogleSyncPanel } from '@/components/GoogleSyncPanel';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  InsetGroup,
  Notice,
  useToast,
} from '@/components/ui';
import { useGoogleAccountEmail, useGoogleDisconnectMutation } from './api';
import { goToGoogleSignIn, testingWindowLabel } from './google';

const PERMISSIONS_URL = 'https://myaccount.google.com/permissions';

function DisconnectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const disconnect = useGoogleDisconnectMutation();
  const { showToast } = useToast();
  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] space-y-3 overflow-y-auto">
        <DialogTitle className="font-serif-title text-xl">Disconnect Google?</DialogTitle>
        <DialogDescription className="text-sm text-[var(--wp-secondary)]">
          Career OS deletes its saved Google sign-in. Gmail and Calendar sync, drafts, reminders and
          Google Docs stop until you connect again. Nothing in your Google account is deleted.
        </DialogDescription>
        <p className="text-xs text-[var(--wp-muted)]">
          To also withdraw the permission, remove the app under{' '}
          <a
            href={PERMISSIONS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--wp-accent)] underline"
          >
            your Google Account permissions
          </a>
          .
        </p>
        {disconnect.isError ? (
          <Notice tone="danger">Could not disconnect: {describeAiError(disconnect.error)}</Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            Keep connected
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={disconnect.isPending}
            onClick={() =>
              disconnect.mutate(undefined, {
                onSuccess: () => {
                  onOpenChange(false);
                  showToast({ message: 'Google disconnected' });
                },
              })
            }
          >
            {disconnect.isPending ? 'Disconnecting…' : 'Yes, disconnect'}
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

export function GoogleCard() {
  const status = useGoogleAuthStatusQuery().data;
  const signIn = useGoogleAuthMutation();
  const email = useGoogleAccountEmail();
  const [confirming, setConfirming] = useState(false);
  const connected = Boolean(status?.connected);
  const setupMissing = status
    ? !status.oauthConfigured || !status.encryptionConfigured
    : false;

  return (
    <div data-testid="google-card">
      <InsetGroup
        label="Google"
        trailing={
          !status
            ? undefined
            : connected
              ? status.needsReconnect
                ? 'Reconnect soon'
                : 'Connected'
              : 'Not connected'
        }
      >
        <div className="space-y-3 px-4 py-4">
          <p className="text-xs text-[var(--wp-muted)]">
            Powers Gmail drafts, Calendar reminders and Google Docs. The app stays in Google&apos;s
            Testing mode for privacy, so you sign in again every 7 days.
          </p>

          {connected && status ? (
            <dl className="space-y-1.5 rounded-[10px] bg-[var(--wp-raised)]/60 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <dt className="text-[var(--wp-secondary)]">Account</dt>
                <dd className="min-w-0 break-all font-medium">{email ?? 'Address not available'}</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <dt className="text-[var(--wp-secondary)]">Sign-in window</dt>
                <dd
                  className={
                    status.needsReconnect ? 'font-medium text-[var(--wp-warn)]' : 'font-medium'
                  }
                >
                  {testingWindowLabel(status.hoursRemaining)}
                </dd>
              </div>
            </dl>
          ) : null}

          {connected && status && status.missingScopes.length > 0 ? (
            <Notice tone="warning">
              Reconnect Google to grant new access:{' '}
              {status.missingScopes.map((s) => s.split('/').pop()).join(', ')}.
            </Notice>
          ) : null}

          {setupMissing ? (
            <Notice tone="warning">
              Google sign-in is not set up on the server yet. Add the Google OAuth client and token
              key to .env.
            </Notice>
          ) : null}

          <GoogleSyncPanel connected={connected} />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={!connected || status?.needsReconnect ? 'primary' : 'secondary'}
              size="sm"
              disabled={signIn.isPending || setupMissing}
              onClick={() =>
                signIn.mutate(undefined, { onSuccess: (res) => goToGoogleSignIn(res.authUrl) })
              }
            >
              {signIn.isPending
                ? 'Opening Google…'
                : connected
                  ? 'Reconnect Google'
                  : 'Connect Google'}
            </Button>
            {connected ? (
              <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
                Disconnect
              </Button>
            ) : null}
            {signIn.data?.authUrl ? (
              <a href={signIn.data.authUrl} className="text-xs font-medium text-[var(--wp-accent)] underline">
                Continue to Google
              </a>
            ) : null}
          </div>
          {signIn.isError ? (
            <Notice tone="danger">
              Google sign-in could not start: {describeAiError(signIn.error)}
            </Notice>
          ) : null}
        </div>
      </InsetGroup>
      <DisconnectDialog open={confirming} onOpenChange={setConfirming} />
    </div>
  );
}
