import type { SyncDocsResult } from './api';

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function describeSync({ updated, unchanged, failed }: SyncDocsResult): string {
  return `${updated} updated · ${unchanged} unchanged · ${failed} failed`;
}
