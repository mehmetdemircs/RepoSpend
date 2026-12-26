import { readJsonCache, writeJsonCache } from "../cache.js";
import { countParseIssues, maxLineBytes } from "./parse-issues.js";
import { errorMessage } from "./request-session.js";
import { attachSignals, claudeSignalRecord, fingerprintClaudeSignals } from "../efficiency.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizePricingModelId, type NormalizedUsage, type PricingRequest, PromptTimelineItem, RepoSpendConfig, SourceStatus } from "@repospend/types";
import type { PricingTable } from "../pricing.js";
import { priceRequests, pricingNotes } from "./pricing-requests.js";
import { resolveRepoInfo } from "../repo.js";
import type { SourceScanWindow } from "./index.js";

interface ClaudeRecord {
  type?: unknown;
  timestamp?: unknown;
  cwd?: unknown;
  gitBranch?: unknown;
  entrypoint?: unknown;
  sessionId?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
  subtype?: unknown;
  content?: unknown;
  aiTitle?: unknown;
  message?: unknown;
  toolUseResult?: unknown;
  version?: unknown;
  isSidechain?: unknown;
  requestId?: unknown;
}

interface ClaudeTokenTotals {
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationInputTokens: number;
  cacheCreationInputTokens5m: number;
  cacheCreationInputTokens1h: number;
  outputTokens: number;
  totalTokens: number;
  usageCount: number;
}

interface ClaudeUsageEvent {
  ordinal?: number;
  signals?: import("@repospend/types").ToolSignals;
  timestamp: string | undefined;
  model: string | undefined;
  usage: Record<string, unknown>;
  /** Its time, or that of its neighbour in the transcript. */
  anchor?: string | undefined;
}

interface ClaudeSessionBreakdown extends ClaudeTokenTotals {
  id: string | undefined;
  title: string | undefined;
  cwd: string | undefined;
  gitBranch: string | undefined;
  entrypoint: string | undefined;
  version: string | undefined;
  startedAt: string | undefined;
  endedAt: string | undefined;
  model: string | undefined;
  messageCount: number;
  userPromptCount: number;
  assistantMessageCount: number;
  toolCallCount: number;
  shellCommandCount: number;
  failedToolCallCount: number;
  fileReadCount: number;
  fileEditCount: number;
  rawEventCount: number;
  parseStatus: "ok" | "partial" | "failed";
  parseErrors: string[];
  promptTimeline: PromptTimelineItem[];
  warnings: string[];
  usageEvents: ClaudeUsageEvent[];
  serviceTiers: string[];
  serviceSpeeds: string[];
  syntheticZeroUsageCount: number;
  localCommandsOnly: boolean;
  /** The transcript spans several days or models, also when another transcript holds some of the same messages. */
  spansActivity?: boolean;
}

export interface ClaudeAdapterOptions {
  claudeHome?: string;
  config?: RepoSpendConfig;
  scanWindow?: SourceScanWindow;
  pricing: PricingTable;
}

export interface ClaudeScanResult {
  source: SourceStatus;
  sessions: NormalizedUsage[];
  stats: ClaudeScanStats;
}

export interface ClaudeScanStats {
  sourceId: "claude";
  sourceLabel: "Claude Code";
  homePath: string;
  claudeHome: string;
  projectsPath: string;
  historyPath: string;
  projectsExists: boolean;
  historyExists: boolean;
  sessionFileCount: number;
  projectDirCount: number;
  sessionsImported: number;
  parseFailureCount: number;
  unreadableFileCount: number;
  malformedFileCount: number;
  historyEntryCount: number;
  serviceTier?: string | undefined;
  serviceTierSource?: "session_usage" | undefined;
  serviceTierConfidence?: "high" | undefined;
  serviceTierDetail?: string | undefined;
  lastScannedAt: string;
}

interface ClaudeSessionFile {
  filePath: string;
  projectDir: string;
  projectsPath: string;
}

/**
 * One parsed file before usage is deduplicated across files. This is what the parse cache stores, so it holds no text a
 * person or tool wrote: tool arguments are fingerprints, and prompt previews and the title are positions in the source.
 */
interface ClaudeTranscript {
  breakdown: ClaudeSessionBreakdown;
  usages: Array<{ timestamp?: string | undefined; model?: string | undefined; dedupKey?: string | undefined; usage: Record<string, unknown> }>;
  signalRecords: unknown[];
  previews: LinePosition[];
  title?: LinePosition | undefined;
}

interface LinePosition {
  offset: number;
  length: number;
}

interface ClaudeUsageSelection {
  transcripts: Map<string, ClaudeTranscript>;
  signalIds: Set<string>;
  usageByOccurrence: Map<string, Record<string, unknown>>;
}

