import { AlertCircle, KeyRound, RefreshCw } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import type { AiStatusResponse, GoogleAuthStatusResponse } from '@/api/types';
import { Button } from '@/components/ui';
import { aiState } from '@/lib/ai';

export function AlertBanner({
  googleStatus,
  aiStatus,
  isReconnecting = false,
  onReconnect,
}: {
  googleStatus?: GoogleAuthStatusResponse;
  aiStatus?: AiStatusResponse;
  isReconnecting?: boolean;
  onReconnect?: () => void;
}) {
  const googleMissingScopes = Boolean(
    googleStatus?.connected && googleStatus.missingScopes.length > 0,
  );
  const googleNeedsAttention = Boolean(
    googleStatus && (!googleStatus.connected || googleStatus.needsReconnect || googleMissingScopes),
  );
  const state = aiStatus ? aiState(aiStatus) : null;
  const aiProblem =
    state === 'offline'
      ? 'The local model is offline. Start Ollama on the host; scoring waits until it is back.'
      : state === 'missing'
        ? `The model ${aiStatus?.model} is not installed. Run “ollama pull ${aiStatus?.model}” on the host.`
        : null;

  if (!googleNeedsAttention && !aiProblem) {
    return null;
  }

  return (
    <div
      className="border-b border-hairline bg-warn-soft px-4 py-3 text-xs text-primary"
      role="status"
      data-testid="action-alert-banner"
    >
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          {googleNeedsAttention && googleStatus ? (
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 shrink-0 text-warn" />
              <span>
                {!googleStatus.connected
                  ? 'Google Workspace is disconnected — sign in for Gmail drafts & Calendar.'
                  : googleMissingScopes
                    ? 'Google permissions changed — reconnect to refresh Gmail & Calendar access.'
                    : `Google Testing session expires soon (${Math.max(1, Math.round(googleStatus.hoursRemaining ?? 0))}h left).`}
              </span>
            </div>
          ) : null}

          {aiProblem ? (
            <div className="flex items-center gap-2" data-testid="alert-ai-offline">
              <AlertCircle className="h-4 w-4 shrink-0 text-bad" />
              <span>{aiProblem}</span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {googleNeedsAttention && onReconnect ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={isReconnecting}
              onClick={onReconnect}
            >
              <RefreshCw className={isReconnecting ? 'h-4 w-4 motion-safe:animate-spin' : 'h-4 w-4'} />
              <span>{isReconnecting ? 'Opening…' : googleStatus?.connected ? 'Reconnect' : 'Sign in'}</span>
            </Button>
          ) : null}
          {aiProblem ? (
            <Link
              to="/ai"
              className="text-xs font-medium text-accent-strong hover:underline"
            >
              AI
            </Link>
          ) : null}
          {googleNeedsAttention ? (
            <Link
              to="/settings"
              className="text-xs font-medium text-accent-strong hover:underline"
            >
              Settings
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
