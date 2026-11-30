import { Input as BaseInput } from '@base-ui/react/input';
import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

// Inputs use --border-control (3:1 against the page), not the faint hairline.
const FIELD_CLASS =
  'w-full rounded-md border border-control bg-canvas px-3 text-sm text-primary placeholder:text-muted outline-none transition-colors focus:border-accent focus-visible:ring-2 focus-visible:ring-accent-soft disabled:opacity-50';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <BaseInput className={cn(FIELD_CLASS, 'min-h-control py-2', className)} {...props} />;
}

/** Base UI 1.9 has no textarea part, so this stays a native element. */
export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(FIELD_CLASS, 'py-3 leading-relaxed', className)} {...props} />;
}
