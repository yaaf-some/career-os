export type TriageStatus = 'pending' | 'shortlisted' | 'skipped' | 'rejected';

export type PipelineStage =
  | 'saved'
  | 'applied'
  | 'screen'
  | 'interview'
  | 'offer'
  | 'archived';

export type MailThreadStatus = 'none' | 'awaiting_reply' | 'reply_received' | 'draft_ready';

export interface HealthResponse {
  ok: boolean;
  service: string;
  version: string;
  demoMode?: boolean;
}

/** This user's AI calls over the last 24 hours. */
export interface AiActivity {
  calls: number;
  /** Calls that ended invalid, truncated or in an error. */
  failures: number;
  cacheHits: number;
  /** Calls put off because the model was down or busy. */
  queued: number;
  medianLatencyMs: number | null;
}

/** Mirrors the API's `AiStatusResponse` (`GET /api/ai/status`). */
export interface AiStatusResponse {
  /** False when no local model is set up. */
  configured: boolean;
  reachable: boolean;
  /** `ollama`, `llamacpp`, `mock` or `disabled`. */
  provider: string;
  /** The local server's address as saved in the app or set in `.env`; null when AI is off. */
  server: string | null;
  model: string;
  modelPresent: boolean;
  modelLoaded: boolean;
  memoryBytes: number | null;
  busy: boolean;
  numCtx: number;
  /** The prompt file each task uses, e.g. `tailor/v1`. */
  promptVersions: string[];
  last24h: AiActivity;
}

export interface AiSettingsResponse {
  /** `llamacpp` or `ollama`. */
  provider: string;
  /** The server address; null when no server is set anywhere. */
  baseUrl: string | null;
  model: string;
  /** `saved` when the owner saved it in the app, `env` for `.env` values. */
  source: 'saved' | 'env';
  /** False when no server is set: AI routes answer 503. */
  configured: boolean;
}

export interface AiSettingsBody {
  provider: string;
  baseUrl: string;
  model: string;
}

/** The Anthropic opt-in (ADR-016). The key is never returned, only whether one is set. */
export interface AnthropicSettingsResponse {
  /** `anthropic` when the user chose it, else `local`. */
  provider: 'local' | 'anthropic';
  /** True when the next AI call really goes to Anthropic. */
  inUse: boolean;
  model: string | null;
  allowedModels: string[];
  keySet: boolean;
  /** When the user last confirmed the warning, if they did. */
  confirmedAt: string | null;
  /** Exactly what is sent to Anthropic. */
  sent: string[];
}

export interface AnthropicSettingsBody {
  provider: 'local' | 'anthropic';
  model?: string;
  apiKey?: string;
  confirm?: boolean;
}

/** Result of testing a server. Nothing is saved by a test. */
export interface ConnectionReport {
  reachable: boolean;
  modelListed: boolean;
  models: string[];
  message: string;
}

export interface ScoreBreakdown {
  roleStack: number;
  levelReachability: number;
  vibeCulture: number;
  logisticsComp: number;
}

export interface JobSummary {
  id: string;
  title: string;
  company: string;
  location: string;
  remotePolicy: string;
  compensation: string | null;
  source: string;
  url: string;
  triageStatus: TriageStatus;
  stage: PipelineStage;
  /** False until the job has an application (saved or later). */
  inPipeline: boolean;
  tags: string[];
  postedAt: string | null;
  archivedAt: string | null;
  /** 0–100; null until fast triage scoring has run. */
  matchScore: number | null;
  /** Null for legacy scored rows without a 4-dimension breakdown. */
  scoreBreakdown: ScoreBreakdown | null;
  /** Set when a hard dealbreaker triggered during triage scoring. */
  dealbreakerReason?: string | null;
  matchSummary: string;
  hasDescription: boolean;
  /** Cleaned posting text. Untrusted: render it as text only. */
  descriptionText?: string;
  hasDeepEval: boolean;
  mailStatus: MailThreadStatus;
  nextFollowUpAt: string | null;
  discoveredAt: string;
}

export interface EvalBlock {
  block: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
  title: string;
  rating: string;
  summary: string;
  highlights: string[];
}

export interface TailorEvidenceBullet {
  id: string;
  sourceFile: string;
  section: string;
  text: string;
  relevanceNote: string;
}

export interface TailorArtifacts {
  tailorRunId?: string | null;
  resumeTitle?: string | null;
  coverLetterTitle?: string | null;
  hasResumeEdits?: boolean;
  hasCoverLetterEdits?: boolean;
  generatedAt: string | null;
  updatedAt?: string | null;
  groundedBullets: TailorEvidenceBullet[];
}

export interface MailDraft {
  id: string;
  to: string;
  subject: string;
  body: string;
  confirmed: boolean;
  updatedAt: string;
}

export interface CalendarReminder {
  id: string;
  title: string;
  startsAt: string;
  endsAt?: string;
  notes: string;
  location?: string | null;
  /** Live API only. */
  kind?: 'followup' | 'prep' | 'interview';
  source?: 'caldav' | 'gcal' | string;
  syncState?: 'synced' | 'pending_push' | 'pending_delete' | string;
  htmlLink?: string | null;
}

/** A mail thread linked to the job's application (live API only). */
export interface MailThreadSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  snippet: string;
  needsReply: boolean;
  lastMessageAt: string | null;
  linkSource: 'auto' | 'manual';
}

export interface JobDetail extends JobSummary {
  descriptionText: string;
  requirements: string[];
  deepEval: {
    overallVerdict: string;
    confidence: string | null;
    evaluatedAt: string;
    /** Host CLI and model that ran the evaluation (live API only). */
    provider?: string | null;
    model?: string;
    blocks: EvalBlock[];
  } | null;
  tailor: TailorArtifacts;
  mailDraft: MailDraft | null;
  calendarReminders: CalendarReminder[];
  mailThreads: MailThreadSummary[];
}

