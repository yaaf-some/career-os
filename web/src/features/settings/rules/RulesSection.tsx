/**
 * Scoring and search rules: forms for targeting and skills, the one-time YAML
 * import, version history and rescoring.
 */
import { useEffect, useState } from 'react';
import { Button, Notice, PaperSheet, SegmentedControl, Skeleton, useToast } from '@/components/ui';
import {
  rulesApi,
  useRulesMutation,
  useRulesQuery,
  type RuleKind,
  type RulesResponse,
  type RuleStatus,
  type Skills,
  type Targeting,
} from './api';
import { ImportPanel } from './ImportPanel';
import { RescorePanel } from './RescorePanel';
import { RuleActions } from './RuleActions';
import { SkillsForm } from './SkillsForm';
import { TargetingForm } from './TargetingForm';
import { WEIGHT_FIELDS, WeightBar, weightTotal } from './weights';

interface Drafts {
  targeting?: Targeting;
  skills?: Skills;
}

const TABS = [
  { value: 'targeting', label: 'Targeting' },
  { value: 'skills', label: 'Skills' },
] as const;

function SourceBadge({ status, file }: { status: RuleStatus; file: string }) {
  const [text, tone] =
    status.source === 'app'
      ? ['Saved in the app', 'bg-raised text-secondary']
      : status.source === 'files'
        ? [`From ${file}`, 'bg-raised text-secondary']
        : ['Not set up', 'bg-warn-soft text-warn'];
  return <span className={`rounded-full px-3 py-1 text-xs font-medium ${tone}`}>{text}</span>;
}

