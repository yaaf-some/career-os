import type { ReactNode } from 'react';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@/components/ui';

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  danger = false,
  confirmDisabled = false,
  children,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  danger?: boolean;
  confirmDisabled?: boolean;
  /** Extra fields, such as a name. */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <DialogRoot open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!confirmDisabled) onConfirm();
          }}
        >
          <div>
            <DialogTitle className="font-serif-title text-xl">{title}</DialogTitle>
            {description ? (
              <DialogDescription className="mt-1.5 text-sm text-[var(--wp-secondary)]">
                {description}
              </DialogDescription>
            ) : null}
          </div>
          {children}
          <div className="flex justify-end gap-2">
            <Button onClick={onCancel}>Cancel</Button>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={confirmDisabled}>
              {confirmLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogRoot>
  );
}
