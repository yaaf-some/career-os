import { Button } from '@/components/ui';
import { useSettingsEdit, type EditTarget } from './target';

const NOUN: Record<EditTarget, string> = {
  mail: 'mail',
  digest: 'morning email',
  alerts: 'alerts',
};

/** "Set up" before a connection exists, "Edit" after. Opens its sheet through `?edit=`. */
export function EditButton({ target, configured }: { target: EditTarget; configured: boolean }) {
  const edit = useSettingsEdit();
  if (!edit) return null;
  const verb = configured ? 'Edit' : 'Set up';
  return (
    <Button
      size="sm"
      variant="secondary"
      aria-label={`${verb} ${NOUN[target]}`}
      onClick={() => edit.open(target)}
    >
      {verb}
    </Button>
  );
}

/** Quiet text under a row: where its values live. Nothing while that is unknown. */
export function SourceNote({ label }: { label: string | null }) {
  return label ? <p className="text-xs text-muted">{label}</p> : null;
}