function Overview({ rules }: { rules: RulesResponse }) {
  const t = rules.targeting.rules;
  return (
    <div className="space-y-3 px-4 py-4">
      <div>
        <div className="text-sm font-medium text-primary">
          {t.roles.primary.join(', ') || 'No target roles yet'}
        </div>
        <p className="mt-1 text-xs text-muted">
          Dealbreakers: {t.hard_dealbreakers.length} · Boosts: {t.positive_boosts.length}. What
          each part of a score is worth:
        </p>
      </div>
      <WeightBar weights={t.scoring_weights} />
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary">
        {WEIGHT_FIELDS.map((f) => (
          <li key={f.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-full"
              style={{ background: f.color }}
            />
            {f.label} {t.scoring_weights[f.key]}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Editor({ rules, compact }: { rules: RulesResponse; compact: boolean }) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<RuleKind>('targeting');
  const [drafts, setDrafts] = useState<Drafts>({});
  const [justSaved, setJustSaved] = useState(false);
  const save = useRulesMutation((input: { kind: RuleKind; rules: Targeting | Skills }) =>
    rulesApi.save(input.kind, input.rules),
  );

  const isDirty = (kind: RuleKind) =>
    drafts[kind] !== undefined && JSON.stringify(drafts[kind]) !== JSON.stringify(rules[kind].rules);
  const unsaved = isDirty('targeting') || isDirty('skills');

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const drop = (kinds: readonly RuleKind[]) => {
    setDrafts((current) => {
      const next = { ...current };
      for (const kind of kinds) delete next[kind];
      return next;
    });
    save.reset();
  };

  const edit = <K extends RuleKind>(kind: K, value: Drafts[K]) => {
    setJustSaved(false);
    setDrafts((current) => ({ ...current, [kind]: value }));
  };

  const targeting = drafts.targeting ?? rules.targeting.rules;
  const skills = drafts.skills ?? rules.skills.rules;
  const status = rules[tab].status;
  const file = `${tab}.yml`;
  const total = weightTotal(targeting.scoring_weights);
  const blocked = tab === 'targeting' && total !== 100;

  // Leaving a chip field adds what is half typed, which can change the page
  // height. If a mouse-down on the save bar did that, the button would move
  // before the click landed. So the bar keeps focus where it is, and the click
  // leaves the field itself, then acts once the entry is in the draft.
  const leaveField = () => {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur();
  };
  const [saveRequested, setSaveRequested] = useState(false);
  useEffect(() => {
    if (!saveRequested) return;
    setSaveRequested(false);
    save.mutate(
      { kind: tab, rules: tab === 'targeting' ? targeting : skills },
      {
        onSuccess: () => {
          drop([tab]);
          setJustSaved(true);
          showToast({ tone: 'success', message: `Saved ${tab}` });
        },
      },
    );
  }, [saveRequested]);

  return (
    <>
      <Overview rules={rules} />

      <div className="space-y-3 border-t border-hairline px-4 py-4">
        <SegmentedControl
          fullWidth
          ariaLabel="Which rules to edit"
          value={tab}
          onValueChange={(next: RuleKind) => {
            setTab(next);
            save.reset();
          }}
          options={TABS.map((t) => ({
            value: t.value,
            label: isDirty(t.value) ? `${t.label} •` : t.label,
          }))}
        />
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge status={status} file={file} />
          {status.updatedAt ? (
            <span className="text-xs text-muted">
              {new Date(status.updatedAt).toLocaleString()}
            </span>
          ) : null}
        </div>
        {status.problem ? <Notice tone="danger">{status.problem}</Notice> : null}
        {status.source === 'files' ? (
          <p className="text-xs text-secondary">
            Career OS is reading {file}. Saving here keeps these rules in the app from then on; the
            file is never changed. Use the import preview below to see anything in the file the app
            would leave behind.
          </p>
        ) : null}
      </div>

      {/* Both stay mounted so switching tabs keeps what is half typed. They are
          inert during a save: it ends by dropping the draft. */}
      <div hidden={tab !== 'targeting'} inert={save.isPending}>
        <TargetingForm
          value={targeting}
          onChange={(next) => edit('targeting', next)}
          defaults={rules.scannerDefaults}
          defaultWeights={rules.defaultWeights}
        />
      </div>
      <div
        hidden={tab !== 'skills'}
        inert={save.isPending}
        className="border-t border-hairline pt-3"
      >
        <SkillsForm value={skills} onChange={(next) => edit('skills', next)} />
      </div>

      {isDirty(tab) ? (
        <div
          data-testid="rules-save-bar"
          className="paper-sheet sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-30 mx-2 my-2 space-y-2 rounded-lg p-3 md:bottom-3"
        >
          {save.isError ? <Notice tone="danger">{save.error.message}</Notice> : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`text-xs font-medium ${blocked ? 'text-bad' : 'text-primary'}`}
            >
              {blocked ? `Score weights total ${total}; they must total 100` : 'Unsaved changes'}
            </span>
            <div className="flex gap-2" onMouseDown={(e) => e.preventDefault()}>
              <Button
                size="sm"
                variant="ghost"
                disabled={save.isPending}
                onClick={() => {
                  leaveField();
                  drop([tab]);
                }}
              >
                Discard
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={blocked || save.isPending}
                onClick={() => {
                  leaveField();
                  setSaveRequested(true);
                }}
              >
                {save.isPending ? 'Saving…' : `Save ${tab}`}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {justSaved && !unsaved ? (
        <div className="px-4 py-row">
          <Notice tone="success">
            Saved. New scans and scoring use these rules.{' '}
            {compact ? null : (
              <a href="#rules-rescore" className="font-medium underline">
                Rescore to apply them to jobs you already have.
              </a>
            )}
          </Notice>
        </div>
      ) : null}

      <div className="border-t border-hairline">
        <RuleActions
          key={tab}
          kind={tab}
          status={status}
          unsaved={isDirty(tab)}
          onReplaced={() => drop([tab])}
        />
      </div>
      {compact ? null : (
        <>
          <ImportPanel
            rules={rules}
            unsaved={(['targeting', 'skills'] as const).filter(isDirty)}
            onImported={drop}
            onEdit={(kind, found) => {
              setTab(kind);
              edit(kind, found as Drafts[typeof kind]);
            }}
          />
          <div className="border-t border-hairline">
            <RescorePanel unsaved={unsaved} />
          </div>
        </>
      )}
    </>
  );
}

/** `compact` (onboarding) leaves out the YAML import and rescoring. */
export function RulesSection({ compact = false }: { compact?: boolean } = {}) {
  const query = useRulesQuery();
  return (
    <section className="space-y-2" data-testid="scoring-rules-card">
      <h2 className="px-1 text-xs font-medium text-muted">
        Scoring &amp; search rules
      </h2>
      <PaperSheet>
        {query.data ? (
          <Editor rules={query.data} compact={compact} />
        ) : query.isError ? (
          <>
            <div className="space-y-2 px-4 py-4">
              <Notice tone="danger">Your rules could not be loaded: {query.error.message}</Notice>
              <Button size="sm" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </div>
            <div className="border-t border-hairline">
              <RescorePanel unsaved={false} />
            </div>
          </>
        ) : (
          <div className="p-4">
            <Skeleton className="h-40 w-full" />
          </div>
        )}
      </PaperSheet>
    </section>
  );
}
