export type SourceClient = "codex" | "claude" | "cursor" | "copilot" | "opencode" | "gemini-cli" | "antigravity" | "unknown";
export type TokenAggregationMethod = "final_snapshot" | "delta_sum" | "direct_usage" | "estimated" | "unknown";
export type TokenConfidence = "high" | "medium" | "low";
export type CommandIssueClassification = "blocking_failure" | "warning" | "harmless_nonzero" | "exploratory_miss" | "unknown";
export type CommandIssueSeverity = "critical" | "warning" | "info" | "ignored" | "none";
export type CommandIssueImpact = "high" | "medium" | "low" | "none";
export type CommandCategory = "build" | "test" | "lint" | "typecheck" | "install" | "deploy" | "git" | "search" | "filesystem" | "package_manager" | "dev_server" | "database" | "auth_env" | "unknown";

export interface CommandIssueSample {
  command: string;
  category: CommandCategory;
  classification: CommandIssueClassification;
  severity: CommandIssueSeverity;
  impact: CommandIssueImpact;
  reason: string;
}

export interface PromptTimelineItem {
  role: "user" | "assistant";
  text: string;
  timestamp?: string | undefined;
}

export interface SessionIdentity {
  id: string;
  sourceClient: SourceClient;
  sourceApp: string;
  sourceAppRaw: string | undefined;
  sourcePath: string;
  repoRoot: string;
  worktreeRoot?: string | undefined;
  repoName: string;
  cwd: string;
  gitRemoteUrl: string | undefined;
  gitBranch: string | undefined;
  title: string | undefined;
  startedAt: string | undefined;
  endedAt: string | undefined;
  model: string | undefined;
  provider: string | undefined;
  codexHome?: string | undefined;
  durationMs?: number | undefined;
  rawEventCount?: number | undefined;
  parseStatus?: "ok" | "partial" | "failed" | undefined;
  parseErrors?: string[] | undefined;
  detectedSurface?: "terminal_cli" | "vscode_extension" | "local_agent" | "codex_exec" | "codex_app_cloud" | "unknown" | undefined;
  surfaceConfidence?: "high" | "medium" | "low" | undefined;
  surfaceReason?: string | undefined;
  promptTimeline?: PromptTimelineItem[] | undefined;
  sessionOutcome?: "completed" | "partial" | "failed" | "research_only" | "no_code_change" | "setup_debugging" | "unknown" | undefined;
  serviceTier?: string | undefined;
  serviceTierSource?: "session_usage" | "current_config" | undefined;
  serviceTierConfidence?: "high" | "medium" | "low" | undefined;
  serviceTierDetail?: string | undefined;
  sourceMetadata?: Record<string, unknown> | undefined;
}

export interface SessionModelUsage {
  /** Model recorded for this slice of the session. Sessions that switch models have one entry per active model. */
  model: string | undefined;
  requestCount: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens: number;
  cacheCreationInputTokens5m?: number | undefined;
  cacheCreationInputTokens1h?: number | undefined;
  cacheCreationInputTokens30m?: number | undefined;
  cacheCreationInputTokens12h?: number | undefined;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  /** API-equivalent known subtotal for just this slice; undefined when no contributing request is priced. */
  estimatedCostUsd: number | undefined;
  /** Tokens in this slice that estimatedCostUsd leaves out; set only when greater than 0. */
  unpricedTokens?: number | undefined;
  /** Separate providers with requests in unpricedTokens, also when hosted APIs ran the same model. */
  unpricedProviders?: string[] | undefined;
  /** Separate providers with requests that cost more than $0, also when hosted APIs ran the same model. */
  pricedProviders?: string[] | undefined;
  /** Provider behind the whole slice, only when it is separate from the hosted APIs (see separateProvider). */
  provider?: string | undefined;
}

/** One priced request (or the smallest unit a source can attribute to a single model and time). */
export interface ToolSignals {
  opaqueCalls: number;
  reads: string[];
  commands: string[];
  large: number;
  compactions: number;
  errors: number;
  effort?: string;
}
export interface PricingRequest {
  effort?: string | undefined;
  ordinal?: number | undefined;
  signals?: ToolSignals | undefined;
  retry?: boolean;
  /** Several requests in one total: priced like a request, never counted as one. */
  aggregate?: boolean | undefined;
  model: string | undefined;
  /** Total input tokens, including cached reads and cache writes (cached tokens are a subset, never additive). */
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  /** Recorded total, set only when the source gave no input/output split. The request counts in tokens but cannot be priced. */
  totalTokens?: number | undefined;
  cacheCreationInputTokens?: number | undefined;
  cacheCreationInputTokens5m?: number | undefined;
  cacheCreationInputTokens1h?: number | undefined;
  cacheCreationInputTokens30m?: number | undefined;
  cacheCreationInputTokens12h?: number | undefined;
  /** Whole-request prompt size used for long-context thresholds, when it differs from inputTokens. */
  requestInputTokens?: number | undefined;
  timestamp?: string | undefined;
  sourceClient?: SourceClient | undefined;
  /** Provider ID the source recorded for this request (OpenCode `providerID`, Codex `model_provider`), only when the model ID was not routed. */
  provider?: string | undefined;
}

type RequestTokens = Pick<PricingRequest, "inputTokens" | "outputTokens" | "reasoningTokens" | "totalTokens">;

export function hasTokenSplit(request: RequestTokens): boolean {
  return request.inputTokens + request.outputTokens + request.reasoningTokens > 0;
}

/** Tokens a request adds to totals: its split, or the recorded total when there is no split. */
export function requestTokens(request: RequestTokens): number {
  return request.inputTokens + request.outputTokens + request.reasoningTokens || (request.totalTokens ?? 0);
}

/**
 * Exact model IDs that OpenCode's own provider (`opencode`, OpenCode Zen) lists at $0 for input, cache reads and output.
 * Free only for OpenCode requests served by that provider; the same ID elsewhere keeps normal pricing. No prefix,
 * suffix or family matching. docs/opencode-free-models.json is the reviewed, sourced copy.
 */
