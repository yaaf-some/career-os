import { useState } from 'react';
import { useAiStatusQuery } from '@/api/queries';
import {
  Badge,
  InsetGroup,
  PageHeader,
  TabsList,
  TabsPanel,
  TabsRoot,
  TabsTab,
} from '@/components/ui';
import { AI_STATE_LABEL, aiState } from '@/lib/ai';
import { LocalAiSection } from './LocalAiSection';
import { ProvidersTab } from './ProvidersTab';
import { RoutingTab } from './RoutingTab';
import { TuningTab } from './TuningTab';
import {
  LOCAL_RUNTIME_CATALOG,
  SUBSCRIPTION_CATALOG,
  readAiConfig,
  saveAiConfig,
  type AiConfig,
} from './aiConfig';

function statusBadgeVariant(state: ReturnType<typeof aiState> | null) {
  if (state === 'ready') return 'success' as const;
  if (state === 'busy' || state === 'missing') return 'warning' as const;
  if (state === 'offline') return 'danger' as const;
  return 'neutral' as const;
}

/** AI Control Center: subscriptions, local runtimes, per-task routing, tuning and activity. */
export function LocalAiView() {
  const statusQuery = useAiStatusQuery();
  const status = statusQuery.data;
  const [config, setConfig] = useState<AiConfig>(readAiConfig);

  const updateConfig = (next: AiConfig) => {
    setConfig(next);
    saveAiConfig(next);
  };

  const state = status ? aiState(status) : null;
  // The server the app really calls wins over the saved picker, so the label never says Ollama for llama.cpp.
  const runtimeLabel =
    status?.provider === 'llamacpp'
      ? 'llama.cpp'
      : status?.provider === 'ollama'
        ? 'Ollama'
        : (LOCAL_RUNTIME_CATALOG.find((r) => r.id === config.local.runtime)?.label ??
          config.local.runtime);
  const enabledSubscriptions = SUBSCRIPTION_CATALOG.filter(
    (p) => config.subscriptions[p.id].enabled,
  ).length;

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="local-ai-view">
      <div className="space-y-3">
        <PageHeader
          title="AI"
          subtitle="Connected subscriptions, local runtimes, per-task routing and tuning"
        />

        <div className="flex flex-wrap items-center gap-2" data-testid="ai-summary-strip">
          <Badge variant={statusBadgeVariant(state)}>
            {runtimeLabel}: {state ? AI_STATE_LABEL[state] : 'checking…'}
          </Badge>
          <Badge variant={enabledSubscriptions > 0 ? 'brand' : 'neutral'}>
            {enabledSubscriptions > 0
              ? `${enabledSubscriptions} ${enabledSubscriptions === 1 ? 'subscription' : 'subscriptions'} enabled`
              : 'Local only'}
          </Badge>
          <Badge variant="neutral">
            {config.backgroundLocalOnly ? 'Overnight: local only' : 'Overnight: hybrid'}
          </Badge>
          {status ? (
            <Badge variant="neutral">
              {status.last24h.calls} {status.last24h.calls === 1 ? 'call' : 'calls'} · 24 h
            </Badge>
          ) : null}
        </div>

        <p className="text-xs text-muted">
          Live runtime metrics, standing instructions and rescoring talk to Career OS now.
          Subscription bridges, local engine start/stop and per-task routing save on this device
          until the AI backend is wired.
        </p>
      </div>

      <div id="ai-tabs" className="scroll-mt-4">
        <TabsRoot defaultValue="providers" className="space-y-5">
          <TabsList>
            <TabsTab value="providers">Providers</TabsTab>
            <TabsTab value="routing">Routing</TabsTab>
            <TabsTab value="tuning">Tuning</TabsTab>
            <TabsTab value="activity">Activity</TabsTab>
          </TabsList>

          <TabsPanel value="providers" id="ai-providers" className="scroll-mt-4">
            <ProvidersTab config={config} onChange={updateConfig} status={status} />
          </TabsPanel>

          <TabsPanel value="routing">
            <RoutingTab config={config} onChange={updateConfig} />
          </TabsPanel>

          <TabsPanel value="tuning">
            <TuningTab config={config} onChange={updateConfig} />
          </TabsPanel>

          <TabsPanel value="activity" id="ai-runtime" className="scroll-mt-4 space-y-6">
            <LocalAiSection />
            <InsetGroup label="Benchmarks and comparison scoreboard" trailing="Upcoming">
              <p className="px-4 py-4 text-sm text-secondary">
                Per-task golden-set scores, grounding hold rates and local-vs-subscription
                comparisons will appear here once the AI backend and benchmark runner are wired.
              </p>
            </InsetGroup>
          </TabsPanel>
        </TabsRoot>
      </div>
    </div>
  );
}
