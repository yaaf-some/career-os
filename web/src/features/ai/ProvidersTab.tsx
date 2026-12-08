import type { AiStatusResponse } from '@/api/types';
import {
  Badge,
  Button,
  Input,
  InsetGroup,
  Meter,
  SegmentedControl,
  Select,
  Switch,
  useToast,
} from '@/components/ui';
import { AI_STATE_LABEL, aiState } from '@/lib/ai';
import {
  LOCAL_MODELS,
  LOCAL_RUNTIME_CATALOG,
  SUBSCRIPTION_CATALOG,
  type AiConfig,
  type ContextWindowSize,
  type IdleUnloadWindow,
  type LocalConcurrency,
  type LocalRuntimeId,
  type SubscriptionProviderId,
} from './aiConfig';

const CONTEXT_OPTIONS: readonly { value: ContextWindowSize; label: string }[] = [
  { value: '4k', label: '4k' },
  { value: '8k', label: '8k' },
  { value: '16k', label: '16k' },
  { value: '32k', label: '32k' },
];

const IDLE_UNLOAD_OPTIONS: readonly { value: IdleUnloadWindow; label: string }[] = [
  { value: '5m', label: '5 min' },
  { value: '15m', label: '15 min' },
  { value: '30m', label: '30 min' },
  { value: 'never', label: 'Keep loaded' },
];

const CONCURRENCY_OPTIONS: readonly { value: LocalConcurrency; label: string }[] = [
  { value: '1', label: '1' },
  { value: '2', label: '2' },
];

const RUNTIME_OPTIONS: readonly { value: LocalRuntimeId; label: string }[] =
  LOCAL_RUNTIME_CATALOG.map((r) => ({ value: r.id, label: r.label }));

const DEFAULT_ENDPOINTS = new Set(LOCAL_RUNTIME_CATALOG.map((r) => r.defaultEndpoint));

function subscriptionBadge(enabled: boolean, status: 'connected' | 'not_connected') {
  if (!enabled) return { variant: 'neutral' as const, label: 'Off' };
  if (status === 'connected') return { variant: 'success' as const, label: 'Connected' };
  return { variant: 'brand' as const, label: 'Enabled' };
}

