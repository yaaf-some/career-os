import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { PopoverContent, PopoverRoot, PopoverTrigger, Separator } from '@/components/ui';
import { cn } from '@/lib/cn';

/** One line of system status: Live, or Demo Mode when the build uses demo data. */
export function StatusFooter({ demoActive }: { demoActive: boolean }) {
  const chip = demoActive ? 'Demo Mode' : 'Live';

  return (
    <PopoverRoot>
      <PopoverTrigger
        type="button"
        data-testid="status-footer-trigger"
        className="tap-control flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs text-muted hover:bg-surface hover:text-primary focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="flex items-center gap-2">
          <span
            className={cn('h-2 w-2 rounded-full', demoActive ? 'bg-warn' : 'bg-good')}
            aria-hidden="true"
          />
          <span data-testid="status-footer-chip">{chip}</span>
        </span>
        <ChevronRight className="h-4 w-4 opacity-60" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="font-medium text-primary">System status</span>
          <span className="font-mono-meta text-xs text-muted">{demoActive ? 'Demo' : 'Live'}</span>
        </div>

        <Separator />

        <div className="flex items-center justify-end">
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
