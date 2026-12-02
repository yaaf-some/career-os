import { ChevronRight } from 'lucide-react';
import { describeAiError } from '@/api/client';
import { useSettingsQuery, useSourcesQuery } from '@/api/queries';
import { InsetGroup, Notice, PageHeader, Skeleton } from '@/components/ui';
import { AppearanceSection } from './appearance/AppearanceSection';
import { ConnectionsSection, GoogleCallbackNotice } from './connections/ConnectionsSection';
import { EditSheets } from './connections/edit/EditSheets';
import { SettingsEditContext, type EditTarget } from './connections/edit/target';
import { RulesSection } from './rules/RulesSection';

/**
 * Composition only: each section lives in its own folder. `edit` is the sheet
 * named in the address (`/settings?edit=mail`), and `onEditChange` changes it.
 */
export function SettingsView({
  onOpenSources,
  edit,
  onEditChange,
}: {
  onOpenSources?: () => void;
  edit?: EditTarget;
  onEditChange?: (next: EditTarget | undefined) => void;
}) {
  const settingsQuery = useSettingsQuery();
  const sourcesQuery = useSourcesQuery();
  const settings = settingsQuery.data;
  // Not memoized: the caller passes an inline `onEditChange`, so a memo would rebuild on every render anyway.
  const editApi = onEditChange ? { open: (target: EditTarget) => onEditChange(target) } : null;

  return (
    <div className="mx-auto max-w-[680px] space-y-6" data-testid="settings-view">
      <PageHeader title="Settings" subtitle="Look, scoring rules and connections" />
      <GoogleCallbackNotice />
      <div id="settings-appearance" className="scroll-mt-4">
        <AppearanceSection />
      </div>

      {settingsQuery.isError ? (
        <Notice tone="danger">
          Settings could not be loaded: {describeAiError(settingsQuery.error)}
        </Notice>
      ) : settingsQuery.isLoading || !settings ? (
        <div className="space-y-4">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          <div id="settings-rules" className="scroll-mt-4">
            <RulesSection />
          </div>
          <InsetGroup label="Job boards">
            {onOpenSources ? (
              <button
                type="button"
                onClick={onOpenSources}
                className="tap-control flex w-full items-center justify-between px-4 py-row text-left hover:bg-raised/45"
              >
                <div>
                  <div className="text-sm font-medium text-primary">
                    Manage ATS &amp; Reddit boards
                  </div>
                  <div className="text-xs text-muted">
                    {sourcesQuery.data?.sources.length ?? 0} configured · profile-filtered
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted" />
              </button>
            ) : (
              <a
                href="/sources"
                className="tap-control flex w-full items-center justify-between px-4 py-row text-left hover:bg-raised/45"
              >
                <div>
                  <div className="text-sm font-medium text-primary">
                    Manage ATS &amp; Reddit boards
                  </div>
                  <div className="text-xs text-muted">
                    {sourcesQuery.data?.sources.length ?? 0} configured · profile-filtered
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted" />
              </a>
            )}
          </InsetGroup>

          <SettingsEditContext.Provider value={editApi}>
            <ConnectionsSection />
          </SettingsEditContext.Provider>
        </div>
      )}
      {onEditChange ? <EditSheets edit={edit} onClose={() => onEditChange(undefined)} /> : null}
    </div>
  );
}