export function scanClaude(options: ClaudeAdapterOptions): ClaudeScanResult {
  const claudeHome = options.claudeHome ?? defaultClaudeHome();
  const historyPath = path.join(claudeHome, "history.jsonl");
  const warnings: string[] = [];
  const discovery = discoverClaudeSessionFiles(claudeHome, warnings, Boolean(options.claudeHome));
  const historyExists = fs.existsSync(historyPath);
  const orderedFiles = discovery.files
    .map((file) => ({ file, mtimeMs: safeMtimeMs(file.filePath) }))
    .filter(({ mtimeMs }) => !options.scanWindow?.fromMs || mtimeMs >= options.scanWindow.fromMs)
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  const usageSelection = selectClaudeUsageOccurrences(orderedFiles.map(({ file }) => file));
  const sessions = orderedFiles.flatMap(({ file }, index) => claudeFileToUsages(file, index, options, usageSelection));
  // A subagent transcript can carry its parent's ID. Choose each canonical file from the
  // full directory listing so dashboard and Cost lab lookbacks always produce the same links.
  const canonical = new Map<string, string>();
  for (const { filePath } of discovery.files) {
    const name = path.basename(filePath, ".jsonl");
    const id = name === "audit" ? path.basename(path.dirname(filePath)) : name;
    const previous = canonical.get(id);
    if (!previous || filePath < previous) canonical.set(id, filePath);
  }
  for (const session of sessions) {
    const id = session.id.split("#", 1)[0]!;
    if (canonical.get(id) !== session.sourcePath) {
      session.id += `:${createHash("sha256").update(session.sourcePath).digest("hex").slice(0, 12)}`;
    }
  }
  const serviceTierSummary = claudeServiceTier(sessions);
  const historyEntryCount = countHistoryEntries(historyPath);
  const parseIssues = { malformedFileCount: 0, ...countParseIssues("claude", sessions)! };
  const projectsPath = path.join(claudeHome, "projects");

  if (!discovery.projectsPaths.some((candidate) => fs.existsSync(candidate))) {
    warnings.push(`Claude Code projects directory not found at ${projectsPath}`);
  }

  return {
    source: {
      id: "claude",
      label: "Claude Code",
      available: discovery.files.length > 0 || historyExists,
      paths: unique([...discovery.projectsPaths, historyPath, ...discovery.desktopSessionRoots]),
      warnings,
      ...serviceTierSummary,
    },
    sessions,
    stats: {
      sourceId: "claude",
      sourceLabel: "Claude Code",
      homePath: claudeHome,
      claudeHome,
      projectsPath,
      historyPath,
      projectsExists: discovery.projectsPaths.some((candidate) => fs.existsSync(candidate)),
      historyExists,
      sessionFileCount: discovery.files.length,
      projectDirCount: discovery.projectDirs.size,
      sessionsImported: sessions.length,
      ...parseIssues,
      historyEntryCount,
      ...serviceTierSummary,
      lastScannedAt: new Date().toISOString(),
    },
  };
}

function discoverClaudeSessionFiles(claudeHome: string, warnings: string[], explicitHome: boolean): { files: ClaudeSessionFile[]; projectDirs: Set<string>; projectsPaths: string[]; desktopSessionRoots: string[] } {
  const files: ClaudeSessionFile[] = [];
  const projectDirs = new Set<string>();
  const projectsPaths = explicitHome
    ? [path.join(claudeHome, "projects")]
    : unique([...configuredClaudeHomes(claudeHome).map((root) => path.join(root, "projects")), path.join(os.homedir(), ".config", "claude", "projects")]);
  for (const projectsPath of projectsPaths) {
    collectProjectFiles(projectsPath, files, projectDirs, warnings);
  }

  const desktopSessionRoots = explicitHome ? [] : defaultDesktopSessionRoots();
  for (const root of desktopSessionRoots) {
    collectDesktopSessionFiles(root, files, projectDirs, warnings);
  }

  return {
    files: uniqueSessionFiles(files),
    projectDirs,
    projectsPaths,
    desktopSessionRoots,
  };
}

function configuredClaudeHomes(primaryHome: string): string[] {
  if (process.env.CLAUDE_CONFIG_DIR) {
    return process.env.CLAUDE_CONFIG_DIR.split(",").map((item) => item.trim()).filter(Boolean).map((item) => path.resolve(item));
  }
  return [primaryHome];
}

function collectProjectFiles(projectsPath: string, files: ClaudeSessionFile[], projectDirs: Set<string>, warnings: string[]): void {
  if (!fs.existsSync(projectsPath)) return;
  try {
    for (const entry of fs.readdirSync(projectsPath, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const projectDir = path.join(projectsPath, entry.name);
      projectDirs.add(projectDir);
      walk(projectDir, 5, (filePath) => {
        if (filePath.endsWith(".jsonl")) files.push({ filePath, projectDir, projectsPath });
      }, warnings);
    }
  } catch (error) {
    warnings.push(`Unable to read Claude Code projects at ${projectsPath}: ${errorMessage(error)}`);
  }
}

function collectDesktopSessionFiles(root: string, files: ClaudeSessionFile[], projectDirs: Set<string>, warnings: string[]): void {
  if (!fs.existsSync(root)) return;
  walk(root, 8, (filePath) => {
    if (!filePath.endsWith(".jsonl")) return;
    const parts = filePath.split(path.sep);
    const projectsIndex = parts.lastIndexOf("projects");
    const hasProjectSegment = projectsIndex >= 0 && projectsIndex < parts.length - 2;
    const projectsPath = hasProjectSegment ? parts.slice(0, projectsIndex + 1).join(path.sep) || path.sep : root;
    const projectDir = hasProjectSegment ? parts.slice(0, projectsIndex + 2).join(path.sep) || path.sep : path.dirname(filePath);
    projectDirs.add(projectDir);
    files.push({ filePath, projectDir, projectsPath });
  }, warnings);
}

function walk(root: string, maxDepth: number, onFile: (path: string) => void, warnings: string[], depth = 0): void {
  if (depth > maxDepth) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    // One unreadable folder must not hide the sessions next to it.
    warnings.push(`Unable to read Claude Code folder ${root}: ${errorMessage(error)}`);
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, maxDepth, onFile, warnings, depth + 1);
    } else if (entry.isFile()) {
      onFile(fullPath);
    }
  }
}

function claudeFileToUsages(file: ClaudeSessionFile, index: number, options: ClaudeAdapterOptions, usageSelection: ClaudeUsageSelection): NormalizedUsage[] {
  const breakdown = readClaudeBreakdown(file.filePath, usageSelection);
  const segments = segmentClaudeBreakdownByDayAndModel(breakdown);
  return segments.map(({ breakdown: segment, suffix }) => claudeBreakdownToUsage(file, index, options, segment, suffix));
}

