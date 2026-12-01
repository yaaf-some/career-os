import { Badge, InsetGroup, SegmentedControl, Select, Switch } from '@/components/ui';
import {
  AI_TASK_CATALOG,
  FALLBACK_TARGET_OPTIONS,
  ROUTE_TARGET_OPTIONS,
  type AiConfig,
  type AiTaskId,
  type BusyPolicy,
  type TaskRouteConfig,
} from './aiConfig';

const BUSY_POLICY_OPTIONS: readonly { value: BusyPolicy; label: string }[] = [
  { value: 'queue', label: 'Wait in queue' },
  { value: 'fallback', label: 'Use fallback' },
  { value: 'fail-fast', label: 'Fail fast' },
];

export function RoutingTab({
  config,
  onChange,
}: {
  config: AiConfig;
  onChange: (next: AiConfig) => void;
}) {
  const updateTask = (id: AiTaskId, patch: Partial<TaskRouteConfig>) => {
    onChange({
      ...config,
      routing: {
        ...config.routing,
        [id]: { ...config.routing[id], ...patch },
      },
    });
  };

  return (
    <div className="space-y-6" data-testid="ai-routing-tab">
      <InsetGroup label="Per-task routing" trailing="Primary & fallback">
        {AI_TASK_CATALOG.map((task) => {
          const rule = config.routing[task.id];
          const guardedByBackground =
            config.backgroundLocalOnly &&
            task.workload === 'Background' &&
            rule.primary !== 'local';

          return (
            <div
              key={task.id}
              data-testid={`ai-route-${task.id}`}
              className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-primary">{task.label}</span>
                  <Badge variant={task.workload === 'Background' ? 'neutral' : 'brand'}>
                    {task.workload}
                  </Badge>
                </div>
                <p className="text-xs text-muted">{task.description}</p>
                {guardedByBackground ? (
                  <p className="text-xs text-warn">
                    Overnight guard is on — batch runs will stay on the local model.
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  size="sm"
                  ariaLabel={`${task.label} primary provider`}
                  value={rule.primary}
                  onValueChange={(primary) => updateTask(task.id, { primary })}
                  options={ROUTE_TARGET_OPTIONS}
                />
                <Select
                  size="sm"
                  ariaLabel={`${task.label} fallback`}
                  value={rule.fallback}
                  onValueChange={(fallback) => updateTask(task.id, { fallback })}
                  options={FALLBACK_TARGET_OPTIONS}
                />
              </div>
            </div>
          );
        })}
      </InsetGroup>

      <InsetGroup label="Busy and cache behavior">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">When a provider is busy or offline</div>
            <p className="text-xs text-muted">
              Decides whether interactive actions wait, switch to fallback, or error immediately
            </p>
          </div>
          <SegmentedControl
            ariaLabel="Busy provider policy"
            value={config.busyPolicy}
            onValueChange={(busyPolicy) => onChange({ ...config, busyPolicy })}
            options={BUSY_POLICY_OPTIONS}
          />
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-4">
          <div>
            <div className="text-sm font-medium text-primary">Cache deterministic tasks</div>
            <p className="text-xs text-muted">
              Reuse recent extraction, scoring and digest outputs for unchanged postings.
            </p>
          </div>
          <Switch
            ariaLabel="Cache deterministic tasks"
            checked={config.cacheEnabled}
            onCheckedChange={(cacheEnabled) => onChange({ ...config, cacheEnabled })}
          />
        </div>
      </InsetGroup>
    </div>
  );
}
