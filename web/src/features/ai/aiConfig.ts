export type SubscriptionProviderId = 'claude' | 'codex' | 'antigravity';
export type LocalRuntimeId = 'llama-cpp' | 'ollama' | 'mlx';
export type RouteTargetId = 'local' | SubscriptionProviderId;
export type FallbackTargetId = 'queue' | RouteTargetId;
export type AiTaskId = 'extract' | 'score' | 'discover' | 'evaluate' | 'tailor' | 'scout';
export type ContextWindowSize = '4k' | '8k' | '16k' | '32k';
export type IdleUnloadWindow = '5m' | '15m' | '30m' | 'never';
export type LocalConcurrency = '1' | '2';
export type BusyPolicy = 'queue' | 'fallback' | 'fail-fast';
export type GroundingMode = 'strict' | 'warn' | 'off';
export type LocalToolAccess = 'none' | 'bounded';

export interface SubscriptionEntry {
  enabled: boolean;
  model: string;
  status: 'connected' | 'not_connected';
}

export interface LocalRuntimeConfig {
  runtime: LocalRuntimeId;
  endpoint: string;
  modelsDir: string;
  model: string;
  running: boolean;
  contextWindow: ContextWindowSize;
  idleUnload: IdleUnloadWindow;
  concurrency: LocalConcurrency;
}

export interface TaskRouteConfig {
  primary: RouteTargetId;
  fallback: FallbackTargetId;
}

export interface AiConfig {
  subscriptions: Record<SubscriptionProviderId, SubscriptionEntry>;
  backgroundLocalOnly: boolean;
  local: LocalRuntimeConfig;
  routing: Record<AiTaskId, TaskRouteConfig>;
  busyPolicy: BusyPolicy;
  cacheEnabled: boolean;
  groundingMode: GroundingMode;
  localToolAccess: LocalToolAccess;
}

export interface SubscriptionMeta {
  id: SubscriptionProviderId;
  name: string;
  subtitle: string;
  models: readonly { value: string; label: string }[];
}

export const SUBSCRIPTION_CATALOG: readonly SubscriptionMeta[] = [
  {
    id: 'claude',
    name: 'Claude',
    subtitle: 'Claude Code / Pro & Max subscription bridge',
    models: [
      { value: 'Claude Sonnet', label: 'Claude Sonnet' },
      { value: 'Claude Opus', label: 'Claude Opus' },
      { value: 'Claude Haiku', label: 'Claude Haiku' },
    ],
  },
  {
    id: 'codex',
    name: 'ChatGPT / Codex',
    subtitle: 'Codex CLI / Plus & Pro subscription bridge',
    models: [
      { value: 'GPT-5.4', label: 'GPT-5.4' },
      { value: 'GPT-5.3 Codex', label: 'GPT-5.3 Codex' },
      { value: 'o4-mini', label: 'o4-mini' },
    ],
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    subtitle: 'Gemini subscription bridge',
    models: [
      { value: 'Gemini 4 Neon', label: 'Gemini 4 Neon' },
      { value: 'Gemini 4 Pro', label: 'Gemini 4 Pro' },
      { value: 'Gemini 4 Hydrogen', label: 'Gemini 4 Hydrogen' },
    ],
  },
];

export interface LocalRuntimeMeta {
  id: LocalRuntimeId;
  label: string;
  defaultEndpoint: string;
}

export const LOCAL_RUNTIME_CATALOG: readonly LocalRuntimeMeta[] = [
  { id: 'llama-cpp', label: 'llama.cpp', defaultEndpoint: 'http://127.0.0.1:8081' },
  { id: 'ollama', label: 'Ollama', defaultEndpoint: 'http://127.0.0.1:11434' },
  { id: 'mlx', label: 'MLX', defaultEndpoint: 'http://127.0.0.1:8082' },
];

export const LOCAL_MODELS: readonly { value: string; label: string }[] = [
  { value: 'qwen3.5:9b', label: 'qwen3.5:9b' },
  { value: 'gemma4:12b-nvfp4', label: 'gemma4:12b-nvfp4' },
  { value: 'granite-4.1:8b', label: 'granite-4.1:8b' },
  { value: 'llama-3.3:8b', label: 'llama-3.3:8b' },
];

export interface AiTaskMeta {
  id: AiTaskId;
  label: string;
  description: string;
  workload: 'Background' | 'Interactive';
}

