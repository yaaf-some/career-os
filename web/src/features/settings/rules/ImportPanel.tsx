/** One-time import of the YAML files, shown in full before anything is saved. */
import { useMutation } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { useState } from 'react';
import { Button, Notice, useToast } from '@/components/ui';
import {
  rulesApi,
  useRulesMutation,
  type ImportPreview,
  type RuleKind,
  type RulesResponse,
  type Skills,
  type Targeting,
} from './api';

const KINDS: readonly RuleKind[] = ['targeting', 'skills'];

const skillCount = (groups: Skills['strong_production']) =>
  groups.reduce((n, g) => n + g.skills.length, 0);

function contents(kind: RuleKind, preview: ImportPreview): string {
  if (kind === 'targeting') {
    const t = preview.targeting.rules;
    if (!t) return '';
    const w = t.scoring_weights;
    return `${t.roles.primary.length + t.roles.secondary.length} role titles, ${
      t.location_policy.metro_hybrid_or_onsite.length
    } metro areas, ${t.hard_dealbreakers.length} dealbreakers, ${
      t.positive_boosts.length
    } boosts, weights ${w.role_stack}/${w.level_reachability}/${w.vibe_culture}/${w.logistics_comp}`;
  }
  const s = preview.skills.rules;
  if (!s) return '';
  return `${skillCount(s.strong_production)} strong production, ${skillCount(
    s.working_hands_on,
  )} hands-on, ${s.active_learning_wip.length} learning, ${s.not_my_lane.length} not my lane`;
}

export function ImportPanel({
  rules,
  unsaved,
  onImported,
  onEdit,
}: {
  rules: RulesResponse;
  /** Kinds with unsaved edits, which an import would discard. */
  unsaved: readonly RuleKind[];
  onImported: (kinds: RuleKind[]) => void;
  /** Open an import the app can't save as it is, as unsaved edits. */
  onEdit: (kind: RuleKind, rules: Targeting | Skills) => void;
}) {
  const { showToast } = useToast();
  const preview = useMutation({ mutationFn: rulesApi.previewImport });
  const importer = useRulesMutation(rulesApi.importFiles);
  const [skipped, setSkipped] = useState<ReadonlySet<RuleKind>>(new Set());
  const data = preview.data;

  const importable = data
    ? KINDS.filter((k) => data[k].rules && !data[k].file.error && data[k].file.invalid.length === 0)
    : [];
  const chosen = importable.filter((k) => !skipped.has(k));
  const replaces = chosen.filter((k) => rules[k].status.source === 'app');
  const discards = chosen.filter((k) => unsaved.includes(k));

  const close = () => {
    preview.reset();
    importer.reset();
    setSkipped(new Set());
  };

  return (
    <div className="space-y-3 border-t border-[var(--wp-hairline)] px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-56 text-xs text-[var(--wp-secondary)]">
          Bring in targeting.yml and skills.yml once. You see what comes across before anything is
          saved, and the files are never changed.
        </p>
        <Button size="sm" disabled={preview.isPending} onClick={() => preview.mutate()}>
          <FileDown className="h-3.5 w-3.5" />
          <span>{preview.isPending ? 'Reading…' : 'Import from my YAML files'}</span>
        </Button>
      </div>
      {preview.isError ? <Notice tone="danger">{preview.error.message}</Notice> : null}

      {data ? (
        <div className="space-y-3" data-testid="import-preview">
          {KINDS.map((kind) => {
            const { file, rules: found } = data[kind];
            const lost = file.issues.filter((i) => i.level === 'lost');
            const changed = file.issues.filter((i) => i.level === 'changed');
            return (
              <section
                key={kind}
                aria-label={`Import ${kind}.yml`}
                className="space-y-2 rounded-[14px] border border-[var(--wp-hairline)] bg-[var(--wp-canvas)]/50 p-3"
              >
                <label className="flex items-center gap-2.5 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--wp-accent)]"
                    disabled={!importable.includes(kind)}
                    checked={chosen.includes(kind)}
                    onChange={(e) => {
                      const next = new Set(skipped);
                      if (e.target.checked) next.delete(kind);
                      else next.add(kind);
                      setSkipped(next);
                    }}
                  />
                  <span>{kind}.yml</span>
                </label>
                {!file.found ? (
                  <p className="text-xs text-[var(--wp-muted)]">Not found in your data folder.</p>
                ) : null}
                {file.error ? <Notice tone="danger">{file.error}</Notice> : null}
                {found ? (
                  <p className="text-xs text-[var(--wp-secondary)]">{contents(kind, data)}</p>
                ) : null}
                {lost.length > 0 ? (
                  <div className="rounded-[10px] bg-[var(--wp-bad-soft)] px-3 py-2 text-xs text-[var(--wp-bad)]">
                    <p className="font-medium">Would be left behind ({lost.length})</p>
                    <ul className="mt-1 space-y-1">
                      {lost.map((issue) => (
                        <li key={issue.path} className="break-words">
                          <code className="font-mono-meta">{issue.path}</code>: {issue.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {changed.length > 0 ? (
                  <div className="rounded-[10px] bg-[var(--wp-warn-soft)] px-3 py-2 text-xs text-[var(--wp-warn)]">
                    <p className="font-medium">Kept in another form ({changed.length})</p>
                    <ul className="mt-1 space-y-1">
                      {changed.map((issue) => (
                        <li key={`${issue.path} ${issue.message}`} className="break-words">
                          <code className="font-mono-meta">{issue.path}</code>: {issue.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {found && lost.length === 0 && !file.error ? (
                  <p className="text-xs text-[var(--wp-good)]">Every setting was understood.</p>
                ) : null}
                {found && file.invalid.length > 0 ? (
                  <div className="space-y-2">
                    <Notice tone="danger">Fix before saving: {file.invalid.join('; ')}</Notice>
                    <Button
                      size="sm"
                      onClick={() => {
                        onEdit(kind, found);
                        close();
                      }}
                    >
                      Fix {kind} in the form
                    </Button>
                  </div>
                ) : null}
              </section>
            );
          })}
          {replaces.length > 0 ? (
            <Notice tone="warning">
              This replaces the {replaces.join(' and ')} rules saved in the app. The current version
              stays in History.
            </Notice>
          ) : null}
          {discards.length > 0 ? (
            <Notice tone="warning">
              Importing also discards your unsaved {discards.join(' and ')} edits.
            </Notice>
          ) : null}
          {importer.isError ? <Notice tone="danger">{importer.error.message}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={chosen.length === 0 || importer.isPending}
              onClick={() =>
                importer.mutate(chosen, {
                  onSuccess: () => {
                    onImported(chosen);
                    close();
                    showToast({ tone: 'success', message: `Imported ${chosen.join(' and ')}` });
                  },
                })
              }
            >
              {importer.isPending ? 'Importing…' : `Import ${chosen.join(' and ') || 'nothing'}`}
            </Button>
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
