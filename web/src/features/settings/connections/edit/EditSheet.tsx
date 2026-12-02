import type { FormEvent, ReactNode } from 'react';
import { Button, Notice, Sheet, SheetDescription, SheetTitle, Skeleton } from '@/components/ui';
import { AppPasswordField } from '@/features/setup/fields';
import {
  describeIntegrationError,
  useIntegrationsQuery,
  type GroupName,
  type GroupView,
  type SettingView,
} from '@/features/setup/integrations';
import { groupOf, secretHint } from './helpers';

/**
 * One edit sheet: a title, then the form for one connection once its saved
 * values have loaded (always with a way out), with the actions in a bar at the bottom.
 */
export function IntegrationSheet({
  open,
  onClose,
  title,
  description,
  group,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  group: GroupName;
  children: (group: GroupView | undefined) => ReactNode;
}) {
  const integrations = useIntegrationsQuery();
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      ariaLabel={title}
      maxWidthClass="md:max-w-md"
    >
      <div className="space-y-1 px-4 pb-2 pt-2">
        <SheetTitle className="text-base font-semibold text-primary">{title}</SheetTitle>
        <SheetDescription className="text-xs text-muted">{description}</SheetDescription>
      </div>
      {integrations.data ? (
        children(groupOf(integrations.data, group))
      ) : (
        <div className="space-y-3 px-4 pb-4 pt-2">
          {integrations.error ? (
            <Notice tone="danger">{describeIntegrationError(integrations.error)}</Notice>
          ) : (
            <>
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      )}
    </Sheet>
  );
}

/** The password field of an edit sheet: never filled in, empty means "keep what is saved". */
export function SavedPasswordField({
  setting,
  value,
  onChange,
}: {
  setting: SettingView | null;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <AppPasswordField
      value={value}
      onChange={onChange}
      placeholder={setting?.set ? 'Saved' : undefined}
      hint={secretHint(setting)}
    />
  );
}

export interface EditAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

/** The fields and the bar. Enter in a field does what the primary button does. */
export function EditForm({
  primary,
  test,
  onCancel,
  cancelLabel = 'Cancel',
  busy,
  children,
}: {
  /** The one main action (Save; for alerts, the next step). Left out when there is none. */
  primary: EditAction | null;
  /** Left out where there is nothing to test. */
  test?: EditAction;
  onCancel: () => void;
  cancelLabel?: string;
  busy: boolean;
  children: ReactNode;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (primary && !primary.disabled && !busy) primary.onClick();
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4 pt-2">{children}</div>
      <div className="flex items-center gap-2 border-t border-hairline p-4">
        <Button variant="ghost" onClick={onCancel}>
          {cancelLabel}
        </Button>
        {test ? (
          <Button variant="secondary" disabled={busy || test.disabled} onClick={test.onClick}>
            {test.label}
          </Button>
        ) : null}
        {primary ? (
          <Button
            type="submit"
            variant="primary"
            className="ml-auto"
            disabled={busy || primary.disabled}
          >
            {primary.label}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
