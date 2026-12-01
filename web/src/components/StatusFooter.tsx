import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { AiStatusResponse, GoogleAuthStatusResponse } from '@/api/types';
import { PopoverContent, PopoverRoot, PopoverTrigger, Separator } from '@/components/ui';
import { cn } from '@/lib/cn';
import { AI_STATE_LABEL, aiState } from '@/lib/ai';

export function StatusFooter({
  demoActive,
  aiStatus,
  googleStatus,
}: {
  demoActive: boolean;
  aiStatus?: AiStatusResponse;
  googleStatus?: GoogleAuthStatusResponse;
}) {
  const state = aiStatus ? aiState(aiStatus) : null;
  // An AI that was never set up is a choice, not a fault.
  const aiHealthy = state === null || state === 'ready' || state === 'busy' || state === 'off';
  const googleHealthy = !googleStatus || (googleStatus.connected && !googleStatus.needsReconnect);
  const dotTone = !demoActive && aiHealthy && googleHealthy ? 'bg-good' : 'bg-warn';
  const chip = demoActive
    ? 'Demo Mode'
    : `Local AI: ${state === null ? 'checking…' : AI_STATE_LABEL[state]}`;

  return (
    <PopoverRoot>
      <PopoverTrigger
        type="button"
        data-testid="status-footer-trigger"
        className="tap-control flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs text-muted hover:bg-surface hover:text-primary focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="flex items-center gap-2">
          <span className={cn('h-2 w-2 rounded-full', dotTone)} aria-hidden="true" />
          <span data-testid="status-footer-chip">{chip}</span>
        </span>
        <ChevronRight className="h-4 w-4 opacity-60" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="font-medium text-primary">System status</span>
          <span className="font-mono-meta text-xs text-muted">
            {demoActive ? 'Demo' : 'Live'}
          </span>
        </div>

        <Separator />

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-secondary">Local model</span>
            <span className="font-mono-meta min-w-0 truncate text-primary">
              {aiStatus ? (aiStatus.configured ? aiStatus.model : 'Not set up') : 'Checking…'}
            </span>
          </div>
          {aiStatus && aiStatus.last24h.queued > 0 ? (
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Calls put off (24 h)</span>
              <span className="font-mono-meta">{aiStatus.last24h.queued}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between">
            <span className="text-secondary">Google Workspace</span>
            <span className="font-mono-meta text-primary">
              {googleStatus
                ? googleStatus.connected
                  ? googleStatus.needsReconnect
                    ? 'Reconnect soon'
                    : 'Connected'
                  : 'Disconnected'
                : 'Checking…'}
            </span>
          </div>
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-3">
          <Link
            to="/ai"
            className="inline-flex items-center gap-1 font-medium text-accent-strong hover:underline"
          >
            <span>Open AI</span>
            <ChevronRight className="h-4 w-4" />
          </Link>
          <Link
            to="/settings"
            className="inline-flex items-center gap-1 font-medium text-secondary hover:text-primary hover:underline"
          >
            <span>Settings</span>
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
      </PopoverContent>
    </PopoverRoot>
  );
}