export interface TodayReplyItem {
  jobId: string;
  company: string;
  role: string;
  sender: string;
  snippet: string;
  receivedAt: string;
}

export interface TodayAgendaItem {
  id: string;
  jobId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  location: string | null;
  locationOrLink: string;
}

export interface TodayFollowUpItem {
  jobId: string;
  company: string;
  role: string;
  dueAt: string;
  overdue: boolean;
  stage: PipelineStage;
}

export interface TodayResponse {
  dateLabel: string;
  unreadReplies: TodayReplyItem[];
  agenda: TodayAgendaItem[];
  followUpsDue: TodayFollowUpItem[];
  topMatches: JobSummary[];
}

export interface JobsListResponse {
  jobs: JobSummary[];
  total: number;
}

export interface TriageActionRequest {
  action: 'shortlist' | 'skip' | 'reject' | 'restore';
  reason?: string;
}

export interface QuickAddJobRequest {
  url: string;
  title?: string;
  company?: string;
  location?: string;
  /** Pasted posting text, at most 20,000 characters. */
  description?: string;
}

/** The added job, or the one that already had this URL. */
export type QuickAddResult = JobSummary & {
  duplicate?: boolean;
  descriptionResult?: 'saved' | 'kept_existing' | null;
};

export interface TailorResponse {
  jobId: string;
  tailor: TailorArtifacts;
}

export interface TrackerEntry {
  jobId: string;
  company: string;
  title: string;
  stage: PipelineStage;
  matchScore: number | null;
  mailStatus: MailThreadStatus;
  threadSubject: string | null;
  lastActivityAt: string;
  nextFollowUpAt: string | null;
  notes: string;
}

export interface TrackerResponse {
  entries: TrackerEntry[];
}

export interface UpdateTrackerRequest {
  jobId: string;
  stage?: PipelineStage;
  nextFollowUpAt?: string | null;
  notes?: string;
}

/** One background sync run (`GET /api/sync-runs`). */
export interface SyncRun {
  id: string;
  runType: string;
  status: 'running' | 'succeeded' | 'partial' | 'failed';
  itemsFetched: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface JobSource {
  id: string;
  name: string;
  kind: 'greenhouse' | 'ashby' | 'lever' | 'reddit' | 'custom';
  boardUrl: string;
  enabled: boolean;
  lastScannedAt: string | null;
  matchedCount: number;
  /** Last scan error for this source (live API only). */
  lastError?: string | null;
}

export interface FilteredAuditEntry {
  id: string;
  title: string;
  company: string;
  sourceName: string;
  rule: string;
  reason: string;
  filteredAt: string;
}

export interface SourcesResponse {
  sources: JobSource[];
  filteredAudit: FilteredAuditEntry[];
}

export interface CreateSourceRequest {
  name: string;
  kind: JobSource['kind'];
  boardUrl: string;
}

export interface ScanSourcesResponse {
  scannedSources: number;
  newMatches: number;
  filteredOut: number;
  ranAt: string;
}

export interface SettingsState {
  homeLocationArea: string;
  defaultTravelMode: 'drive' | 'transit';
  mapsConfigured?: boolean;
}

export interface UpdateSettingsRequest {
  homeLocationArea?: string;
  defaultTravelMode?: 'drive' | 'transit';
}

export interface CommuteInfo {
  isRemote: boolean;
  configured: boolean;
  originArea: string | null;
  destinationQuery: string | null;
  resolvedAddress: string | null;
  distanceMiles: number | null;
  durationMinutes: number | null;
  travelMode: string;
  estimateSource: 'routes_api' | 'places_haversine' | 'remote' | 'unconfigured' | string | null;
  cached: boolean;
  mapsUrl: string | null;
}

export interface CommutePreviewRequest {
  originArea?: string;
  destination: string;
  travelMode?: 'drive' | 'transit';
}

export interface ScoringWeights {
  role_stack: number;
  level_reachability: number;
  vibe_culture: number;
  logistics_comp: number;
}

export interface ProfileFileStatus {
  name: string;
  path: string;
  status: string;
  updatedAt: string | null;
  useIn: string[];
}

export interface ProfileTargetingSummary {
  primaryRoles: string[];
  secondaryRoles: string[];
  levelLabel: string | null;
  maxYoe: number | null;
  weights: ScoringWeights;
  dealbreakerCount: number;
  boostCount: number;
}

export interface ProjectDocSummary {
  slug: string;
  title: string;
  path: string;
  status: string;
  wip: boolean;
  digested: boolean;
  updatedAt: string | null;
}

export interface ProfileStatusResponse {
  loaded: boolean;
  dataDir: string;
  docs_writable: boolean;
  docs_writable_reason?: string | null;
  files: ProfileFileStatus[];
  targeting: ProfileTargetingSummary | null;
  projectDocs: ProjectDocSummary[];
  warnings: string[];
}

export interface RescoreRequest {
  includeSkipped?: boolean;
  scoreLimit?: number;
}

export interface RescoreResponse {
  resetCount: number;
  scored: number;
  provider: string | null;
  model: string | null;
}

export interface CaldavSyncRun {
  id: string;
  status: 'running' | 'succeeded' | 'partial' | 'failed';
  eventsPushed: number;
  eventsPulled: number;
  eventsPruned: number;
  todosPushed: number;
  todosPulled: number;
  todosCompleted: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface CaldavStatusResponse {
  configured: boolean;
  eventsCollection: string;
  todosCollection: string;
  publicUrl: string | null;
  syncIntervalMinutes: number;
  pendingPushCount: number;
  problems: string[];
  lastRun: CaldavSyncRun | null;
}
