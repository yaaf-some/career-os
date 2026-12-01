import { ArrowUpRight, Bookmark, ChevronLeft, ChevronRight, Undo2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { FloatingBar, Kbd } from '@/components/ui';

const arrowClass =
  'tap-control flex min-h-control min-w-control shrink-0 items-center justify-center rounded-md text-secondary hover:bg-raised disabled:opacity-30';

function Key({ children, solid = false }: { children: string; solid?: boolean }) {
  return (
    <span aria-hidden="true" className="hidden md:inline-flex">
      <Kbd className={solid ? 'border-current bg-transparent text-inherit' : undefined}>
        {children}
      </Kbd>
    </span>
  );
}

/** Every action has a button here, floating on mobile and inline on desktop. */
export function ActionDock({
  status,
  position,
  total,
  canUndo,
  floating = true,
  onPrevious,
  onNext,
  onSkip,
  onOpen,
  onSave,
  onUndo,
}: {
  /** What was decided last. */
  status: ReactNode;
  /** 1-based place of the current card in the queue. */
  position: number;
  total: number;
  canUndo: boolean;
  floating?: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onSkip: () => void;
  onOpen: () => void;
  onSave: () => void;
  onUndo: () => void;
}) {
  return (
    <FloatingBar glass={floating} className="space-y-2 p-3">
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous job"
          disabled={position <= 1}
          onClick={onPrevious}
          className={arrowClass}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-col items-center">
          {status}
          <span className="font-mono-meta text-xs text-muted">
            {position} of {total}
          </span>
        </div>
        <button
          type="button"
          aria-label="Next job"
          disabled={position >= total}
          onClick={onNext}
          className={arrowClass}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          aria-keyshortcuts="Z"
          title="Undo (Z)"
          className="tap-control flex min-h-12 min-w-12 shrink-0 items-center justify-center gap-1 rounded-full bg-raised px-3 text-sm font-medium text-secondary hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-35"
        >
          <Undo2 className="h-4 w-4" />
          <Key>Z</Key>
        </button>
        <button
          type="button"
          onClick={onSkip}
          aria-keyshortcuts="X"
          className="tap-control flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-bad-soft px-3 text-sm font-semibold text-bad focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <X className="h-4 w-4" strokeWidth={2} />
          <span>Skip</span>
          <Key>X</Key>
        </button>
        <button
          type="button"
          onClick={onOpen}
          aria-label="Open"
          aria-keyshortcuts="Enter"
          className="tap-control flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-raised px-4 text-sm font-medium text-primary hover:text-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <ArrowUpRight className="h-4 w-4" />
          <span>Open</span>
          <Key>Enter</Key>
        </button>
        <button
          type="button"
          onClick={onSave}
          aria-keyshortcuts="S"
          className="tap-control flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-good px-3 text-sm font-semibold text-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Bookmark className="h-4 w-4" strokeWidth={2} />
          <span>Save</span>
          <Key solid>S</Key>
        </button>
      </div>
    </FloatingBar>
  );
}
