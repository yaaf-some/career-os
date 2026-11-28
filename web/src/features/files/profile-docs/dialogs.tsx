import { describeGoogleError } from '@/api/client';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Notice,
} from '@/components/ui';
import { useUnlinkDocMutation, type DocDestination, type ProfileDocItem } from './api';
import { docLabel, statusLabel } from './DocumentCard';

const DIALOG = 'max-h-[85dvh] overflow-y-auto';

/** Says exactly what will be created, and where, before anything is. */
export function MoveDialog({
  docs,
  destination,
  busy,
  onCancel,
  onConfirm,
}: {
  docs: ProfileDocItem[];
  destination: DocDestination;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const count = `${docs.length} Google ${docs.length === 1 ? 'Doc' : 'Docs'}`;
  return (
    <DialogRoot
      open={docs.length > 0}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <DialogContent className={DIALOG}>
        <DialogTitle className="font-serif-title text-2xl">Create {count}?</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-[var(--wp-secondary)]">
          They will be created in{' '}
          {destination.folderUrl ? (
            <a
              href={destination.folderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[var(--wp-accent)] underline"
            >
              {destination.label}
            </a>
          ) : (
            <strong>{destination.label}</strong>
          )}
          .
        </DialogDescription>
        <ul className="mt-3 space-y-1.5">
          {docs.map((doc) => (
            <li key={doc.key} className="rounded-[10px] bg-[var(--wp-raised)] px-3 py-2">
              <div className="text-sm font-medium break-words">{doc.moveTitle}</div>
              <div className="font-mono-meta text-xs break-all text-[var(--wp-muted)]">
                from {doc.path}
              </div>
            </li>
          ))}
        </ul>
        <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-[var(--wp-secondary)]">
          <li>Your files on the Mac are not changed or deleted.</li>
          <li>
            The whole text is copied, TBD parts too. The settings block at the top of a file is left
            out; its status is kept here.
          </li>
          <li>From then on Career OS reads the Doc. After editing it, press Sync now.</li>
          <li>Keep headings in Heading styles: that is how TBD sections stay out.</li>
          {docs.some((d) => d.neverInResumes) ? (
            <li>Voice and vibe stays out of resumes and cover letters.</li>
          ) : null}
        </ul>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm} disabled={busy}>
            {busy ? 'Creating…' : `Create ${count}`}
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

function afterUnlink(doc: ProfileDocItem): string {
  if (!doc.fileExists) {
    return 'There is no file for this on your Mac, so Career OS will stop using this text.';
  }
  const status = statusLabel(doc.fileStatus ?? 'unspecified');
  return `Career OS will go back to the file on your Mac (status: ${status}). It may be older than the Doc.`;
}

export function UnlinkDialog({ doc, onClose }: { doc: ProfileDocItem; onClose: () => void }) {
  const unlink = useUnlinkDocMutation();
  const bringsTextBack = doc.status === 'tbd' && doc.fileExists && doc.fileStatus !== 'tbd';
  return (
    <DialogRoot
      open
      onOpenChange={(open) => {
        if (!open && !unlink.isPending) onClose();
      }}
    >
      <DialogContent className={DIALOG}>
        <DialogTitle className="font-serif-title text-2xl">Unlink {docLabel(doc)}?</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-[var(--wp-secondary)]">
          {afterUnlink(doc)} The Google Doc stays in your Drive.
        </DialogDescription>
        <div className="mt-3 space-y-2">
          {bringsTextBack ? (
            <Notice tone="warning">
              The file is not marked TBD, so its text would be used again.
            </Notice>
          ) : null}
          {unlink.error ? (
            <Notice tone="danger">{describeGoogleError(unlink.error)}</Notice>
          ) : null}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={unlink.isPending}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={unlink.isPending}
            onClick={() => unlink.mutate(doc.key, { onSuccess: onClose })}
          >
            Unlink
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}