export function ProvidersTab({
  config,
  onChange,
  status,
}: {
  config: AiConfig;
  onChange: (next: AiConfig) => void;
  status?: AiStatusResponse;
}) {
  const { showToast } = useToast();

  const updateSubscription = (
    id: SubscriptionProviderId,
    patch: Partial<AiConfig['subscriptions'][SubscriptionProviderId]>,
  ) => {
    onChange({
      ...config,
      subscriptions: {
        ...config.subscriptions,
        [id]: { ...config.subscriptions[id], ...patch },
      },
    });
  };

  const updateLocal = (patch: Partial<AiConfig['local']>) => {
    onChange({
      ...config,
      local: { ...config.local, ...patch },
    });
  };

  const modelOptions =
    status?.model && !LOCAL_MODELS.some((m) => m.value === status.model)
      ? [{ value: status.model, label: status.model }, ...LOCAL_MODELS]
      : LOCAL_MODELS;

  const memoryGb =
    status?.modelLoaded && status.memoryBytes !== null
      ? Number((status.memoryBytes / 1e9).toFixed(1))
      : null;

  const liveStateLabel = status ? AI_STATE_LABEL[aiState(status)] : 'Checking…';

  return (
    <div className="space-y-6" data-testid="ai-providers-tab">
      <InsetGroup label="Connected subscriptions" trailing="Interactive & high-stakes">
        {SUBSCRIPTION_CATALOG.map((provider) => {
          const entry = config.subscriptions[provider.id];
          const badge = subscriptionBadge(entry.enabled, entry.status);
          return (
            <div
              key={provider.id}
              data-testid={`ai-provider-${provider.id}`}
              className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-primary">{provider.name}</span>
                  <Badge variant={badge.variant}>{badge.label}</Badge>
                </div>
                <p className="text-xs text-muted">{provider.subtitle}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  size="sm"
                  ariaLabel={`${provider.name} model`}
                  value={entry.model}
                  onValueChange={(model) => updateSubscription(provider.id, { model })}
                  options={provider.models}
                  disabled={!entry.enabled}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const nextStatus =
                      entry.status === 'connected' ? 'connected' : 'connected';
                    updateSubscription(provider.id, {
                      enabled: true,
                      status: nextStatus,
                    });
                    showToast({
                      tone: 'neutral',
                      message:
                        entry.status === 'connected'
                          ? `${provider.name} ready in preview (${entry.model})`
                          : `${provider.name} marked connected in preview — backend bridge comes next`,
                    });
                  }}
                >
                  {entry.status === 'connected' ? 'Test' : 'Connect'}
                </Button>
                <Switch
                  ariaLabel={`Enable ${provider.name}`}
                  checked={entry.enabled}
                  onCheckedChange={(enabled) => updateSubscription(provider.id, { enabled })}
                />
              </div>
            </div>
          );
        })}

        <div className="flex items-center justify-between gap-4 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">
              Keep background scans local-only
            </div>
            <p className="text-xs text-muted">
              Overnight discovery and batch scoring stay on your local model so subscription quotas
              are preserved for interactive work.
            </p>
          </div>
          <Switch
            ariaLabel="Keep background scans local-only"
            checked={config.backgroundLocalOnly}
            onCheckedChange={(backgroundLocalOnly) =>
              onChange({ ...config, backgroundLocalOnly })
            }
          />
        </div>
      </InsetGroup>

      <InsetGroup label="Local runtime" trailing="On-device">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">Engine</div>
            <p className="text-xs text-muted">
              Pick the local inference server running on your host
            </p>
          </div>
          <SegmentedControl
            ariaLabel="Local runtime engine"
            value={config.local.runtime}
            onValueChange={(runtime) => {
              const meta = LOCAL_RUNTIME_CATALOG.find((r) => r.id === runtime);
              const endpoint =
                meta && DEFAULT_ENDPOINTS.has(config.local.endpoint)
                  ? meta.defaultEndpoint
                  : config.local.endpoint;
              updateLocal({ runtime, endpoint });
            }}
            options={RUNTIME_OPTIONS}
          />
        </div>

        <div className="space-y-3 px-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-secondary">Endpoint URL</span>
              <Input
                aria-label="Local runtime endpoint"
                value={config.local.endpoint}
                onChange={(e) => updateLocal({ endpoint: e.target.value })}
                placeholder="http://127.0.0.1:8081"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-secondary">Models folder</span>
              <Input
                aria-label="Local models folder"
                value={config.local.modelsDir}
                onChange={(e) => updateLocal({ modelsDir: e.target.value })}
                placeholder="~/Models"
              />
            </label>
          </div>

          <div className="space-y-1">
            <span className="block text-xs font-medium text-secondary">Local model</span>
            <Select
              ariaLabel="Local model"
              value={config.local.model}
              onValueChange={(model) => updateLocal({ model })}
              options={modelOptions}
              className="w-full"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-muted">
              <Badge variant={config.local.running ? 'success' : 'neutral'}>
                {config.local.running ? 'Running' : 'Stopped'}
              </Badge>
              <span>
                {LOCAL_RUNTIME_CATALOG.find((r) => r.id === config.local.runtime)?.label} ·{' '}
                {config.local.model}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                const nextRunning = !config.local.running;
                updateLocal({ running: nextRunning });
                showToast({
                  tone: 'neutral',
                  message: nextRunning
                    ? `Local model start requested (${config.local.model})`
                    : `Local model stop requested (${config.local.model})`,
                });
              }}
            >
              {config.local.running ? 'Stop local model' : 'Start local model'}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">Context window</div>
            <p className="text-xs text-muted">Larger windows hold longer job descriptions</p>
          </div>
          <SegmentedControl
            ariaLabel="Context window"
            value={config.local.contextWindow}
            onValueChange={(contextWindow) => updateLocal({ contextWindow })}
            options={CONTEXT_OPTIONS}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="space-y-1">
              <div className="text-sm font-medium text-primary">Idle unload</div>
              <p className="text-xs text-muted">Free RAM on the 16 GB host after idle time</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select
              size="sm"
              ariaLabel="Idle unload"
              value={config.local.idleUnload}
              onValueChange={(idleUnload) => updateLocal({ idleUnload })}
              options={IDLE_UNLOAD_OPTIONS}
            />
            <div className="flex items-center gap-2">
              <span className="text-xs text-secondary">Concurrency</span>
              <SegmentedControl
                ariaLabel="Local concurrency"
                value={config.local.concurrency}
                onValueChange={(concurrency) => updateLocal({ concurrency })}
                options={CONCURRENCY_OPTIONS}
              />
            </div>
          </div>
        </div>

        <div className="px-4 py-4">
          {memoryGb !== null ? (
            <Meter
              value={memoryGb}
              max={16}
              label={`Live host telemetry (${status?.model ?? config.local.model})`}
              valueText={`${memoryGb} / 16 GB · ${liveStateLabel}`}
              tone="accent"
            />
          ) : (
            <div className="flex items-center justify-between text-xs">
              <span className="text-secondary">Live host telemetry</span>
              <span className="font-mono-meta text-muted">
                {status?.configured ? `${status.model} · ${liveStateLabel}` : 'Local model server not configured'}
              </span>
            </div>
          )}
        </div>
      </InsetGroup>
    </div>
  );
}
