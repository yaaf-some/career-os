import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { describeAiError } from '@/api/client';
import { useRescoreJobsMutation } from '@/api/queries';
import {
  Button,
  InsetGroup,
  Notice,
  SegmentedControl,
  Textarea,
  useToast,
} from '@/components/ui';
import {
  useSavePreferencesMutation,
  useTailorPreferencesQuery,
} from '@/features/job/documents/api';
import { useScoreBatchMutation } from '@/features/settings/rules/api';
import {
  resetAiConfig,
  type AiConfig,
  type GroundingMode,
  type LocalToolAccess,
} from './aiConfig';

const MAX_STANDING = 2000;

const GROUNDING_OPTIONS: readonly { value: GroundingMode; label: string }[] = [
  { value: 'strict', label: 'Strict hold' },
  { value: 'warn', label: 'Inline warnings' },
  { value: 'off', label: 'Off' },
];

const TOOL_ACCESS_OPTIONS: readonly { value: LocalToolAccess; label: string }[] = [
  { value: 'none', label: 'Read-only text' },
  { value: 'bounded', label: 'Bounded actions' },
];

export function TuningTab({
  config,
  onChange,
}: {
  config: AiConfig;
  onChange: (next: AiConfig) => void;
}) {
  const { showToast } = useToast();
  const prefsQuery = useTailorPreferencesQuery();
  const savePrefs = useSavePreferencesMutation();
  const scoreBatch = useScoreBatchMutation();
  const rescoreJobs = useRescoreJobsMutation();

  const savedStanding = prefsQuery.data?.standing_instructions ?? '';
  const [standing, setStanding] = useState(savedStanding);

  useEffect(() => {
    setStanding(savedStanding);
  }, [savedStanding]);

  const dirty = standing !== savedStanding;

  return (
    <div className="space-y-6" data-testid="ai-tuning-tab">
      <InsetGroup label="Standing tailoring instructions" trailing="Live setting">
        <div className="space-y-3 px-4 py-4">
          <p className="text-xs text-muted">
            Applied to every resume and cover-letter run across all jobs. Direct tone, concrete
            emphasis and formatting habits live here.
          </p>
          <Textarea
            aria-label="Standing tailoring instructions"
            rows={4}
            maxLength={MAX_STANDING}
            value={standing}
            onChange={(e) => setStanding(e.target.value)}
            placeholder="Direct, builder-to-builder tone. Lead with verified metrics and skip buzzwords."
          />
          {prefsQuery.isError ? (
            <Notice tone="warning">
              Could not load standing instructions: {prefsQuery.error.message}
            </Notice>
          ) : null}
          {savePrefs.isError ? (
            <Notice tone="danger">
              Save failed: {describeAiError(savePrefs.error)}
            </Notice>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono-meta text-xs text-muted">
              {standing.length} / {MAX_STANDING} chars
            </span>
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={!dirty || savePrefs.isPending}
              onClick={() =>
                savePrefs.mutate(standing, {
                  onSuccess: () =>
                    showToast({ tone: 'success', message: 'Standing instructions saved' }),
                })
              }
            >
              {savePrefs.isPending ? 'Saving…' : 'Save instructions'}
            </Button>
          </div>
        </div>
      </InsetGroup>

      <InsetGroup label="Grounding and guardrails">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">Tailoring grounding check</div>
            <p className="text-xs text-muted">
              Controls whether unverified claims hold an export or appear as inline warnings
            </p>
          </div>
          <SegmentedControl
            ariaLabel="Tailoring grounding check"
            value={config.groundingMode}
            onValueChange={(groundingMode) => onChange({ ...config, groundingMode })}
            options={GROUNDING_OPTIONS}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">Local model tool access</div>
            <p className="text-xs text-muted">
              Bounded actions allow Company scout&rsquo;s fixed lookup list without shell or browser
              access
            </p>
          </div>
          <SegmentedControl
            ariaLabel="Local model tool access"
            value={config.localToolAccess}
            onValueChange={(localToolAccess) => onChange({ ...config, localToolAccess })}
            options={TOOL_ACCESS_OPTIONS}
          />
        </div>
      </InsetGroup>

      <InsetGroup label="Queue and cache" trailing="Live actions">
        <div className="space-y-3 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-primary">Scoring queue</div>
              <p className="text-xs text-muted">
                Run a 10-job batch now or reset waiting jobs to rescore under your current rules
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={scoreBatch.isPending || rescoreJobs.isPending}
                onClick={() =>
                  scoreBatch.mutate(undefined, {
                    onSuccess: (res) =>
                      showToast({
                        tone: 'success',
                        message: `Scored ${res.scored} waiting jobs`,
                      }),
                  })
                }
              >
                <RefreshCw
                  className={
                    scoreBatch.isPending ? 'h-4 w-4 motion-safe:animate-spin' : 'h-4 w-4'
                  }
                />
                <span>{scoreBatch.isPending ? 'Scoring…' : 'Score pending (10)'}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={scoreBatch.isPending || rescoreJobs.isPending}
                onClick={() =>
                  rescoreJobs.mutate(
                    { includeSkipped: false, scoreLimit: 10 },
                    {
                      onSuccess: (res) =>
                        showToast({
                          tone: 'success',
                          message: `Reset ${res.resetCount} jobs · scored ${res.scored} now`,
                        }),
                    },
                  )
                }
              >
                <span>{rescoreJobs.isPending ? 'Rescoring…' : 'Rescore waiting jobs'}</span>
              </Button>
            </div>
          </div>

          {scoreBatch.isError ? (
            <Notice tone="danger">{describeAiError(scoreBatch.error)}</Notice>
          ) : null}
          {rescoreJobs.isError ? (
            <Notice tone="danger">{describeAiError(rescoreJobs.error)}</Notice>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">Cache &amp; local defaults</div>
            <p className="text-xs text-muted">
              Clear cached AI outputs or reset preview provider settings on this device
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                showToast({
                  tone: 'neutral',
                  message: 'Cache clear endpoint will connect in the AI backend phase',
                })
              }
            >
              Clear AI cache
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                onChange(resetAiConfig());
                showToast({ tone: 'neutral', message: 'AI UI preferences reset to defaults' });
              }}
            >
              Reset defaults
            </Button>
          </div>
        </div>
      </InsetGroup>
    </div>
  );
}
