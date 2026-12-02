import { ApiError } from '@/api/core';

/** Actionable one-line error text for CalDAV status/sync failures. */
export function describeCaldavError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'CALDAV_NOT_CONFIGURED':
        return 'CalDAV is not configured. Set RADICALE_URL, RADICALE_USERNAME, and RADICALE_PASSWORD in .env.';
      case 'SYNC_IN_PROGRESS':
        return 'A CalDAV sync is already running.';
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : 'CalDAV sync failed';
}

export function formatCaldavCounts(run: {
  eventsPulled: number;
  eventsPushed: number;
  eventsPruned: number;
  todosPulled: number;
  todosPushed: number;
  todosCompleted: number;
}): string {
  return [
    `Events: ${run.eventsPulled} pulled, ${run.eventsPushed} pushed, ${run.eventsPruned} pruned`,
    `Reminders: ${run.todosPulled} pulled, ${run.todosPushed} pushed, ${run.todosCompleted} done`,
  ].join(' · ');
}