export const OPENCODE_FREE_MODELS: readonly string[] = [
  "big-pickle",
  "beam-free",
  "deepseek-v4.1-flash-free",
  "flint-40b-free",
  "glm-5.3-flash-free",
  "mimo-v2.6-flash-free",
  "muse-ember-1.1-free",
  "nemotron-3-ultra-free",
  "nemotron-3.5-lightning-free",
  "nemotron-3.5-super-vl-free",
];

export function isOpenCodeFreeRequest(request: Pick<PricingRequest, "sourceClient" | "provider" | "model">): boolean {
  return request.sourceClient === "opencode" && request.provider === "opencode" && request.model !== undefined && OPENCODE_FREE_MODELS.includes(request.model);
}

export interface TokenAggregation {
  /** Total input tokens reported for the session, including cached/read and cache-write input when the source reports those separately. */
  inputTokens: number;
  /** Input tokens served from cache. This is a subset of inputTokens when known. */
  cachedInputTokens: number;
  /** Input tokens written to cache. This is a subset of inputTokens when known. */
  cacheCreationInputTokens?: number | undefined;
  /** Input tokens written to Anthropic's 5-minute cache, when the source exposes the TTL split. */
  cacheCreationInputTokens5m?: number | undefined;
  /** Input tokens written to Anthropic's 1-hour cache, when the source exposes the TTL split. */
  cacheCreationInputTokens1h?: number | undefined;
  /** Input tokens written to OpenAI's 30-minute cache, when the source exposes the TTL split. */
  cacheCreationInputTokens30m?: number | undefined;
  /** Input tokens written to OpenAI's 12-hour cache, when the source exposes the TTL split. */
  cacheCreationInputTokens12h?: number | undefined;
  /** Per-model token and cost slices when the source exposes request-level model attribution. */
  modelUsage?: SessionModelUsage[] | undefined;
  /**
   * Normalized per-request usage kept in memory for local repricing (what-if simulator, historical pricing,
   * cache insights, weekly drivers). Sources fill this when they can attribute usage to individual requests.
   * The server strips it from API responses.
   */
  pricingRequests?: PricingRequest[] | undefined;
  outputTokens: number;
  reasoningTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  tokenAggregationMethod: TokenAggregationMethod;
  tokenConfidence: TokenConfidence;
  tokenSnapshotCount: number;
  /** Known subtotal: requests without a usable rate are left out. Undefined when nothing could be priced. */
  estimatedCostUsd: number | undefined;
  /** Tokens in requests that estimatedCostUsd leaves out; set only when greater than 0. */
  unpricedTokens?: number | undefined;
  messageCount: number;
  rawTokenTotal: number | undefined;
  warnings: string[];
}

export interface AgentFrictionSignals {
  userPromptCount: number;
  assistantMessageCount: number;
  toolCallCount: number;
  shellCommandCount: number;
  failedToolCallCount: number;
  nonZeroCommandEvents: number;
  importantCommandFailures: number;
  harmlessNonZeroEvents: number;
  exploratoryMisses: number;
  repeatedFailureClusters: number;
  commandIssueSeverity: CommandIssueSeverity;
  commandIssueImpact: CommandIssueImpact;
  topFailureType: CommandCategory | CommandIssueClassification | undefined;
  commandIssueSamples: CommandIssueSample[];
  fileReadCount: number;
  fileEditCount: number;
}

export interface CompactionEvent {
  /** ISO timestamp of the compaction. */
  timestamp: string | undefined;
  /** "manual" when the user invoked /compact, "auto" when the agent compacted because context filled up. */
  trigger: "manual" | "auto";
}

export interface CompactionStats {
  /** Total compaction events observed in this session. */
  count: number;
  /** Compactions triggered automatically by the agent (e.g. context window pressure). */
  autoCount: number;
  /** Compactions triggered by the user (e.g. /compact). */
  manualCount: number;
  /** Individual compaction events with timestamps, when available. */
  events: CompactionEvent[];
}

export interface NormalizedSession extends SessionIdentity, TokenAggregation, AgentFrictionSignals {
  compaction?: CompactionStats | undefined;
}

export type NormalizedUsage = NormalizedSession;

export interface RepoAlias {
  name: string;
  paths: string[];
}

export interface RepoSpendConfig {
  repos?: RepoAlias[];
  pricingPath?: string;
  experimentalSources?: {
    cursor?: boolean;
  };
}

export interface SourceStatus {
  id: SourceClient;
  label: string;
  available: boolean;
  paths: string[];
  warnings: string[];
  serviceTier?: string | undefined;
  serviceTierSource?: "session_usage" | "current_config" | undefined;
  serviceTierConfidence?: "high" | "medium" | "low" | undefined;
  serviceTierDetail?: string | undefined;
}

export type UsageFilterValue = string | string[];

export interface UsageFilters {
  source?: UsageFilterValue;
  sourceApp?: UsageFilterValue;
  repo?: UsageFilterValue;
  model?: UsageFilterValue;
  from?: string;
  to?: string;
}

/** Claude Code sessions that only ran local commands such as /usage. They made no model request, so nothing is missing. */
export function isLocalCommandSession(session: { warnings: string[] }): boolean {
  return session.warnings.includes("claude_local_commands_only");
}

/** What a known subtotal leaves out. Both are set only when greater than 0. */
export interface CostGap {
  /** Tokens without a usable rate, from unpriced sessions and from the unpriced part of partly priced ones. */
  unpricedTokens?: number | undefined;
  /** Sessions counted in knownCostSessions whose cost covers only some of their requests. */
  partialCostSessions?: number | undefined;
}

type PricedUnit = { estimatedCostUsd?: number | undefined; unpricedTokens?: number | undefined; totalTokens: number };

/** Tokens a session or model slice leaves without a price: everything when no cost is known, else the recorded gap. */
export function unpricedTokensOf(unit: PricedUnit): number {
  return unit.estimatedCostUsd === undefined ? unit.totalTokens : unit.unpricedTokens ?? 0;
}

/** The cost is a known subtotal that leaves some requests out. */
export function isPartlyPriced(unit: Omit<PricedUnit, "totalTokens">): boolean {
  return unit.estimatedCostUsd !== undefined && (unit.unpricedTokens ?? 0) > 0;
}