export const AI_TASK_CATALOG: readonly AiTaskMeta[] = [
  {
    id: 'extract',
    label: 'JD extraction',
    description: 'Pull quoted requirements, pay and location from raw job postings.',
    workload: 'Background',
  },
  {
    id: 'score',
    label: 'First-pass fit',
    description: 'Score queued jobs against your role, level and logistics targets.',
    workload: 'Background',
  },
  {
    id: 'discover',
    label: 'Discovery & alerts',
    description: 'Plan board searches and parse job-alert emails overnight.',
    workload: 'Background',
  },
  {
    id: 'evaluate',
    label: 'Deep evaluation',
    description: 'Write strength, gap and interview prep notes for a selected job.',
    workload: 'Interactive',
  },
  {
    id: 'tailor',
    label: 'Resume & cover letter',
    description: 'Draft grounded CV bullets and outreach letters citing your profile.',
    workload: 'Interactive',
  },
  {
    id: 'scout',
    label: 'Company scout',
    description: 'Gather cited engineering, filing and hiring signals on a company.',
    workload: 'Interactive',
  },
];

export const ROUTE_TARGET_OPTIONS: readonly { value: RouteTargetId; label: string }[] = [
  { value: 'local', label: 'Local model' },
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'ChatGPT / Codex' },
  { value: 'antigravity', label: 'Antigravity' },
];

export const FALLBACK_TARGET_OPTIONS: readonly { value: FallbackTargetId; label: string }[] = [
  { value: 'queue', label: 'Wait in queue' },
  { value: 'local', label: 'Local model' },
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'ChatGPT / Codex' },
  { value: 'antigravity', label: 'Antigravity' },
];

export const AI_CONFIG_KEY = 'career-os-ai-config';

export const DEFAULT_AI_CONFIG: AiConfig = {
  subscriptions: {
    claude: { enabled: true, model: 'Claude Sonnet', status: 'connected' },
    codex: { enabled: false, model: 'GPT-5.4', status: 'not_connected' },
    antigravity: { enabled: true, model: 'Gemini 4 Neon', status: 'connected' },
  },
  backgroundLocalOnly: true,
  local: {
    runtime: 'ollama',
    endpoint: 'http://127.0.0.1:11434',
    modelsDir: '~/Models',
    model: 'qwen3.5:9b',
    running: true,
    contextWindow: '8k',
    idleUnload: '5m',
    concurrency: '1',
  },
  routing: {
    extract: { primary: 'local', fallback: 'queue' },
    score: { primary: 'local', fallback: 'queue' },
    discover: { primary: 'local', fallback: 'queue' },
    evaluate: { primary: 'claude', fallback: 'local' },
    tailor: { primary: 'claude', fallback: 'local' },
    scout: { primary: 'antigravity', fallback: 'local' },
  },
  busyPolicy: 'queue',
  cacheEnabled: true,
  groundingMode: 'strict',
  localToolAccess: 'bounded',
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const VALID_RUNTIMES = new Set<string>(['llama-cpp', 'ollama', 'mlx']);
const VALID_TARGETS = new Set<string>(['local', 'claude', 'codex', 'antigravity']);
const VALID_FALLBACKS = new Set<string>(['queue', 'local', 'claude', 'codex', 'antigravity']);
const VALID_CONTEXTS = new Set<string>(['4k', '8k', '16k', '32k']);
const VALID_UNLOADS = new Set<string>(['5m', '15m', '30m', 'never']);
const VALID_CONCURRENCY = new Set<string>(['1', '2']);
const VALID_BUSY = new Set<string>(['queue', 'fallback', 'fail-fast']);
const VALID_GROUNDING = new Set<string>(['strict', 'warn', 'off']);
const VALID_TOOLS = new Set<string>(['none', 'bounded']);

function mergeSubscription(
  id: SubscriptionProviderId,
  raw: unknown,
): SubscriptionEntry {
  const def = DEFAULT_AI_CONFIG.subscriptions[id];
  if (!isObject(raw)) return { ...def };
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : def.enabled,
    model: typeof raw.model === 'string' && raw.model.trim() ? raw.model : def.model,
    status:
      raw.status === 'connected' || raw.status === 'not_connected' ? raw.status : def.status,
  };
}

function mergeTaskRoute(id: AiTaskId, raw: unknown): TaskRouteConfig {
  const def = DEFAULT_AI_CONFIG.routing[id];
  if (!isObject(raw)) return { ...def };
  return {
    primary:
      typeof raw.primary === 'string' && VALID_TARGETS.has(raw.primary)
        ? (raw.primary as RouteTargetId)
        : def.primary,
    fallback:
      typeof raw.fallback === 'string' && VALID_FALLBACKS.has(raw.fallback)
        ? (raw.fallback as FallbackTargetId)
        : def.fallback,
  };
}

