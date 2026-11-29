import { useEffect, useState, type FormEvent } from 'react';
import { Button, InsetGroup, Input, Notice, Skeleton, useToast } from '@/components/ui';
import { errorText } from '@/features/job/activity/api';
import { folderUrl, useDriveFoldersQuery, useSaveDriveFoldersMutation } from './outsideWrites';

const SOURCE_NOTE = {
  settings: 'Set here.',
  env: 'From the server settings (.env).',
  none: 'Not set.',
} as const;

/** JOB-15: your Drive folders. Generated Docs never go to the projects folder. */
export function DriveFoldersCard() {
  const query = useDriveFoldersQuery();
  const save = useSaveDriveFoldersMutation();
  const { showToast } = useToast();
  const [output, setOutput] = useState('');
  const [projects, setProjects] = useState('');

  useEffect(() => {
    if (!query.data) return;
    setOutput(query.data.output_folder_id ?? '');
    setProjects(query.data.projects_folder_id ?? '');
  }, [query.data]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { output_folder: output, projects_folder: projects },
      { onSuccess: () => showToast({ tone: 'success', message: 'Drive folders saved' }) },
    );
  };

  return (
    <InsetGroup label="Google Drive folders">
      <form data-testid="drive-folders-card" onSubmit={submit} className="space-y-3 px-4 py-3">
        {query.isError ? (
          <Notice tone="danger">Folders could not be loaded: {errorText(query.error)}</Notice>
        ) : query.isLoading || !query.data ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            <FolderField
              label="Output folder (new Docs go here)"
              value={output}
              onChange={setOutput}
              note={SOURCE_NOTE[query.data.output_source]}
              link={folderUrl(query.data.output_folder_id)}
            />
            <FolderField
              label="Projects folder (read only, your own reports)"
              value={projects}
              onChange={setProjects}
              note={SOURCE_NOTE[query.data.projects_source]}
              link={folderUrl(query.data.projects_folder_id)}
            />
            <p className="text-xs text-[var(--wp-muted)]">
              Paste a folder link from Google Drive. New Docs need an output folder; they are
              never created at the top of My Drive. The two folders must be different.
            </p>
            <Button type="submit" size="sm" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save folders'}
            </Button>
            {save.isError ? <Notice tone="danger">{errorText(save.error)}</Notice> : null}
          </>
        )}
      </form>
    </InsetGroup>
  );
}

function FolderField({
  label,
  value,
  onChange,
  note,
  link,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  note: string;
  link: string | null;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-[var(--wp-muted)]">{label}</span>
      <Input
        type="text"
        className="min-h-11"
        placeholder="https://drive.google.com/drive/folders/…"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="flex gap-2 text-xs text-[var(--wp-muted)]">
        {note}
        {link ? (
          <a className="underline" href={link} target="_blank" rel="noopener noreferrer">
            Open in Drive
          </a>
        ) : null}
      </span>
    </label>
  );
}
