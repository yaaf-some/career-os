/** History, "copy as YAML" and "revert to files" for one kind of rules. */
import { useMutation } from '@tanstack/react-query';
import { Copy, History, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  Button,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Notice,
  Textarea,
  useToast,
} from '@/components/ui';
import {
  rulesApi,
  useRevisionsQuery,
  useRulesMutation,
  type RuleKind,
  type RuleStatus,
} from './api';

function RulesDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] space-y-4 overflow-y-auto">
        <div className="space-y-1">
          <DialogTitle className="text-base font-medium">{title}</DialogTitle>
          <DialogDescription className="text-xs text-[var(--wp-secondary)]">
            {description}
          </DialogDescription>
        </div>
        {children}
        <div className="flex justify-end">
          <DialogClose
            render={
              <Button size="sm" variant="ghost">
                Close
              </Button>
            }
          />
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

export function RuleActions({
  kind,
  status,
  unsaved,
  onReplaced,
}: {
  kind: RuleKind;
  status: RuleStatus;
  unsaved: boolean;
  /** The rules in charge changed, so unsaved edits no longer apply. */
  onReplaced: () => void;
}) {
  const { showToast } = useToast();
  const [dialog, setDialog] = useState<'history' | 'yaml' | 'revert' | null>(null);
  const revisions = useRevisionsQuery(kind, dialog === 'history');
  const file = `${kind}.yml`;
  const done = (message: string) => () => {
    onReplaced();
    setDialog(null);
    showToast({ tone: 'success', message });
  };

  const restore = useRulesMutation((id: string) => rulesApi.restore(kind, id));
  const revert = useRulesMutation((_: null) => rulesApi.revert(kind));
  const yaml = useMutation({ mutationFn: () => rulesApi.yaml(kind) });
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };
  const discards = unsaved ? (
    <Notice tone="warning">This also discards your unsaved {kind} edits.</Notice>
  ) : null;

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast({ tone: 'success', message: 'YAML copied' });
    } catch {
      showToast({ tone: 'warning', message: 'Select the text and copy it by hand' });
    }
  };

  return (
    <div className="flex flex-wrap gap-2 px-4 py-3">
      <Button size="sm" onClick={() => setDialog('history')}>
        <History className="h-3.5 w-3.5" />
        <span>History</span>
      </Button>
      <Button
        size="sm"
        onClick={() => {
          yaml.mutate();
          setDialog('yaml');
        }}
      >
        <Copy className="h-3.5 w-3.5" />
        <span>Copy as YAML</span>
      </Button>
      {status.source === 'app' ? (
        <Button size="sm" variant="ghost" onClick={() => setDialog('revert')}>
          <Undo2 className="h-3.5 w-3.5" />
          <span>Revert to files</span>
        </Button>
      ) : null}

      <RulesDialog
        open={dialog === 'history'}
        onOpenChange={close}
        title={`Saved versions of ${kind}`}
        description="The last 30 saves. Restoring one makes it the version in use."
      >
        {revisions.isError ? <Notice tone="danger">{revisions.error.message}</Notice> : null}
        {restore.isError ? <Notice tone="danger">{restore.error.message}</Notice> : null}
        {discards}
        {revisions.data?.length === 0 ? (
          <p className="text-sm text-[var(--wp-muted)]">Nothing saved in the app yet.</p>
        ) : null}
        <ul className="divide-y divide-[var(--wp-hairline)]">
          {revisions.data?.map((revision) => (
            <li key={revision.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="text-sm text-[var(--wp-ink)]">
                  {new Date(revision.createdAt).toLocaleString()}
                </div>
                <div className="break-words text-xs text-[var(--wp-muted)]">{revision.summary}</div>
              </div>
              {revision.current ? (
                <span className="shrink-0 rounded-full bg-[var(--wp-good-soft)] px-2.5 py-1 text-xs text-[var(--wp-good)]">
                  In use
                </span>
              ) : (
                <Button
                  size="sm"
                  disabled={restore.isPending}
                  onClick={() =>
                    restore.mutate(revision.id, { onSuccess: done('Version restored') })
                  }
                >
                  Restore
                </Button>
              )}
            </li>
          ))}
        </ul>
      </RulesDialog>

      <RulesDialog
        open={dialog === 'yaml'}
        onOpenChange={close}
        title={`${file} for the rules in use`}
        description="A copy for your own records. Career OS never writes your files."
      >
        {yaml.isError ? <Notice tone="danger">{yaml.error.message}</Notice> : null}
        {yaml.data ? (
          <>
            <Textarea
              readOnly
              aria-label={`${file} contents`}
              value={yaml.data.yaml}
              rows={12}
              className="font-mono-meta text-xs"
            />
            <Button size="sm" variant="primary" onClick={() => void copy(yaml.data.yaml)}>
              Copy
            </Button>
          </>
        ) : null}
      </RulesDialog>

      <RulesDialog
        open={dialog === 'revert'}
        onOpenChange={close}
        title="Revert to files?"
        description={
          status.fileFound
            ? `Career OS will read ${file} again and stop using the rules saved here. Your saved versions stay in History.`
            : kind === 'skills'
              ? `There is no ${file}, so no skills will be listed. Your saved versions stay in History.`
              : `There is no ${file}, so the built-in defaults will apply. Your saved versions stay in History.`
        }
      >
        {revert.isError ? <Notice tone="danger">{revert.error.message}</Notice> : null}
        {discards}
        <Button
          variant="danger"
          disabled={revert.isPending}
          onClick={() => revert.mutate(null, { onSuccess: done('App rules removed') })}
        >
          Remove app rules
        </Button>
      </RulesDialog>
    </div>
  );
}
