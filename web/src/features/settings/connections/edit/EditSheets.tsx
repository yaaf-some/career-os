import { AlertsEditSheet } from './AlertsEditSheet';
import { DigestEditSheet } from './DigestEditSheet';
import { MailEditSheet } from './MailEditSheet';
import type { EditTarget } from './target';

/** The sheet named by `?edit=` is open; the others stay closed and render nothing. */
export function EditSheets({ edit, onClose }: { edit: EditTarget | undefined; onClose: () => void }) {
  return (
    <>
      <MailEditSheet open={edit === 'mail'} onClose={onClose} />
      <DigestEditSheet open={edit === 'digest'} onClose={onClose} />
      <AlertsEditSheet open={edit === 'alerts'} onClose={onClose} />
    </>
  );
}