function claudeBreakdownToUsage(file: ClaudeSessionFile, index: number, options: ClaudeAdapterOptions, breakdown: ClaudeSessionBreakdown, idSuffix = ""): NormalizedUsage {
  const id = breakdown.id ?? (path.basename(file.filePath).replace(/\.jsonl$/i, "") || `claude-session-${index}`);
  const fallbackCwd = inferProjectPath(file.projectDir, file.projectsPath);
  const cwd = breakdown.cwd ?? fallbackCwd;
  const repo = resolveRepoInfo(cwd, options.config);
  const warnings = [...repo.warnings, ...breakdown.warnings];
  // Older transcripts report cache_creation_input_tokens without the ephemeral 5m/1h split; keep
  // that remainder unclassified (pricing applies its documented default) instead of inventing a split.
  const unknownTtlCacheWrites = Math.max(breakdown.cacheCreationInputTokens - breakdown.cacheCreationInputTokens5m - breakdown.cacheCreationInputTokens1h, 0);
  if (unknownTtlCacheWrites > 0) warnings.push("claude_cache_write_ttl_unknown");
  const entrypoint = breakdown.entrypoint ?? inferClaudeEntrypointFromPath(file.filePath);
  if (!breakdown.cwd) warnings.push("repo_inferred_from_claude_project_dir");
  if (!breakdown.model && breakdown.usageCount === 0 && breakdown.syntheticZeroUsageCount > 0) warnings.push("claude_synthetic_zero_usage");
  const hasTokenBreakdown = breakdown.totalTokens > 0 && breakdown.usageCount > 0;
  const serviceTierSummary = summarizeClaudeServiceTier(breakdown.serviceTiers, breakdown.serviceSpeeds);
  const serviceSpeedSummary = summarizeServiceTiers(breakdown.serviceSpeeds, "Claude usage.speed");
  const usage: NormalizedUsage = {
    id: `${id}${idSuffix}`,
    sourceClient: "claude",
    sourceApp: claudeSourceAppLabel(entrypoint),
    sourceAppRaw: entrypoint,
    sourcePath: file.filePath,
    repoRoot: repo.repoRoot,
    worktreeRoot: repo.worktreeRoot,
    repoName: repo.repoName,
    cwd,
    gitRemoteUrl: repo.gitRemoteUrl,
    gitBranch: repo.gitBranch ?? breakdown.gitBranch,
    title: breakdown.title,
    startedAt: breakdown.startedAt,
    endedAt: breakdown.endedAt,
    model: breakdown.model,
    provider: "anthropic",
    inputTokens: breakdown.inputTokens,
    cachedInputTokens: breakdown.cachedInputTokens,
    cacheCreationInputTokens: breakdown.cacheCreationInputTokens,
    cacheCreationInputTokens5m: breakdown.cacheCreationInputTokens5m,
    cacheCreationInputTokens1h: breakdown.cacheCreationInputTokens1h,
    outputTokens: breakdown.outputTokens,
    reasoningTokens: 0,
    reasoningOutputTokens: 0,
    totalTokens: breakdown.totalTokens,
    tokenAggregationMethod: hasTokenBreakdown ? "direct_usage" : "unknown",
    tokenConfidence: hasTokenBreakdown ? "high" : "low",
    tokenSnapshotCount: breakdown.usageCount,
    estimatedCostUsd: undefined,
    messageCount: breakdown.messageCount,
    rawTokenTotal: hasTokenBreakdown ? breakdown.totalTokens : undefined,
    warnings: hasTokenBreakdown ? warnings : [...warnings, breakdown.localCommandsOnly ? "claude_local_commands_only" : "missing_token_breakdown"],
    durationMs: durationMs(breakdown.startedAt, breakdown.endedAt),
    rawEventCount: breakdown.rawEventCount,
    parseStatus: breakdown.parseStatus,
    parseErrors: breakdown.parseErrors,
    detectedSurface: claudeSurface(entrypoint),
    surfaceConfidence: "medium",
    surfaceReason: entrypoint ? `Claude Code entrypoint: ${entrypoint}` : "Claude Code transcript",
    serviceTier: serviceTierSummary.serviceTier,
    serviceTierSource: serviceTierSummary.serviceTier ? "session_usage" : undefined,
    serviceTierConfidence: serviceTierSummary.serviceTier ? "high" : undefined,
    serviceTierDetail: serviceTierSummary.serviceTierDetail,
    sourceMetadata: breakdown.serviceTiers.length || breakdown.serviceSpeeds.length || breakdown.cacheCreationInputTokens5m > 0 || breakdown.cacheCreationInputTokens1h > 0 || unknownTtlCacheWrites > 0
      ? {
        claude: {
          serviceTiers: breakdown.serviceTiers,
          speeds: breakdown.serviceSpeeds,
          serviceTier: serviceTierSummary.serviceTier,
          speed: serviceSpeedSummary.serviceTier,
          cacheCreationInputTokens5m: breakdown.cacheCreationInputTokens5m,
          cacheCreationInputTokens1h: breakdown.cacheCreationInputTokens1h,
          ...(unknownTtlCacheWrites > 0 ? { cacheCreationInputTokensUnknownTtl: unknownTtlCacheWrites } : {}),
        },
      }
      : undefined,
    userPromptCount: breakdown.userPromptCount,
    assistantMessageCount: breakdown.assistantMessageCount,
    toolCallCount: breakdown.toolCallCount,
    shellCommandCount: breakdown.shellCommandCount,
    failedToolCallCount: breakdown.failedToolCallCount,
    nonZeroCommandEvents: 0,
    importantCommandFailures: 0,
    harmlessNonZeroEvents: 0,
    exploratoryMisses: 0,
    repeatedFailureClusters: 0,
    commandIssueSeverity: breakdown.failedToolCallCount > 0 ? "warning" : "none",
    commandIssueImpact: breakdown.failedToolCallCount > 0 ? "medium" : "none",
    topFailureType: breakdown.failedToolCallCount > 0 ? "unknown" : undefined,
    commandIssueSamples: [],
    fileReadCount: breakdown.fileReadCount,
    fileEditCount: breakdown.fileEditCount,
    promptTimeline: breakdown.promptTimeline,
    sessionOutcome: inferOutcome(breakdown),
  };
  const requests: PricingRequest[] = breakdown.usageEvents.map((event) => {
    const model = event.model ?? breakdown.model;
    const normalized = model ? normalizePricingModelId(model) : undefined;
    // Opus 4.6 ignores fast speed and runs at Standard rates. Other fast requests
    // require a published fast-mode card rather than inheriting Standard pricing.
    const pricingModel = normalized && normalizedServiceTier(event.usage.speed) === "fast"
      && !normalized.includes("fast-mode") && !/^claude-opus-4-6(?:$|-)/.test(normalized)
      ? `${normalized}-fast-mode` : model;
    const totals = emptyBreakdown();
    applyUsage(totals, event.usage);
    return {
      ordinal: event.ordinal,
      signals: event.signals,
      model: pricingModel, inputTokens: totals.inputTokens, cachedInputTokens: totals.cachedInputTokens,
      cacheCreationInputTokens: totals.cacheCreationInputTokens, cacheCreationInputTokens5m: totals.cacheCreationInputTokens5m,
      cacheCreationInputTokens1h: totals.cacheCreationInputTokens1h, outputTokens: totals.outputTokens,
      reasoningTokens: 0, requestInputTokens: hasInputTokenCount(event.usage) ? totals.inputTokens : undefined,
      timestamp: event.timestamp, sourceClient: "claude",
    };
  });
  const estimate = hasTokenBreakdown ? priceRequests(requests, options.pricing) : undefined;
  return {
    ...usage,
    // No model request ran, so $0 is known rather than assumed.
    estimatedCostUsd: breakdown.localCommandsOnly ? 0 : estimate?.costUsd,
    unpricedTokens: estimate?.unpricedTokens,
    pricingRequests: hasTokenBreakdown ? requests : undefined,
    // Day/model segments are usually single-model; slices only add information when fast mode or models mix.
    modelUsage: estimate?.modelUsage && estimate.modelUsage.length > 1 ? estimate.modelUsage : undefined,
    warnings: [...new Set([...usage.warnings, ...(estimate ? pricingNotes(estimate) : breakdown.localCommandsOnly ? [] : ["unknown_pricing"])])],
  };
}

