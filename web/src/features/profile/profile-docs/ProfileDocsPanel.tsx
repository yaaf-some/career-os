import { FileText, FolderKanban, Plus } from 'lucide-react';
import { useState } from 'react';
import { describeAiError } from '@/api/client';
import { useProfileStatusQuery } from '@/api/queries';
import { Badge, Button, Notice, PaperSheet, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useProfileDocsQuery } from './api';
import { DeleteProjectDialog, NewProjectDialog } from './dialogs';
import { docLabel, DocumentCard, statusLabel } from './DocumentCard';
import { ProjectReports } from './ProjectReports';
import { RulesCard } from './RulesCard';

export function ProfileDocsPanel() {
  const profileStatus = useProfileStatusQuery().data;
  const docsQuery = useProfileDocsQuery();
  const [selectedKey, setSelectedKey] = useState<string>('identity');
  const [newOpen, setNewOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ slug: string; title: string } | null>(null);

  const data = docsQuery.data;
  const documents = data?.documents ?? [];
  const coreDocs = documents.filter((d) => d.category !== 'project');
  const projectDocs = documents.filter((d) => d.category === 'project');
  const activeDoc = documents.find((d) => d.key === selectedKey) ?? documents[0] ?? null;

  const docsWritable = data?.docs_writable ?? profileStatus?.docs_writable ?? true;

  return (
    <section className="space-y-4" data-testid="profile-status-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs font-medium text-muted">
        <span>Candidate profile &amp; project docs</span>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={profileStatus?.loaded ? 'success' : 'warning'}>
            {profileStatus?.loaded ? 'Profile loaded' : 'Using fallback summary'}
          </Badge>
          <Badge variant={docsWritable ? 'success' : 'warning'}>
            {docsWritable ? 'Disk writable' : 'Read-only disk'}
          </Badge>
        </div>
      </div>

      {docsQuery.isError ? (
        <Notice tone="danger">
          Your profile documents could not be loaded: {describeAiError(docsQuery.error)}
        </Notice>
      ) : docsQuery.isLoading ? (
        <>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-48 w-full" />
        </>
      ) : null}

      {documents.length > 0 && activeDoc ? (
        <div className="grid gap-4 lg:grid-cols-[240px_1fr] lg:items-start">
          <PaperSheet className="space-y-3 p-3">
            <div className="space-y-1">
              <div className="px-2 text-xs font-medium text-muted">Core notes</div>
              <ul className="space-y-1">
                {coreDocs.map((doc) => {
                  const selected = doc.key === activeDoc.key;
                  return (
                    <li key={doc.key}>
                      <button
                        type="button"
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => setSelectedKey(doc.key)}
                        className={cn(
                          'tap-control flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs transition-colors',
                          selected
                            ? 'bg-accent-soft font-medium text-accent-strong'
                            : 'text-primary hover:bg-raised',
                        )}
                      >
                        <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{docLabel(doc)}</span>
                        {doc.legacy_sqlite_override ? (
                          <Badge variant="warning">Draft</Badge>
                        ) : (
                          <span className="text-xs text-muted">{statusLabel(doc.status)}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="space-y-1 border-t border-hairline pt-3">
              <div className="flex items-center justify-between gap-2 px-2">
                <span className="text-xs font-medium text-muted">Projects</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="New project doc"
                  disabled={!docsWritable}
                  onClick={() => setNewOpen(true)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>New</span>
                </Button>
              </div>
              {projectDocs.length === 0 ? (
                <p className="px-2 py-1 text-xs text-muted">No project docs yet.</p>
              ) : (
                <ul className="space-y-1">
                  {projectDocs.map((doc) => {
                    const selected = doc.key === activeDoc.key;
                    return (
                      <li key={doc.key}>
                        <button
                          type="button"
                          aria-current={selected ? 'true' : undefined}
                          onClick={() => setSelectedKey(doc.key)}
                          className={cn(
                            'tap-control flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs transition-colors',
                            selected
                              ? 'bg-accent-soft font-medium text-accent-strong'
                              : 'text-primary hover:bg-raised',
                          )}
                        >
                          <FolderKanban
                            className="h-4 w-4 shrink-0 text-muted"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate">{docLabel(doc)}</span>
                          {doc.tbd_count > 0 ? (
                            <Badge variant="warning">{doc.tbd_count}</Badge>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </PaperSheet>

          <DocumentCard
            doc={activeDoc}
            onDeleteProject={(slug, title) => setDeleteTarget({ slug, title })}
          />
        </div>
      ) : data ? (
        <Notice tone="warning">No profile documents were found under DATA_DIR/profile.</Notice>
      ) : null}

      {data && data.warnings.length > 0 ? (
        <Notice tone="warning">
          <ul className="space-y-1">
            {data.warnings.map((w) => (
              <li key={w} className="break-words">
                {w}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      <RulesCard rules={data?.rules ?? []} />
      <ProjectReports
        profileStatus={profileStatus}
        onSelectKey={(key) => setSelectedKey(key)}
        onNewProject={() => setNewOpen(true)}
      />

      <NewProjectDialog
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreated={(key) => setSelectedKey(key)}
      />
      <DeleteProjectDialog
        slug={deleteTarget?.slug ?? null}
        title={deleteTarget?.title ?? ''}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => setSelectedKey('identity')}
      />
    </section>
  );
}