/** Adds one session or slice to a group's known subtotal and records what that subtotal leaves out. */
export function addCostCoverage(group: CostGap & { estimatedCostUsd: number | undefined; knownCostSessions: number; unknownCostSessions: number }, unit: PricedUnit): void {
  if (unit.estimatedCostUsd === undefined) group.unknownCostSessions += 1;
  else {
    group.estimatedCostUsd = Number(((group.estimatedCostUsd ?? 0) + unit.estimatedCostUsd).toFixed(6));
    group.knownCostSessions += 1;
    if (isPartlyPriced(unit)) group.partialCostSessions = (group.partialCostSessions ?? 0) + 1;
  }
  const gap = unpricedTokensOf(unit);
  if (gap) group.unpricedTokens = (group.unpricedTokens ?? 0) + gap;
}

export interface UsageGroup extends CostGap {
  id: string;
  label: string;
  estimatedCostUsd: number | undefined;
  knownCostSessions: number;
  unknownCostSessions: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens?: number | undefined;
  cacheCreationInputTokens5m?: number | undefined;
  cacheCreationInputTokens1h?: number | undefined;
  cacheCreationInputTokens30m?: number | undefined;
  cacheCreationInputTokens12h?: number | undefined;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  sessionCount: number;
  messageCount: number;
  warnings: string[];
  verified?: boolean;
}

export interface Summary extends CostGap {
  estimatedCostUsd: number | undefined;
  knownCostSessions: number;
  totalTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens: number;
  cacheCreationInputTokens5m: number;
  cacheCreationInputTokens1h: number;
  cacheCreationInputTokens30m: number;
  cacheCreationInputTokens12h: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedInputPct: number;
  sessionCount: number;
  repoCount: number;
  modelCount: number;
  mostExpensiveRepo: UsageGroup | undefined;
  unknownCostSessions: number;
  userPromptCount: number;
  assistantMessageCount: number;
  toolCallCount: number;
  shellCommandCount: number;
  failedToolCallCount: number;
  nonZeroCommandEvents: number;
  importantCommandFailures: number;
  harmlessNonZeroEvents: number;
  exploratoryMisses: number;
  repeatedFailureClusters: number;
  fileReadCount: number;
  fileEditCount: number;
  rawEventCount: number;
  parseFailureCount: number;
  unknownSurfaceSessions: number;
  noCodeChangeSessions: number;
  researchOnlySessions: number;
  warnings: string[];
}

export interface RepoUsageRollup extends UsageGroup {
  sessions: NormalizedUsage[];
  /** Daily usage for this repo split by request time, so long-running sessions land on the days they actually ran. */
  days?: UsageGroup[] | undefined;
  fileEditCount: number;
  failedCommandCount: number;
  tokenRoiTokensPerEdit: number | undefined;
  tokenRoiLabel: string;
  tokenRoiTitle: string;
}

export type HealthTone = "good" | "attention";

export interface HealthSignal {
  id: string;
  title: string;
  detail: string;
  tone: HealthTone;
  metric?: string;
  action?: string;
  actionTarget?: "dashboard" | "sessions" | "sessionDetail" | "repos" | "repoDetail" | "models" | "commands" | "insights" | "rtk" | "settings";
  actionLabel?: string;
  critical?: boolean;
  affectedSessionIds: string[];
}

export interface KeyInsight {
  label: string;
  text: string;
  metric?: string;
  tone?: "neutral" | "good" | "attention";
}

export interface WasteSignal {
  id: string;
  title: string;
  value: string;
  detail: string;
  tone: "attention";
  affectedSessionIds: string[];
}

export interface UsageHealth {
  keyInsights: KeyInsight[];
  signals: HealthSignal[];
  wasteSignals: WasteSignal[];
  healthyCount: number;
  attentionCount: number;
  criticalCount: number;
  affectedSessionCount: number;
}

export type DataConfidenceTone = "good" | "attention" | "critical";

export interface DataConfidenceIssue {
  id: string;
  title: string;
  detail: string;
  tone: DataConfidenceTone;
  sourceId?: SourceClient;
  affectedSessionIds: string[];
}

export interface DataConfidenceReport {
  score: number;
  label: "High" | "Medium" | "Low";
  sessionCount: number;
  sourceCount: number;
  tokenDataSessions: number;
  missingTokenSessions: number;
  /** Every request with tokens is priced. */
  pricedTokenSessions: number;
  /** The cost is a known subtotal: some requests have no usable rate. */
  partlyPricedSessions: number;
  unpricedTokenSessions: number;
  highConfidenceTokenSessions: number;
  verifiedRepoSessions: number;
  unknownRepoSessions: number;
  unknownSurfaceSessions: number;
  parseIssueCount: number;
  sourceWarningCount: number;
  tokenDataPct: number;
  pricingCoveragePct: number;
  highConfidenceTokenPct: number;
  verifiedRepoPct: number;
  issues: DataConfidenceIssue[];
}

export interface DashboardSourceStats {
  sourceId?: SourceClient;
  sourceLabel?: string;
  homePath?: string;
  codexHome?: string;
  claudeHome?: string;
  statePath?: string;
  sessionsPath?: string;
  projectsPath?: string;
  historyPath?: string;
  cursorHome?: string;
  copilotHome?: string;
  otelPath?: string;
  globalStoragePath?: string;
  workspaceStoragePath?: string;
  stateExists?: boolean;
  sessionsExists?: boolean;
  otelExists?: boolean;
  projectsExists?: boolean;
  historyExists?: boolean;
  otelFileCount?: number;
  debugLogFileCount?: number;
  transcriptFileCount?: number;
  sessionStateFileCount?: number;
  databaseFileCount?: number;
  skippedFileCount?: number;
  sessionFileCount: number;
  sessionsImported?: number;
  parseFailureCount?: number;
  unreadableFileCount?: number;
  malformedFileCount?: number;
  projectDirCount?: number;
  historyEntryCount?: number;
  serviceTier?: string | undefined;
  serviceTierSource?: "session_usage" | "current_config" | undefined;
  serviceTierConfidence?: "high" | "medium" | "low" | undefined;
  serviceTierDetail?: string | undefined;
  lastScannedAt: string;
}