function inferClaudeEntrypointFromPath(filePath: string): string | undefined {
  return filePath.split(path.sep).includes("local-agent-mode-sessions") ? "local-agent" : undefined;
}

function readClaudeBreakdown(filePath: string, usageSelection: ClaudeUsageSelection): ClaudeSessionBreakdown {
  try {
    const transcript = usageSelection.transcripts.get(filePath) ?? readClaudeTranscript(filePath);
    const { breakdown, usages, signalRecords } = transcript;
    usageSelection.transcripts.delete(filePath);
    readPreviews(filePath, transcript);
    // Which copied messages count here depends on the other files in the scan. Session IDs must not, so days and models
    // come from this transcript alone, taking each repeated message once.
    const seen = new Set<string>();
    const own = [...usages.entries()].filter(([, { dedupKey }]) => !dedupKey || (!seen.has(dedupKey) && seen.add(dedupKey)));
    const anchors = inferredEventAnchors(own.map(([, usage]) => usage));
    breakdown.spansActivity = new Set(own.map(([, { model }], position) => activityKey(anchors[position], model))).size > 1;
    for (const [position, [index, { timestamp, model }]] of own.entries()) {
      const usage = usageSelection.usageByOccurrence.get(occurrenceKey(filePath, index));
      if (!usage) continue;
      applyUsage(breakdown, usage);
      breakdown.usageEvents.push({ ordinal: breakdown.usageEvents.length, timestamp, model, usage, anchor: anchors[position] });
    }
    attachSignals(signalRecords, breakdown.usageEvents, breakdown.cwd ?? "", true, usageSelection.signalIds);
    breakdown.totalTokens = breakdown.inputTokens + breakdown.outputTokens;
    return breakdown;
  } catch (error) {
    const message = `unable_to_read_session_file:${errorMessage(error)}`;
    return { ...emptyBreakdown(), parseStatus: "failed", parseErrors: [message], warnings: [message] };
  }
}

const claudeTranscriptCacheVersion = "claude-transcript-v2";

/** Parsed once per file change. The entry is replaced when the file grows, so the cache holds one per transcript. */
function readClaudeTranscript(filePath: string): ClaudeTranscript {
  const { size, mtimeMs } = fs.statSync(filePath);
  const cacheKey = { version: claudeTranscriptCacheVersion, filePath: path.resolve(filePath) };
  const cached = readJsonCache<{ size: number; mtimeMs: number; transcript: ClaudeTranscript }>("claude-session", cacheKey);
  if (cached?.size === size && cached.mtimeMs === mtimeMs) return cached.transcript;
  const transcript = parseClaudeTranscript(filePath);
  writeJsonCache("claude-session", cacheKey, { size, mtimeMs, transcript });
  return transcript;
}

/** Fill in the title and prompt previews from the transcript itself. */
function readPreviews(filePath: string, { breakdown, previews, title }: ClaudeTranscript): void {
  if (!previews.length && !title) return;
  try {
    const file = fs.openSync(filePath, "r");
    try {
      const recordAt = ({ offset, length }: LinePosition) => {
        const line = Buffer.alloc(length);
        fs.readSync(file, line, 0, length, offset);
        return firstObject(JSON.parse(line.toString("utf8").trim())) as ClaudeRecord | undefined;
      };
      if (title) breakdown.title = stringValue(recordAt(title)?.aiTitle);
      for (const position of previews) {
        const item = promptPreview(recordAt(position));
        if (item) breakdown.promptTimeline.push(item);
      }
    } finally {
      fs.closeSync(file);
    }
  } catch {
    // The file changed or went away during this scan. Its usage stands, and the next scan reads it again.
  }
}

