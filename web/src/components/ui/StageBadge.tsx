import type { PipelineStage } from '@/api/types';
import { cn } from '@/lib/cn';
import { stageStyle, tint } from '@/lib/stages';

export function StageBadge({ stage, className }: { stage: PipelineStage; className?: string }) {
  const { label, color } = stageStyle(stage);
  return (
    <span
      className={cn('inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium', className)}
      style={{ color, backgroundColor: tint(color) }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}
