import type { ReactNode } from 'react';

const TONES = {
  success: 'bg-good-soft text-good',
  warning: 'bg-warn-soft text-warn',
  danger: 'bg-bad-soft text-bad',
} as const;

export function Notice({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`rounded-md px-3 py-2 text-xs ${TONES[tone]}`}
    >
      {children}
    </div>
  );
}