function parseClaudeTranscript(filePath: string): ClaudeTranscript {
  const breakdown = emptyBreakdown();
  const usages: ClaudeTranscript["usages"] = [];
  const signalRecords: unknown[] = [];
  const previews: LinePosition[] = [];
  let title: LinePosition | undefined;
  const commands = localCommandCheck();
  for (const { line, lineNumber, offset, length } of readLines(filePath)) {
    if (line === undefined) {
      breakdown.parseErrors.push(`jsonl_line_${lineNumber}:line is larger than 256 MB`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      // The parser's own message quotes the line, which can hold anything.
      breakdown.parseErrors.push(`jsonl_line_${lineNumber}:invalid_json`);
      continue;
    }
    const record = firstObject(parsed) as ClaudeRecord | undefined;
    if (!record) {
      breakdown.parseErrors.push(`jsonl_line_${lineNumber}:not_a_record`);
      continue;
    }
    breakdown.rawEventCount += 1;
    commands.add(record);
    applyClaudeRecord(breakdown, usages, record);
    if (!title && stringValue(record.aiTitle)) title = { offset, length };
    if (previews.length < 80 && promptPreview(record)) previews.push({ offset, length });
    const signal = claudeSignalRecord(record);
    if (signal) signalRecords.push(signal);
  }
  breakdown.parseStatus = breakdown.parseErrors.length ? (breakdown.rawEventCount ? "partial" : "failed") : "ok";
  breakdown.localCommandsOnly = !breakdown.parseErrors.length && commands.only();
  // Signals attach to usage events only.
  return { breakdown, usages, signalRecords: usages.length ? fingerprintClaudeSignals(signalRecords, breakdown.cwd ?? "") : [], previews, title };
}

/** Non-empty lines, read in pieces so a long transcript is never held as one string. A line over the limit is skipped and has no text. */
function* readLines(filePath: string): Generator<LinePosition & { line: string | undefined; lineNumber: number }> {
  const file = fs.openSync(filePath, "r");
  try {
    let pending: Buffer[] = [];
    let pendingBytes = 0;
    let lineNumber = 0;
    let offset = 0;
    const finish = (part: Buffer) => {
      lineNumber += 1;
      const length = pendingBytes + part.length;
      const line = length > maxLineBytes ? undefined : (pending.length ? Buffer.concat([...pending, part]) : part).toString("utf8").trim();
      const next = { line, lineNumber, offset, length };
      offset += length + 1;
      pending = [];
      pendingBytes = 0;
      return next;
    };
    for (;;) {
      const chunk = Buffer.allocUnsafe(1024 * 1024);
      const size = fs.readSync(file, chunk);
      if (!size) break;
      let start = 0;
      for (let end = chunk.subarray(0, size).indexOf(10); end >= 0; end = chunk.subarray(0, size).indexOf(10, start)) {
        const next = finish(chunk.subarray(start, end));
        if (next.line !== "") yield next;
        start = end + 1;
      }
      if (start < size) {
        pendingBytes += size - start;
        if (pendingBytes > maxLineBytes) pending = [];
        else pending.push(chunk.subarray(start, size));
      }
    }
    const last = finish(Buffer.alloc(0));
    if (last.line !== "") yield last;
  } finally {
    fs.closeSync(file);
  }
}

// Bookkeeping that says nothing about a model request. Anything unlisted leaves the session a usage gap.
// `api-request-route` only names the configured provider: Claude Code writes it on opening a session, before any command runs.
const neutralClaudeRecords = new Set(["attachment", "cost-state", "data-flow-records", "last-prompt", "queue-operation", "session-owner", "mode", "permission-mode", "file-history-snapshot", "api-request-route", "atis-latch", "derived-from", "summary", "custom-title", "ai-title"]);
const localCommandTags = /<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat)>[\s\S]*?<\/\1>/g;

/** True only when every local command in the transcript finished with its own output, and nothing that reached, or tried to reach, a model. */
function localCommandCheck(): { add: (record: ClaudeRecord) => void; only: () => boolean } {
  let finished = false;
  let running = false;
  let other = false;
  return {
    add: (record) => {
      const type = stringValue(record.type) ?? "";
      if (other || neutralClaudeRecords.has(type)) return;
      const content = type === "user" ? firstObject(record.message)?.content : type === "system" && record.subtype === "local_command" ? record.content : undefined;
      const texts = Array.isArray(content) ? content.map((part) => firstObject(part)?.type === "text" ? stringValue(firstObject(part)?.text) : undefined) : [stringValue(content)];
      if (!texts.length || texts.some((text) => text === undefined || !text.trim() || text.replace(localCommandTags, "").trim())) {
        other = true;
        return;
      }
      for (const [, tag] of texts.join("\n").matchAll(localCommandTags)) {
        if (tag === "command-name") {
          if (running) other = true;
          running = true;
        } else if (tag!.startsWith("local-command-std")) {
          if (!running && !finished) other = true;
          running = false;
          finished = true;
        }
      }
    },
    only: () => finished && !running && !other,
  };
}

function applyClaudeRecord(breakdown: ClaudeSessionBreakdown, usages: ClaudeTranscript["usages"], record: ClaudeRecord): void {
  const timestamp = dateValue(record.timestamp);
  if (timestamp) {
    breakdown.startedAt = minDate(breakdown.startedAt, timestamp);
    breakdown.endedAt = maxDate(breakdown.endedAt, timestamp);
  }
  breakdown.id ??= stringValue(record.sessionId);
  breakdown.cwd ??= stringValue(record.cwd);
  breakdown.gitBranch ??= stringValue(record.gitBranch);
  breakdown.entrypoint ??= stringValue(record.entrypoint);
  breakdown.version ??= stringValue(record.version);

  const message = firstObject(record.message);
  const role = stringValue(message?.role) ?? stringValue(record.type);
  if (role === "user") breakdown.userPromptCount += 1;
  if (role === "assistant") breakdown.assistantMessageCount += 1;
  if (role === "user" || role === "assistant") breakdown.messageCount += 1;

  if (message) {
    const usage = firstObject(message.usage);
    const usageTokens = usage ? usageTotal(usage) : 0;
    const rawModel = stringValue(message.model);
    if (rawModel === "<synthetic>" && usage && usageTokens === 0) breakdown.syntheticZeroUsageCount += 1;
    const model = normalizeClaudeModel(message.model);
    if (model && (usageTokens > 0 || !breakdown.model)) breakdown.model = model;
    if (usage && usageTokens > 0) usages.push({ timestamp, model, dedupKey: usageDedupKey(record, message), usage: cloneUsage(usage) });
    applyContentSignals(breakdown, message.content);
  }

  if (looksFailedToolResult(record.toolUseResult)) breakdown.failedToolCallCount += 1;
}