export interface ScanOverview {
  sessionCount: number;
  zeroTokenSessionCount: number;
  repoCount: number;
  modelCount: number;
  sourceAppCount: number;
  rawSessionCount: number;
  rawEventCount: number;
  parseFailureCount: number;
  sessionFileCount: number;
  lastScannedAt: string;
}

export interface AgentActivity {
  client: SourceClient;
  buckets: { id: string; totalTokens: number }[];
  interval: "hour" | "day";
  efforts: {model: string; effort: string; requests: number; tokens: number}[];
}

export interface DashboardSnapshot {
  agentActivity?: AgentActivity[];
  modelDays?: { model: string; days: { id: string; totalTokens: number }[] }[];
  sources: SourceStatus[];
  sourceStats: DashboardSourceStats[];
  scan: ScanOverview;
  sessions: NormalizedUsage[];
  skippedZeroTokenSessions: number;
  summary: Summary;
  repos: RepoUsageRollup[];
  days: UsageGroup[];
  hours: UsageGroup[];
  models: UsageGroup[];
  sourceApps: UsageGroup[];
  health: UsageHealth;
  confidence: DataConfidenceReport;
}

export interface ModelPricing {
  inputPerMillion: number;
  cachedInputPerMillion?: number;
  cacheCreationInput5mPerMillion?: number;
  cacheCreationInput1hPerMillion?: number;
  cacheCreationInput30mPerMillion?: number;
  cacheCreationInput12hPerMillion?: number;
  cacheCreationInputPerMillion?: number;
  outputPerMillion: number;
  reasoningOutputPerMillion?: number;
  note?: string;
  /** Set by the user on a `provider/model` row: requests that provider served cost $0. Blank or zero rates never imply it. */
  localZero?: true;
}

const HOSTED_PROVIDERS = new Set(["openai", "anthropic", "google", "models", "opencode", "openrouter", "copilot", "github-copilot", "github_copilot"]);

/** The recorded provider when it is not a known hosted API, so a local server's usage is never mixed with a paid provider's. */
export function separateProvider(provider: string | undefined): string | undefined {
  const id = provider?.trim().toLowerCase();
  return id && !id.includes("/") && !HOSTED_PROVIDERS.has(id) ? id : undefined;
}

/** Pricing key for one model on one separate provider, for example `ollama/qwen3-coder:30b`. */
export function providerPricingKey(provider: string | undefined, model: string | undefined): string | undefined {
  const id = separateProvider(provider);
  return id && model ? `${id}/${model.toLowerCase()}` : undefined;
}

/** An explicit $0 choice for `key`. The provider prefix is required, so it can never reach the same model elsewhere. */
export function isLocalZeroPricing(key: string, pricing: ModelPricing | undefined): boolean {
  const slash = key.indexOf("/");
  return pricing?.localZero === true && slash > 0 && slash < key.length - 1 && separateProvider(key.slice(0, slash)) !== undefined
    && !positiveRate(pricing.inputPerMillion) && !positiveRate(pricing.outputPerMillion);
}

