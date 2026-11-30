import { KeyRound, RefreshCw } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import type { GoogleAuthStatusResponse } from '@/api/types';
import { cn } from '@/lib/cn';

function formatCountdown(hoursRemaining: number | null): string {
  if (hoursRemaining === null || hoursRemaining <= 0) return 'Expired';
  if (hoursRemaining >= 48) {
    return `${Math.floor(hoursRemaining / 24)}d left`;
  }
  return `${Math.max(1, Math.round(hoursRemaining))}h left`;
}

export function GoogleAuthPill({
  status,
  isLoading,
  onReconnect,
  isReconnecting = false,
}: {
  status?: GoogleAuthStatusResponse;
  isLoading?: boolean;
  onReconnect?: () => void;
  isReconnecting?: boolean;
}) {
  if (isLoading || !status) {
    return (
      <div
        className="flex items-center gap-2 rounded-md border border-hairline bg-surface px-3 py-2 text-xs text-muted"
        data-testid="google-auth-pill-loading"
      >
        <KeyRound className="h-4 w-4" />
        <span>Google OAuth…</span>
      </div>
    );
  }

  const testingLabel = status.authMode === 'testing' ? '7d test' : status.authMode;
  const countdown = formatCountdown(status.hoursRemaining);

  const tone = !status.connected
    ? 'border-transparent bg-bad-soft text-bad'
    : status.needsReconnect
      ? 'border-transparent bg-warn-soft text-warn'
      : 'border-transparent bg-good-soft text-good';

  const statusText = !status.connected
    ? 'Sign in'
    : status.needsReconnect
      ? `Reconnect (${countdown})`
      : countdown;

  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium',
        tone,
      )}
      data-testid="google-auth-pill"
      title={
        status.connected
          ? `Google OAuth (${testingLabel})${status.accountEmail ? ` · ${status.accountEmail}` : ''}`
          : 'Google OAuth disconnected — weekly Testing-mode sign-in required'
      }
    >
      <Link to="/settings" className="flex items-center gap-2 hover:underline">
        <KeyRound className="h-4 w-4 shrink-0" />
        <span>Google · {statusText}</span>
      </Link>
      {(status.needsReconnect || !status.connected) && onReconnect ? (
        <button
          type="button"
          onClick={onReconnect}
          disabled={isReconnecting}
          className="inline-flex items-center gap-1 rounded-md bg-surface px-2 py-1 text-xs font-medium text-primary hover:opacity-90 disabled:opacity-50"
          data-testid="google-auth-reconnect-btn"
        >
          <RefreshCw className={cn('h-4 w-4', isReconnecting && 'motion-safe:animate-spin')} />
          <span>{isReconnecting ? 'Opening…' : 'Sign in'}</span>
        </button>
      ) : null}
    </div>
  );
}