function selectClaudeUsageOccurrences(files: ClaudeSessionFile[]): ClaudeUsageSelection {
  const usageByOccurrence = new Map<string, Record<string, unknown>>();
  const selectedByDedupKey = new Map<string, { occurrence: string; usage: Record<string, unknown> }>();

  // Keep a bounded set for the second pass; the rest is read again from the parse cache.
  const transcripts: ClaudeUsageSelection["transcripts"] = new Map();
  let remainingRecords = 200_000;
  for (const { filePath } of files) {
    let transcript: ClaudeTranscript;
    try {
      transcript = readClaudeTranscript(filePath);
    } catch {
      continue;
    }
    if (transcript.signalRecords.length <= remainingRecords) {
      transcripts.set(filePath, transcript);
      remainingRecords -= transcript.signalRecords.length;
    }

    for (const [index, { dedupKey, usage }] of transcript.usages.entries()) {
      const occurrence = occurrenceKey(filePath, index);
      if (!dedupKey) {
        usageByOccurrence.set(occurrence, usage);
        continue;
      }

      const selected = selectedByDedupKey.get(dedupKey);
      if (selected) {
        mergeUsageMax(selected.usage, usage);
      } else {
        selectedByDedupKey.set(dedupKey, { occurrence, usage: cloneUsage(usage) });
      }
    }
  }

  for (const selected of selectedByDedupKey.values()) {
    usageByOccurrence.set(selected.occurrence, selected.usage);
  }

  return { transcripts, usageByOccurrence, signalIds:new Set() };
}

function usageDedupKey(record: ClaudeRecord, message: Record<string, unknown>): string | undefined {
  const messageId = stringValue(message.id);
  const requestId = stringValue(record.requestId);
  if (!messageId || !requestId) return undefined;
  return `${requestId}:${messageId}`;
}

function occurrenceKey(filePath: string, usageIndex: number): string {
  return `${path.resolve(filePath)}:${usageIndex}`;
}

function hasInputTokenCount(usage: Record<string, unknown>): boolean {
  const value = usage.input_tokens;
  return (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value)) && Number(value) >= 0;
}

/** Only the usage fields that pricing reads. */
function cloneUsage(usage: Record<string, unknown>): Record<string, unknown> {
  const cacheCreation = firstObject(usage.cache_creation);
  return {
    input_tokens: hasInputTokenCount(usage) ? numberValue(usage.input_tokens) : undefined,
    cache_read_input_tokens: numberValue(usage.cache_read_input_tokens),
    cache_creation_input_tokens: numberValue(usage.cache_creation_input_tokens),
    cache_creation: cacheCreation
      ? {
        ephemeral_5m_input_tokens: numberValue(cacheCreation.ephemeral_5m_input_tokens),
        ephemeral_1h_input_tokens: numberValue(cacheCreation.ephemeral_1h_input_tokens),
      }
      : undefined,
    output_tokens: numberValue(usage.output_tokens),
    service_tier: stringValue(usage.service_tier),
    speed: stringValue(usage.speed),
  };
}

function mergeUsageMax(target: Record<string, unknown>, usage: Record<string, unknown>): void {
  const targetCacheCreation = firstObject(target.cache_creation) ?? {};
  const usageCacheCreation = firstObject(usage.cache_creation) ?? {};
  if (hasInputTokenCount(target) || hasInputTokenCount(usage)) target.input_tokens = Math.max(numberValue(target.input_tokens), numberValue(usage.input_tokens));
  target.cache_read_input_tokens = Math.max(numberValue(target.cache_read_input_tokens), numberValue(usage.cache_read_input_tokens));
  target.cache_creation_input_tokens = Math.max(numberValue(target.cache_creation_input_tokens), numberValue(usage.cache_creation_input_tokens));
  target.cache_creation = {
    ephemeral_5m_input_tokens: Math.max(numberValue(targetCacheCreation.ephemeral_5m_input_tokens), numberValue(usageCacheCreation.ephemeral_5m_input_tokens)),
    ephemeral_1h_input_tokens: Math.max(numberValue(targetCacheCreation.ephemeral_1h_input_tokens), numberValue(usageCacheCreation.ephemeral_1h_input_tokens)),
  };
  target.output_tokens = Math.max(numberValue(target.output_tokens), numberValue(usage.output_tokens));
  target.service_tier ??= stringValue(usage.service_tier);
  target.speed ??= stringValue(usage.speed);
}

function applyUsage(breakdown: ClaudeSessionBreakdown, usage: Record<string, unknown>): void {
  const input = numberValue(usage.input_tokens);
  const cacheRead = numberValue(usage.cache_read_input_tokens);
  const cacheCreationBreakdown = firstObject(usage.cache_creation);
  const cacheCreation5m = numberValue(cacheCreationBreakdown?.ephemeral_5m_input_tokens);
  const cacheCreation1h = numberValue(cacheCreationBreakdown?.ephemeral_1h_input_tokens);
  const splitCacheCreation = cacheCreation5m + cacheCreation1h;
  const cacheCreation = Math.max(numberValue(usage.cache_creation_input_tokens), splitCacheCreation);
  const output = numberValue(usage.output_tokens);
  breakdown.inputTokens += input + cacheRead + cacheCreation;
  breakdown.cachedInputTokens += cacheRead;
  breakdown.cacheCreationInputTokens += cacheCreation;
  breakdown.cacheCreationInputTokens5m += cacheCreation5m;
  breakdown.cacheCreationInputTokens1h += cacheCreation1h;
  breakdown.outputTokens += output;
  breakdown.usageCount += 1;
  pushUnique(breakdown.serviceTiers, normalizedServiceTier(usage.service_tier));
  pushUnique(breakdown.serviceSpeeds, normalizedServiceTier(usage.speed));
}