export function normalizePricingModelId(model: string): string {
  return model
    .toLowerCase()
    .replace(/-\d{8}(?=-fast-mode(?:$|-))/, "")
    .replace(/^github_copilot\//, "")
    .replace(/^github-copilot\//, "")
    .replace(/^copilot\//, "")
    // OpenCode, Gemini CLI and Antigravity can record provider-qualified ids (openai/gpt-6.2-sol, models/gemini-4-neon).
    .replace(/^(?:openai|anthropic|google|models)\//, "")
    .replace(/claude-(fable|mythos|opus|sonnet|haiku)-(\d+)\.(\d+)(?=$|[-.])/, "claude-$1-$2-$3")
    // Antigravity records Gemini Helium as gemini-4-helium; effort levels share the one Helium card.
    .replace(/^gemini-(?:4-)?helium(?:-(?:low|medium|high|xhigh))?$/, "gemini-helium");
}

export function claudePricingFamilyModel(model: string, isUsable: (model: string) => boolean = () => true): string | undefined {
  const families = [
    "claude-fable-5-2-fast-mode",
    "claude-mythos-5-2-fast-mode",
    "claude-fable-5-2",
    "claude-mythos-5-2",
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-mythos-5-1",
    "claude-mythos-5",
    "claude-opus-5-5-fast-mode",
    "claude-opus-5-fast-mode",
    "claude-opus-5-6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-opus-4-8-fast-mode",
    "claude-opus-4-7",
    "claude-opus-4-6",
    "claude-opus-4-5",
    "claude-opus-4-1",
    "claude-opus-4",
    "claude-sonnet-5-6",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-sonnet-4-6",
    "claude-sonnet-4-5",
    "claude-sonnet-4",
    "claude-haiku-4-5",
    "claude-haiku-5-5",
    "claude-3-5-haiku",
  ];
  const normalized = normalizePricingModelId(model);
  if (normalized.includes("-long-context")) return undefined;
  const matchesFamily = (candidate: string) => normalized === candidate || normalized.startsWith(`${candidate}-`) || normalized.startsWith(`${candidate}.`);
  if (normalized.includes("fast-mode")) {
    return families.find((candidate) => candidate.includes("fast-mode") && matchesFamily(candidate) && isUsable(candidate));
  }
  return families.find((candidate) => matchesFamily(candidate) && isUsable(candidate));
}

export function copilotPricingFamilyModel(model: string, isUsable: (model: string) => boolean = () => true): string | undefined {
  const normalized = normalizePricingModelId(model);
  const claudeFamily = claudePricingFamilyModel(normalized, isUsable);
  if (claudeFamily) return claudeFamily;
  // A smaller size has its own, lower price; without a published one it stays unpriced.
  if (/^(?:gpt|gemini|grok|mai-code|kimi)-.*-(?:mini|nano|lite)(?:-|$)/.test(normalized)) return undefined;
  if ((normalized === "gpt-4.1" || normalized.startsWith("gpt-4.1-") || normalized.startsWith("gpt-41")) && isUsable("gpt-4.1")) return "gpt-4.1";
  if ((normalized === "gemini-2.5-pro" || normalized.startsWith("gemini-2.5-pro-")) && isUsable("gemini-2.5-pro")) return "gemini-2.5-pro";
  if ((normalized === "gemini-3-flash" || normalized.startsWith("gemini-3-flash-")) && isUsable("gemini-3-flash")) return "gemini-3-flash";
  if ((normalized === "gemini-3.1-pro" || normalized.startsWith("gemini-3.1-pro-")) && isUsable("gemini-3.1-pro")) return "gemini-3.1-pro";
  if ((normalized === "gemini-3.5-flash" || normalized.startsWith("gemini-3.5-flash-")) && isUsable("gemini-3.5-flash")) return "gemini-3.5-flash";
  for (const candidate of ["gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-4-argon", "gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "mai-code-2-flash", "mai-code-2", "grok-4.5", "grok-4.6", "grok-4.7", "mai-code-1.1-flash", "kimi-k3"]) {
    if ((normalized === candidate || normalized.startsWith(`${candidate}-`)) && isUsable(candidate)) return candidate;
  }
  if ((normalized === "raptor-mini" || normalized.startsWith("raptor-mini-") || normalized.startsWith("oswe-vscode")) && isUsable("raptor-mini")) return "raptor-mini";
  if ((normalized === "lark" || normalized.startsWith("lark-")) && isUsable("lark")) return "lark";
  if ((normalized === "goldeneye" || normalized.startsWith("goldeneye-")) && isUsable("goldeneye")) return "goldeneye";
  if ((normalized === "mai-code-1-flash" || normalized.startsWith("mai-code-1-flash-")) && isUsable("mai-code-1-flash")) return "mai-code-1-flash";
  if ((normalized === "kimi-k2.7-code" || normalized.startsWith("kimi-k2.7-code-")) && isUsable("kimi-k2.7-code")) return "kimi-k2.7-code";
  return undefined;
}

interface ParsedVersionedModel {
  tier: string;
  version: number;
}

// Splits a model id into a pricing "tier" (family + size/variant suffix) and a comparable
// version number, so an unknown newer release can inherit the nearest known older version's
// rates. Claude versions are dash-separated after normalization (claude-opus-4-8); OpenAI GPT
// versions are dot-separated with an optional variant suffix (gpt-5.5, gpt-5-mini, gpt-5.1-codex-max).
function parseVersionedModel(normalized: string): ParsedVersionedModel | undefined {
  // Fast mode and other special rate cards are intentionally not version-inherited.
  if (normalized.includes("fast-mode") || normalized.includes("-long-context")) return undefined;
  const claude = normalized.match(/^(claude-(?:fable|mythos|opus|sonnet|haiku))-(\d+)(?:-(\d{1,2}))?(?!\d)/);
  if (claude) {
    const minor = claude[3] ? Number(claude[3]) : 0;
    return { tier: claude[1]!, version: Number(claude[2]) + minor / 100 };
  }
  // Single-digit major keeps dot-less aliases like "gpt-41" (meaning gpt-4.1) from parsing as
  // version 41; those fall through to the existing alias handling instead.
  // Parse snapshot dates only for fallback. Keep normalized session IDs intact so
  // exact, case-insensitive, and provider-prefixed custom snapshot cards still win.
  const gptModel = normalized.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");
  const gpt = gptModel.match(/^(gpt)-(\d)(?:\.(\d+))?(-[a-z][a-z0-9-]*)?$/);
  if (gpt) {
    const minor = gpt[3] ? Number(gpt[3]) : 0;
    return { tier: `gpt${gpt[4] ?? ""}`, version: Number(gpt[2]) + minor / 100 };
  }
  return undefined;
}

// Resolves an unknown model to the highest known model in the same tier whose version is
// less than or equal to the requested one (e.g. opus 4.9 -> opus 4.8, gpt 5.6 -> gpt 5.5).
// Returns undefined when no same-or-older sibling exists so the model stays explicitly unpriced.
export function versionedFallbackModel(model: string, knownModels: string[], isUsable: (model: string) => boolean = () => true): string | undefined {
  const target = parseVersionedModel(normalizePricingModelId(model));
  if (!target) return undefined;
  let best: { id: string; version: number } | undefined;
  for (const candidate of knownModels) {
    const parsed = parseVersionedModel(normalizePricingModelId(candidate));
    if (!parsed || parsed.tier !== target.tier || parsed.version > target.version) continue;
    if (!isUsable(candidate)) continue;
    if (!best || parsed.version > best.version) best = { id: candidate, version: parsed.version };
  }
  return best?.id;
}

export function isCopilotAliasModel(model: string): boolean {
  const normalized = normalizePricingModelId(model);
  return normalized.startsWith("raptor-mini") || normalized.startsWith("oswe-vscode") || normalized === "lark" || normalized.startsWith("lark-") || normalized.startsWith("goldeneye") || normalized.startsWith("mai-code-1-flash") || normalized.startsWith("kimi-k2.7-code") || normalized.startsWith("mai-code-1.1-flash") || (normalized === "kimi-k3" || normalized.startsWith("kimi-k3-")) || /^grok-4\.[567](?:$|-)/.test(normalized);
}

export function positiveRate(value: number | undefined): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function isUsableModelPricing(pricing: ModelPricing | undefined): pricing is ModelPricing {
  return positiveRate(pricing?.inputPerMillion) && positiveRate(pricing?.outputPerMillion);
}

export function findModelPricing(model: string, pricing: Record<string, ModelPricing>): ModelPricing | undefined {
  const lower = normalizePricingModelId(model);
  const exact = pricing[model] ?? pricing[lower];
  if (isUsableModelPricing(exact)) return exact;
  const versioned = versionedFallbackModel(lower, Object.keys(pricing), (candidate) => isUsableModelPricing(pricing[candidate]));
  if (versioned) return pricing[versioned];
  const claudeFamily = claudePricingFamilyModel(lower, (candidate) => isUsableModelPricing(pricing[candidate]));
  if (claudeFamily) return pricing[claudeFamily];
  const copilotFamily = copilotPricingFamilyModel(lower, (candidate) => isUsableModelPricing(pricing[candidate]));
  if (copilotFamily) return pricing[copilotFamily];
  return undefined;
}

export interface PricingResolution {
  pricing: ModelPricing;
  sourceModel: string | undefined;
  inherited: boolean;
}

export function resolvePricingForModel(model: string, table: Record<string, ModelPricing>): PricingResolution {
  const lower = normalizePricingModelId(model);
  const exactModel = table[model] ? model : table[lower] ? lower : undefined;
  const exactPricing = exactModel ? table[exactModel] : undefined;
  if (isUsableModelPricing(exactPricing)) {
    return { pricing: exactPricing, sourceModel: exactModel, inherited: false };
  }
  const versioned = versionedFallbackModel(lower, Object.keys(table), (candidate) => isUsableModelPricing(table[candidate]));
  if (versioned) {
    return { pricing: table[versioned]!, sourceModel: versioned, inherited: versioned !== model && versioned !== lower };
  }
  const claudeFamily = claudePricingFamilyModel(lower, (candidate) => isUsableModelPricing(table[candidate]));
  if (claudeFamily) {
    return { pricing: table[claudeFamily]!, sourceModel: claudeFamily, inherited: claudeFamily !== model && claudeFamily !== lower };
  }
  const copilotFamily = copilotPricingFamilyModel(lower, (candidate) => isUsableModelPricing(table[candidate]));
  if (copilotFamily) {
    return { pricing: table[copilotFamily]!, sourceModel: copilotFamily, inherited: copilotFamily !== model && copilotFamily !== lower };
  }
  return {
    pricing: exactPricing ?? {
      inputPerMillion: 0,
      cacheCreationInputPerMillion: 0,
      cachedInputPerMillion: 0,
      outputPerMillion: 0,
      reasoningOutputPerMillion: 0,
    },
    sourceModel: exactModel,
    inherited: false,
  };
}

export interface PricingInfo {
  sourceName: string;
  sourceUrl: string;
  sourceUrls?: Array<{ label: string; url: string }> | undefined;
  unit: string;
  updatedAt: string;
  /** Days after which the bundled review counts as overdue. */
  maxAgeDays?: number | undefined;
  note: string;
  /** Published promotions whose end or follow-up rates must be rechecked on or after `on`. */
  rechecks?: Array<{ id: string; on: string; note: string }> | undefined;
  /** Published rate changes after `updatedAt`; current rates pick them up on their start date, historical pricing by request date. */
  scheduledChanges?: Array<{ model: string; from: string; apiOnly: boolean; note: string }> | undefined;
}

/** Why the bundled rates need another review, worked out offline from the installed review date. Empty when nothing is due. */
export function overduePricingNotices(info: Pick<PricingInfo, "updatedAt" | "maxAgeDays" | "rechecks">, now: Date): string[] {
  const age = Math.floor((now.getTime() - Date.parse(`${info.updatedAt}T00:00:00Z`)) / 86_400_000);
  const today = now.toISOString().slice(0, 10);
  return [
    ...(info.maxAgeDays !== undefined && age > info.maxAgeDays ? [`Bundled rates were last reviewed ${age} days ago, on ${info.updatedAt} (review limit: ${info.maxAgeDays} days).`] : []),
    ...(info.rechecks ?? []).filter((recheck) => recheck.on <= today && recheck.on > info.updatedAt).map((recheck) => `Due for review since ${recheck.on}: ${recheck.note}`),
  ];
}

/** Engine-derived request-context rule: requests on baseModel above the threshold reprice at longContextModel. */
export interface PricingContextRule {
  baseModel: string;
  longContextModel: string;
  thresholdInputTokens: number;
  /** Rule applies only to requests from this source (GitHub Copilot publishes its own thresholds). */
  sourceClient?: SourceClient | undefined;
}

export interface PricingResponse {
  info: PricingInfo;
  path?: string;
  models: Record<string, ModelPricing>;
  /** Bundled rate cards before user customization, for truthful "custom" labeling in Settings. */
  defaults?: Record<string, ModelPricing>;
  /** Engine's base→long-context card mapping; multiple bases may share one long-context card. */
  contextRules?: PricingContextRule[];
}

export interface RtkCommand {
  command: string;
  count: number | undefined;
  saved: string | undefined;
  averageSavedPercent: number | undefined;
  time: string | undefined;
}

export interface RtkCoverageGap {
  command: string;
  count: number | undefined;
  rtkEquivalent: string | undefined;
  status: string | undefined;
  estimatedSavings: string | undefined;
}

export interface RtkUnhandledCommand {
  command: string;
  count: number | undefined;
  example: string | undefined;
}

export interface RtkGain {
  available: boolean;
  rtkDetected: boolean;
  rtkVersion: string | undefined;
  rtkCodexHookStatus: "active" | "not_detected" | "unknown";
  rtkLastActivityAt: string | undefined;
  rtkDataSource: string | undefined;
  totalCommands: number | undefined;
  inputTokens: string | undefined;
  outputTokens: string | undefined;
  tokensSaved: string | undefined;
  savedPercent: number | undefined;
  totalExecTime: string | undefined;
  averageExecTime: string | undefined;
  rtkTokensSaved: string | undefined;
  rtkSavingsRate: number | undefined;
  rtkCommandsProcessed: number | undefined;
  rtkAverageCommandRuntime: string | undefined;
  rtkTopSavingsCommands: RtkCommand[];
  rtkRecentActivity: string[];
  rtkDiscoverAvailable: boolean;
  rtkDiscoverError: string | undefined;
  rtkDiscoverSummary: string | undefined;
  rtkCoverageGaps: RtkCoverageGap[];
  rtkUnhandledCommands: RtkUnhandledCommand[];
  topCommands: RtkCommand[];
  recentCommands: string[];
  raw: string;
  error: string | undefined;
}

/** `/api/dashboard?optionsOnly=1`: filter choices for pages that never render individual sessions. */
export interface DashboardFilterOptions {
  sources: SourceStatus[];
  sourceTotals: { sourceClient: SourceClient; totalTokens: number }[];
  repos: UsageGroup[];
  models: UsageGroup[];
  sourceApps: UsageGroup[];
  scan: ScanOverview;
}

export interface DashboardResponseSummary extends Summary {
  skippedZeroTokenSessions: number;
}

/** Repo rollups in API responses omit nested sessions; every one is already in the top-level `sessions` list (grouped by `repoRoot`). */
export type DashboardRepo = Omit<RepoUsageRollup, "sessions">;

export interface DashboardResponse extends Omit<DashboardSnapshot, "summary" | "repos"> {
  repos: DashboardRepo[];
  appVersion: string;
  summary: DashboardResponseSummary;
  pricing: PricingResponse;
  config: RepoSpendConfig;
  configPath?: string;
  rtkGain?: RtkGain;
}

// ---------------------------------------------------------------------------
// Cost analysis (local recalculation over in-memory pricing requests).
// All costs are API-equivalent estimates. "Known" totals exclude unpriced requests,
// which are always counted separately instead of being guessed.
// "Requests" counts recorded requests only. An "aggregate" is a model slice or whole session
// recorded without its separate requests: priced once, counted on its own.

/** How a cost was repriced: bundled/custom current rates, or the rates in effect on each request's recorded date. */
export type AnalysisPricingMode = "current" | "historical";
/** Finest unit RepoSpend could price: a real request, a per-model slice of a session, or a whole session. */
export type AnalysisGranularity = "request" | "model_slice" | "session";
/** Matches core pricing coverage: override = user-changed or custom card; partial = priced with an assumption (e.g. short context assumed). */
/** `free`: a request on a provider-listed free model (see OPENCODE_FREE_MODELS), priced at $0. */
export type PricingCoverageStatus = "exact" | "inherited" | "override" | "partial" | "unknown" | "free";

/** Requests per pricing status; statuses with no requests are omitted. */
export type CoverageCounts = Partial<Record<PricingCoverageStatus, number>> & {
  /** Aggregates per pricing status, kept apart because they are not requests. */
  aggregates?: Partial<Record<PricingCoverageStatus, number>> | undefined;
};

export interface AnalysisCost {
  /** Sum of priced requests and aggregates only. */
  knownCostUsd: number;
  pricedRequests: number;
  pricedAggregates: number;
  unpricedRequests: number;
  unpricedAggregates: number;
  totalTokens: number;
}

export interface PricingCoverageRow {
  model: string;
  /** Set when a separate provider, such as a local server, ran these requests. */
  provider?: string | undefined;
  /** Copilot requests use GitHub Copilot cards, so the same model id can appear twice. */
  billing: "direct" | "copilot";
  /** `mixed`: some requests are priced and some are not, so knownCostUsd is a subtotal. */
  status: PricingCoverageStatus | "mixed";
  /** Rate card actually used; differs from model when inherited. */
  pricedAs: string | undefined;
  requestCount: number;
  aggregateCount: number;
  /** Usage in this row left unpriced; knownCostUsd excludes it. */
  unpricedRequests: number;
  unpricedAggregates: number;
  totalTokens: number;
  knownCostUsd: number;
}

export interface PricingCoverageReport {
  rows: PricingCoverageRow[];
  /** Counts requests by their own status; `models` counts rows with that status and leaves out mixed rows. */
  byStatus: Record<PricingCoverageStatus, { models: number; requests: number; aggregates: number; totalTokens: number }>;
  /** Share of tokens in priced requests (any status except unknown). */
  pricedTokenShare: number;
}

export interface HistoricalPricingComparison {
  currentCostUsd: number;
  historicalCostUsd: number;
  /** Requests priced under both modes; the two totals above cover only these. */
  comparableRequests: number;
  comparableAggregates: number;
  /** Requests without a recorded date; historical mode prices them at current rates. */
  undatedRequests: number;
  undatedAggregates: number;
  rows: Array<{ model: string; requests: number; aggregates: number; currentCostUsd: number; historicalCostUsd: number }>;
}

export interface WhatIfRow {
  model: string;
  requests: number;
  aggregates: number;
  totalTokens: number;
  actualCostUsd: number;
  simulatedCostUsd: number;
  /** Requests left out because either the actual or simulated rate card is missing. */
  excludedRequests: number;
  excludedAggregates: number;
}

export interface WhatIfResult {
  targetModel: string;
  /** Empty means every model was replayed. */
  replayedModels: string[];
  targetPriced: boolean;
  actualCostUsd: number;
  simulatedCostUsd: number;
  comparableRequests: number;
  comparableAggregates: number;
  excludedRequests: number;
  excludedAggregates: number;
  /** How the replayed requests are priced as recorded and on the target; unknown requests are in excludedRequests. */
  baselineCoverage: CoverageCounts;
  targetCoverage: CoverageCounts;
  rows: WhatIfRow[];
  /** Codes: same_token_counts, pricing assumptions, and `cache_ttl:<recorded>:<priced as>` style cache notes. */
  assumptions: string[];
}

export interface CacheInsightRow {
  id: string;
  label: string;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  /** Cache writes whose duration (5m/1h/30m/12h) the source did not record. */
  unknownDurationWriteTokens: number;
  /** cachedInputTokens / inputTokens. */
  hitRate: number;
  /** Estimated saving from cache reads versus paying full input rates. */
  readSavingsUsd: number;
  /** Estimated extra cost of cache writes versus plain input. Negative when writes are discounted. */
  writePremiumUsd: number;
  netSavingsUsd: number;
  /** Requests with cache activity left out of the savings because they have no usable rate. */
  unpricedRequests: number;
  unpricedAggregates: number;
  /** Priced usage behind the savings; with none the amounts are unknown, not $0. */
  pricedRequests: number;
  pricedAggregates: number;
}

export interface CacheInsights {
  totals: CacheInsightRow;
  byModel: CacheInsightRow[];
  bySource: CacheInsightRow[];
  byRepo: CacheInsightRow[];
}

export interface WeeklyDriverRow {
  id: string;
  label: string;
  /** Known subtotals; read them with the coverage of the same week. */
  currentCostUsd: number;
  previousCostUsd: number;
  /** Undefined when either week has unpriced requests or sessions missing usage, so the subtotals are not comparable. */
  deltaUsd: number | undefined;
  currentTokens: number;
  previousTokens: number;
  currentCoverage: CoverageCounts;
  previousCoverage: CoverageCounts;
  /** Sessions of this driver without any token usage. */
  currentMissingUsageSessions: number;
  previousMissingUsageSessions: number;
}

export interface WeeklyTotals extends AnalysisCost {
  coverage: CoverageCounts;
  missingUsageSessions: number;
  inputTokens: number;
  cachedInputTokens: number;
  sessionCount: number;
}

export interface WeeklyChange {
  currentWeek: { from: string; to: string };
  previousWeek: { from: string; to: string };
  current: WeeklyTotals;
  previous: WeeklyTotals;
  /** Undefined when either week is incomplete: no priced requests, requests without a rate, or sessions missing usage. */
  deltaUsd: number | undefined;
  /** Requests with no recorded time; left out of both weeks. */
  undatedRequests: number;
  undatedAggregates: number;
  byModel: WeeklyDriverRow[];
  byRepo: WeeklyDriverRow[];
  bySource: WeeklyDriverRow[];
}

export interface TaskCostRow {
  sessionId: string;
  title: string | undefined;
  repoName: string;
  sourceClient: SourceClient;
  model: string | undefined;
  startedAt: string | undefined;
  /** Known subtotal; undefined when no request in the task is priced. */
  costUsd: number | undefined;
  /** Usage costUsd leaves out. */
  unpricedRequests: number;
  unpricedAggregates: number;
  totalTokens: number;
  userPromptCount: number;
  fileEditCount: number;
}

export interface TaskCostSummary {
  taskCount: number;
  pricedTaskCount: number;
  /** Tasks with a known subtotal that leaves some requests out; excluded from the averages. */
  partialTaskCount: number;
  /** Tasks with no known cost. */
  unpricedTaskCount: number;
  medianCostUsd: number | undefined;
  p90CostUsd: number | undefined;
  meanCostUsd: number | undefined;
  /** Priced spend divided by user prompts in priced tasks. */
  costPerPromptUsd: number | undefined;
  /** Priced spend divided by detected file edits in priced tasks. */
  costPerEditUsd: number | undefined;
  top: TaskCostRow[];
}

export interface CommitSpendRow {
  repoName: string;
  sha: string;
  subject: string;
  committedAt: string;
  knownCostUsd: number;
  requests: number;
  aggregates: number;
  /** Usage knownCostUsd leaves out. */
  unpricedRequests: number;
  unpricedAggregates: number;
  totalTokens: number;
  sessionCount: number;
}

export interface CommitAttribution {
  status: "ok" | "no_repos" | "unavailable";
  /** Hours before a commit within which spend can be attributed to it. */
  windowHours: number;
  reposConsidered: number;
  reposRead: number;
  reposSkipped: number;
  commitCount: number;
  commitsWithSpend: number;
  matchedCostUsd: number;
  matchedRequests: number;
  matchedAggregates: number;
  /** Matched usage without a rate; matchedCostUsd leaves it out. */
  matchedUnpricedRequests: number;
  matchedUnpricedAggregates: number;
  unmatchedCostUsd: number;
  unmatchedRequests: number;
  unmatchedAggregates: number;
  unmatchedUnpricedRequests: number;
  unmatchedUnpricedAggregates: number;
  medianCostPerCommitUsd: number | undefined;
  rows: CommitSpendRow[];
  notes: string[];
}

export interface CostAnalysisResponse {
  generatedAt: string;
  pricingMode: AnalysisPricingMode;
  totals: AnalysisCost & {
    sessionCount: number;
    /** Sum of the dashboard's per-session estimates for the same filters, for reconciliation. */
    dashboardKnownCostUsd: number;
  };
  granularity: Record<AnalysisGranularity, { sessions: number; totalTokens: number }>;
  coverage: PricingCoverageReport;
  historical: HistoricalPricingComparison;
  whatIf: WhatIfResult | undefined;
  comparisons?: WhatIfResult[];
  /** Rate cards available as what-if targets. */
  /** Every usable rate card. */
  whatIfModels: string[];
  /** The latest model of each family, then cards the user added or changed. */
  recommendedModels: string[];
  cache: CacheInsights;
  weekly: WeeklyChange;
  tasks: TaskCostSummary;
  commits: CommitAttribution;
}

export interface CapacityWindow {
  provider: string;
  pool: string;
  window: string;
  remaining: number;
  observed: number;
  reset: number | null;
}
export interface CapacityReport {
  copilotDetected: boolean;
  cursorEnabled: boolean;
  /** When the last full check finished. Each window keeps its own `observed` time. */
  checkedAt?: number;
  failed: string[];
  claudeFailure?: "environment" | "timeout" | "auth" | "format" | "missing" | "command";
  codexFailure?: "timeout" | "auth" | "format" | "missing" | "command";
  /** Where the Codex windows came from: a live app-server read or the latest local session log. */
  codexSource?: "app-server" | "log";
  windows: CapacityWindow[];
  unavailable: string[];
}
export interface EfficiencyResponse {
  efficiency: EfficiencyReport;
  cache: CacheInsights;
  totals: AnalysisCost;
}
export interface Reduction {
  repoKey?: string;
  label: string;
  eligible: number;
  input: number;
  output: number;
  gross: number;
  oversized: number;
  largestOutput: number;
}
export interface ReductionReport {
  total: Reduction;
  repos: Reduction[];
  agents: Reduction[];
  families: Reduction[];
  retrieved: number | null;
  unlinked: number;
  linked: number;
  invalid: number;
  earliest: number | null;
}
export interface EfficiencyReport {
  toolErrors: number;
  evidence: { id: string; repo: string; client: string; large: number; errors: number; repeats: number; drops: number }[];
  efforts: { model: string; effort: string; requests: number; tokens: number }[];
  tracked: number;
  readCount: number;
  opaqueCalls: number;
  repeatedReads: number;
  sharedReads: number;
  duplicateCommands: number;
  largeResults: number;
  compactions: number;
  comparisons: number;
  reuseDrops: number;
  maxGrowth: number;
  retries: number;
  unpricedRetries: number;
  retryCost: number;
  retryTokens: number;
  failures: number;
  clusters: number;
  hotspots: { repo: string; repeats: number; large: number; failures: number }[];
}
