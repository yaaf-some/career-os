import type { PipelineStage } from '@/api/types';
import { cn } from '@/lib/cn';
import { stageStyle } from '@/lib/stages';

export function StageBadge({ stage, className }: { stage: PipelineStage; className?: string }) {
  const { label, color } = stageStyle(stage);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 rounded-full bg-raised px-3 py-1 text-xs font-medium text-primary',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: color }}
      />
      {label}
    </span>
  );
}