function segmentClaudeBreakdownByDayAndModel(breakdown: ClaudeSessionBreakdown): Array<{ breakdown: ClaudeSessionBreakdown; suffix: string }> {
  const events = breakdown.usageEvents;
  if (!breakdown.spansActivity || !events.length) return [{ breakdown, suffix: "" }];

  const groups = new Map<string, { day: string; model: string | undefined; events: ClaudeUsageEvent[]; anchors: string[] }>();
  for (const event of events) {
    const { anchor } = event;
    const day = dateKey(anchor);
    const key = activityKey(anchor, event.model);
    const existing = groups.get(key) ?? { day, model: event.model, events: [], anchors: [] };
    existing.events.push(event);
    if (anchor) existing.anchors.push(anchor);
    groups.set(key, existing);
  }

  return [...groups.values()]
    .sort((a, b) => a.day.localeCompare(b.day) || (a.model ?? "").localeCompare(b.model ?? ""))
    .map((group) => {
      const segment = cloneBreakdownMetadata(breakdown);
      segment.model = group.model ?? breakdown.model;
      // Untimed events are dated by their transcript neighbour so the segment stays inside date filters.
      segment.startedAt = group.anchors.sort()[0];
      segment.endedAt = group.anchors.at(-1);
      if (group.events.some((event) => !event.timestamp)) segment.warnings.push("claude_untimed_usage_dated_by_neighbour");
      // Day/model segments are built from usage-bearing assistant turns; do not duplicate user prompts across split segments.
      segment.assistantMessageCount = group.events.length;
      segment.messageCount = group.events.length;
      segment.rawEventCount = group.events.length;
      for (const event of group.events) {
        applyUsage(segment, event.usage);
        segment.usageEvents.push(event);
      }
      segment.totalTokens = segment.inputTokens + segment.outputTokens;
      return { breakdown: segment, suffix: `#${group.day}${group.model ? `#${group.model}` : ""}` };
    });
}

function cloneBreakdownMetadata(breakdown: ClaudeSessionBreakdown): ClaudeSessionBreakdown {
  return {
    ...emptyBreakdown(),
    id: breakdown.id,
    title: breakdown.title,
    cwd: breakdown.cwd,
    gitBranch: breakdown.gitBranch,
    entrypoint: breakdown.entrypoint,
    version: breakdown.version,
    parseStatus: breakdown.parseStatus,
    parseErrors: [...breakdown.parseErrors],
    warnings: [...breakdown.warnings, "claude_session_split_by_activity_day"],
  };
}

/**
 * Untimed usage events keep their place in the transcript: they inherit the day of the nearest
 * preceding timed event (or the next one when none precede) so splitting never drops their tokens.
 */
function inferredEventAnchors(events: Array<{ timestamp?: string | undefined }>): Array<string | undefined> {
  let anchor = events.find((event) => event.timestamp)?.timestamp;
  return events.map((event) => {
    if (event.timestamp) anchor = event.timestamp;
    return anchor;
  });
}

function activityKey(anchor: string | undefined, model: string | undefined): string {
  return `${dateKey(anchor)}\0${model ?? ""}`;
}

function dateKey(timestamp: string | undefined): string {
  return timestamp?.slice(0, 10) ?? "unknown-date";
}

function usageTotal(usage: Record<string, unknown>): number {
  const cacheCreation = firstObject(usage.cache_creation);
  return numberValue(usage.input_tokens)
    + numberValue(usage.cache_read_input_tokens)
    + Math.max(numberValue(usage.cache_creation_input_tokens), numberValue(cacheCreation?.ephemeral_5m_input_tokens) + numberValue(cacheCreation?.ephemeral_1h_input_tokens))
    + numberValue(usage.output_tokens);
}

function applyContentSignals(breakdown: ClaudeSessionBreakdown, content: unknown): void {
  if (!Array.isArray(content)) return;
  for (const item of content) {
    const object = firstObject(item);
    if (!object || object.type !== "tool_use") continue;
    breakdown.toolCallCount += 1;
    const name = stringValue(object.name)?.toLowerCase() ?? "";
    if (name === "bash") breakdown.shellCommandCount += 1;
    if (name === "read") breakdown.fileReadCount += 1;
    if (["edit", "multiedit", "write", "notebookedit"].includes(name)) breakdown.fileEditCount += 1;
  }
}

function emptyBreakdown(): ClaudeSessionBreakdown {
  return {
    id: undefined,
    title: undefined,
    cwd: undefined,
    gitBranch: undefined,
    entrypoint: undefined,
    version: undefined,
    startedAt: undefined,
    endedAt: undefined,
    model: undefined,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheCreationInputTokens5m: 0,
    cacheCreationInputTokens1h: 0,
    outputTokens: 0,
    totalTokens: 0,
    usageCount: 0,
    messageCount: 0,
    userPromptCount: 0,
    assistantMessageCount: 0,
    toolCallCount: 0,
    shellCommandCount: 0,
    failedToolCallCount: 0,
    fileReadCount: 0,
    fileEditCount: 0,
    rawEventCount: 0,
    parseStatus: "ok",
    parseErrors: [],
    promptTimeline: [],
    warnings: [],
    usageEvents: [],
    serviceTiers: [],
    serviceSpeeds: [],
    syntheticZeroUsageCount: 0,
    localCommandsOnly: false,
  };
}

/** The tier these Claude sessions recorded, "mixed" when they differ. It follows from the sessions alone, so a narrower window can state its own. */
export function claudeServiceTier(sessions: Pick<NormalizedUsage, "sourceClient" | "serviceTier">[]) {
  return summarizeServiceTiers(sessions.filter((session) => session.sourceClient === "claude").map((session) => session.serviceTier), "Claude session usage");
}

function summarizeClaudeServiceTier(serviceTiers: string[], speeds: string[]): { serviceTier?: string; serviceTierSource?: "session_usage"; serviceTierConfidence?: "high"; serviceTierDetail?: string } {
  const tierSummary = summarizeServiceTiers(serviceTiers, "Claude usage.service_tier");
  return tierSummary.serviceTier ? tierSummary : summarizeServiceTiers(speeds, "Claude usage.speed");
}

function summarizeServiceTiers(values: Array<string | undefined>, source: string): { serviceTier?: string; serviceTierSource?: "session_usage"; serviceTierConfidence?: "high"; serviceTierDetail?: string } {
  const uniqueValues = unique(values.filter((value): value is string => Boolean(value)));
  if (uniqueValues.length === 0) return {};
  if (uniqueValues.length === 1) {
    const serviceTier = uniqueValues[0];
    if (!serviceTier) return {};
    return {
      serviceTier,
      serviceTierSource: "session_usage",
      serviceTierConfidence: "high",
      serviceTierDetail: serviceTierDetail(source, uniqueValues),
    };
  }
  return {
    serviceTier: "mixed",
    serviceTierSource: "session_usage",
    serviceTierConfidence: "high",
    serviceTierDetail: serviceTierDetail(source, uniqueValues),
  };
}

function serviceTierDetail(source: string, values: string[]): string {
  return `${source}: ${unique(values).join(", ")}`;
}

function normalizedServiceTier(value: unknown): string | undefined {
  const tier = stringValue(value)?.trim().toLowerCase();
  return tier || undefined;
}

function pushUnique(target: string[], value: string | undefined): void {
  if (value && !target.includes(value)) target.push(value);
}

function promptPreview(record: ClaudeRecord | undefined): PromptTimelineItem | undefined {
  const message = firstObject(record?.message);
  const role = stringValue(message?.role) ?? stringValue(record?.type);
  const text = message && (role === "user" || role === "assistant") ? extractClaudeMessageText(message.content) : undefined;
  return text && (role === "user" || role === "assistant") ? { role, text: normalizeTimelineText(text), timestamp: dateValue(record?.timestamp) } : undefined;
}

function extractClaudeMessageText(content: unknown): string | undefined {
  if (typeof content === "string" && content.trim()) return content;
  if (!Array.isArray(content)) return undefined;
  const parts = content
    .flatMap((item) => {
      if (typeof item === "string") return [item];
      const object = firstObject(item);
      if (!object || object.type !== "text") return [];
      const text = stringValue(object.text);
      return text ? [text] : [];
    })
    .filter((item) => item.trim());
  return parts.length ? parts.join("\n") : undefined;
}

function normalizeTimelineText(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 1000);
}

