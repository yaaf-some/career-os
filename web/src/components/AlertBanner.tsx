import { AlertCircle } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import type { AiStatusResponse } from '@/api/types';
import { aiState } from '@/lib/ai';

export function AlertBanner({
  aiStatus,
}: {
  aiStatus?: AiStatusResponse;
}) {
  const state = aiStatus ? aiState(aiStatus) : null;
  const aiProblem =
    state === 'offline'
      ? 'The local model is offline. Start Ollama on the host; scoring waits until it is back.'
      : state === 'missing'
        ? `The model ${aiStatus?.model} is not installed. Run “ollama pull ${aiStatus?.model}” on the host.`
        : null;

  if (!aiProblem) {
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
          <div className="flex items-center gap-2" data-testid="alert-ai-offline">
            <AlertCircle className="h-4 w-4 shrink-0 text-bad" />
            <span>{aiProblem}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/ai"
            className="text-xs font-medium text-accent-strong hover:underline"
          >
            AI
          </Link>
        </div>
      </div>
    </div>
  );
}