export function readAiConfig(): AiConfig {
  try {
    const rawText = window.localStorage.getItem(AI_CONFIG_KEY);
    if (!rawText) return structuredClone(DEFAULT_AI_CONFIG);
    const raw = JSON.parse(rawText);
    if (!isObject(raw)) return structuredClone(DEFAULT_AI_CONFIG);

    const subs = isObject(raw.subscriptions) ? raw.subscriptions : {};
    const localRaw = isObject(raw.local) ? raw.local : {};
    const routingRaw = isObject(raw.routing) ? raw.routing : {};

    return {
      subscriptions: {
        claude: mergeSubscription('claude', subs.claude),
        codex: mergeSubscription('codex', subs.codex),
        antigravity: mergeSubscription('antigravity', subs.antigravity),
      },
      backgroundLocalOnly:
        typeof raw.backgroundLocalOnly === 'boolean'
          ? raw.backgroundLocalOnly
          : DEFAULT_AI_CONFIG.backgroundLocalOnly,
      local: {
        runtime:
          typeof localRaw.runtime === 'string' && VALID_RUNTIMES.has(localRaw.runtime)
            ? (localRaw.runtime as LocalRuntimeId)
            : DEFAULT_AI_CONFIG.local.runtime,
        endpoint:
          typeof localRaw.endpoint === 'string' && localRaw.endpoint.trim()
            ? localRaw.endpoint
            : DEFAULT_AI_CONFIG.local.endpoint,
        modelsDir:
          typeof localRaw.modelsDir === 'string' && localRaw.modelsDir.trim()
            ? localRaw.modelsDir
            : DEFAULT_AI_CONFIG.local.modelsDir,
        model:
          typeof localRaw.model === 'string' && localRaw.model.trim()
            ? localRaw.model
            : DEFAULT_AI_CONFIG.local.model,
        running:
          typeof localRaw.running === 'boolean'
            ? localRaw.running
            : DEFAULT_AI_CONFIG.local.running,
        contextWindow:
          typeof localRaw.contextWindow === 'string' && VALID_CONTEXTS.has(localRaw.contextWindow)
            ? (localRaw.contextWindow as ContextWindowSize)
            : DEFAULT_AI_CONFIG.local.contextWindow,
        idleUnload:
          typeof localRaw.idleUnload === 'string' && VALID_UNLOADS.has(localRaw.idleUnload)
            ? (localRaw.idleUnload as IdleUnloadWindow)
            : DEFAULT_AI_CONFIG.local.idleUnload,
        concurrency:
          typeof localRaw.concurrency === 'string' && VALID_CONCURRENCY.has(localRaw.concurrency)
            ? (localRaw.concurrency as LocalConcurrency)
            : DEFAULT_AI_CONFIG.local.concurrency,
      },
      routing: {
        extract: mergeTaskRoute('extract', routingRaw.extract),
        score: mergeTaskRoute('score', routingRaw.score),
        discover: mergeTaskRoute('discover', routingRaw.discover),
        evaluate: mergeTaskRoute('evaluate', routingRaw.evaluate),
        tailor: mergeTaskRoute('tailor', routingRaw.tailor),
        scout: mergeTaskRoute('scout', routingRaw.scout),
      },
      busyPolicy:
        typeof raw.busyPolicy === 'string' && VALID_BUSY.has(raw.busyPolicy)
          ? (raw.busyPolicy as BusyPolicy)
          : DEFAULT_AI_CONFIG.busyPolicy,
      cacheEnabled:
        typeof raw.cacheEnabled === 'boolean' ? raw.cacheEnabled : DEFAULT_AI_CONFIG.cacheEnabled,
      groundingMode:
        typeof raw.groundingMode === 'string' && VALID_GROUNDING.has(raw.groundingMode)
          ? (raw.groundingMode as GroundingMode)
          : DEFAULT_AI_CONFIG.groundingMode,
      localToolAccess:
        typeof raw.localToolAccess === 'string' && VALID_TOOLS.has(raw.localToolAccess)
          ? (raw.localToolAccess as LocalToolAccess)
          : DEFAULT_AI_CONFIG.localToolAccess,
    };
  } catch {
    return structuredClone(DEFAULT_AI_CONFIG);
  }
}

export function saveAiConfig(next: AiConfig): void {
  try {
    window.localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function resetAiConfig(): AiConfig {
  const fresh = structuredClone(DEFAULT_AI_CONFIG);
  saveAiConfig(fresh);
  return fresh;
}