function inferProjectPath(projectDir: string, projectsPath: string): string {
  const name = path.basename(projectDir);
  if (name.startsWith("-")) {
    return `${path.sep}${name.slice(1).split("-").filter(Boolean).join(path.sep)}`;
  }
  const relative = path.relative(projectsPath, projectDir);
  return relative && !relative.startsWith("..") ? path.join(projectsPath, relative) : projectDir;
}

function inferOutcome(breakdown: ClaudeSessionBreakdown): NormalizedUsage["sessionOutcome"] {
  if (breakdown.parseStatus === "failed") return "failed";
  if (breakdown.failedToolCallCount > 0) return "partial";
  if (breakdown.fileEditCount > 0) return "completed";
  if (breakdown.shellCommandCount > 0) return "setup_debugging";
  if (breakdown.userPromptCount > 0 || breakdown.assistantMessageCount > 0) return "research_only";
  return "unknown";
}

function claudeSurface(entrypoint: string | undefined): NormalizedUsage["detectedSurface"] {
  const value = entrypoint?.toLowerCase() ?? "";
  if (value.includes("vscode")) return "vscode_extension";
  if (value.includes("local-agent") || value.includes("desktop")) return "local_agent";
  return "terminal_cli";
}

function claudeSourceAppLabel(entrypoint: string | undefined): string {
  const value = entrypoint?.toLowerCase() ?? "";
  if (value.includes("vscode")) return "VS Code";
  if (value.includes("local-agent") || value.includes("desktop")) return "Claude Desktop App";
  if (value === "cli" || value.includes("terminal")) return "Terminal";
  return "Claude Code";
}

function defaultClaudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR?.split(",").map((item) => item.trim()).filter(Boolean)[0] ?? path.join(os.homedir(), ".claude");
}

function defaultDesktopSessionRoots(): string[] {
  const home = os.homedir();
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return [
    path.join(home, "Library", "Application Support", "Claude", "local-agent-mode-sessions"),
    path.join(xdg, "Claude", "local-agent-mode-sessions"),
  ];
}

function uniqueSessionFiles(files: ClaudeSessionFile[]): ClaudeSessionFile[] {
  const seen = new Set<string>();
  return files.filter((file) => {
    const key = path.resolve(file.filePath);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function countHistoryEntries(historyPath: string): number {
  if (!fs.existsSync(historyPath)) return 0;
  let entryCount = 0;
  try {
    for (const line of fs.readFileSync(historyPath, "utf8").split(/\r?\n/).filter(Boolean)) {
      try {
        JSON.parse(line);
        entryCount += 1;
      } catch {
        continue;
      }
    }
  } catch {
    return entryCount;
  }
  return entryCount;
}

function firstObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberValue(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && Number.isFinite(Number(value))) return Number(value);
  return 0;
}

function normalizeClaudeModel(value: unknown): string | undefined {
  const model = stringValue(value);
  if (!model || model === "<synthetic>") return undefined;
  return model;
}

function dateValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function minDate(current: string | undefined, candidate: string): string {
  return !current || candidate < current ? candidate : current;
}

function maxDate(current: string | undefined, candidate: string): string {
  return !current || candidate > current ? candidate : current;
}

function durationMs(startedAt: string | undefined, endedAt: string | undefined): number | undefined {
  if (!startedAt || !endedAt) return undefined;
  const start = new Date(startedAt).getTime();
  const end = new Date(endedAt).getTime();
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : undefined;
}

function looksFailedToolResult(value: unknown): boolean {
  const object = firstObject(value);
  if (!object) return false;
  if (object.is_error === true || object.error === true) return true;
  const exitCode = numberValue(object.exit_code ?? object.exitCode ?? object.status_code ?? object.statusCode);
  if (exitCode !== 0) return true;
  const status = stringValue(object.status)?.toLowerCase();
  return status === "failed" || status === "error";
}

function safeMtimeMs(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}
