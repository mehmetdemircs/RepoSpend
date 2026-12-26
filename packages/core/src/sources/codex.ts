import { attachSignals, codexSignalRecord } from "../efficiency.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { withSqliteSnapshot } from "./sqlite-snapshot.js";
import { hasTokenSplit, type CommandCategory, type CommandIssueClassification, type CommandIssueImpact, type CommandIssueSample, type CommandIssueSeverity, type CompactionStats, type NormalizedUsage, type PricingRequest, type PromptTimelineItem, type RepoSpendConfig, type SourceStatus } from "@repospend/types";
import { hasJsonCache, readJsonCache, writeJsonCache } from "../cache.js";
import type { PricingTable } from "../pricing.js";
import { priceRequests, pricingNotes, type PricedRequests } from "./pricing-requests.js";
import { resolveRepoInfo } from "../repo.js";
import { countParseIssues, isUnreadable, maxLineBytes } from "./parse-issues.js";
import { errorMessage, isoFromEpochMs } from "./request-session.js";
import { frictionAnalyzer, type CommandIssue } from "./agent-friction.js";
import { tokenCollector, type CodexRequestUsage, type CodexTokenAggregation } from "./codex-token.js";
import type { SourceScanWindow } from "./index.js";

interface CodexThreadRow {
  id?: unknown;
  rollout_path?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
  cwd?: unknown;
  title?: unknown;
  model_provider?: unknown;
  model?: unknown;
  tokens_used?: unknown;
  source?: unknown;
  thread_source?: unknown;
}

type ImportedModel = { model: string; provider: string | undefined };

// v4: request usages carry timestamps for historical repricing. v16: and the provider and model active when they were logged.
const codexSessionCacheVersion = "codex-session-v16";

interface SessionTokenBreakdown extends CodexTokenAggregation {
  id: string | undefined;
  cwd: string | undefined;
  title: string | undefined;
  startedAt: string | undefined;
  endedAt: string | undefined;
  model: string | undefined;
  provider: string | undefined;
  messageCount: number;
  source: string | undefined;
  originator: string | undefined;
  threadSource: string | undefined;
  rawEventCount: number;
  parseStatus: "ok" | "partial" | "failed";
  parseErrors: string[];
  userPromptCount: number;
  assistantMessageCount: number;
  toolCallCount: number;
  shellCommandCount: number;
  failedToolCallCount: number;
  commandIssues: CommandIssue[];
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
  promptTimeline: PromptTimelineItem[];
  compaction: CompactionStats;
  warnings: string[];
}

export interface CodexAdapterOptions {
  codexHome?: string;
  config?: RepoSpendConfig;
  scanWindow?: SourceScanWindow;
  pricing: PricingTable;
  /** From prepareCodexScan. Compressed transcripts can only be read ahead of the synchronous scan. */
  prepared?: CodexPreparation;
}

interface CodexThread {
  row: CodexThreadRow;
  copies: string[];
}

/** The files one scan needs, chosen before any transcript is read. */
interface CodexScanPlan {
  /** Undefined when the SQLite state has no usable threads table. */
  threads: CodexThread[] | undefined;
  /**
   * Transcripts no SQLite thread accounts for by name, by file name without extensions. Files outside the window are
   * listed only when renamed, since only their content says which session they belong to. That includes renamed
   * archived files, which count only as copies of a session known from SQLite or the sessions folder.
   */
  standalone: Map<string, { copies: string[]; inWindow: boolean }>;
  /** Every transcript by the thread ID in its name, to find the other copies of a session a renamed file turns out to hold. */
  byRolloutId: Map<string, string[]>;
  archivedPaths: Set<string>;
  /** SQLite threads that are not part of this window. A renamed copy written inside it brings its thread back. */
  outsideWindow: Map<string, CodexThread>;
  sessionFileCount: number;
  warnings: string[];
}

export interface CodexPreparation {
  plan: CodexScanPlan;
  /** Transcripts already read: every compressed one, and plain ones read to learn their session. */
  read: Map<string, SessionTokenBreakdown>;
}

export interface CodexScanResult {
  source: SourceStatus;
  sessions: NormalizedUsage[];
  stats: CodexScanStats;
}

export interface CodexScanStats {
  sourceId: "codex";
  sourceLabel: "Codex";
  homePath: string;
  codexHome: string;
  statePath: string;
  sessionsPath: string;
  stateExists: boolean;
  sessionsExists: boolean;
  sessionFileCount: number;
  sessionsImported: number;
  parseFailureCount: number;
  unreadableFileCount: number;
  serviceTier?: string | undefined;
  serviceTierSource?: "current_config" | undefined;
  serviceTierConfidence?: "medium" | undefined;
  serviceTierDetail?: string | undefined;
  lastScannedAt: string;
}

export function scanCodex(options: CodexAdapterOptions): CodexScanResult {
  const codexHome = options.codexHome ?? path.join(os.homedir(), ".codex");
  const statePath = path.join(codexHome, "state_5.sqlite");
  const sessionsPath = path.join(codexHome, "sessions");
  const configPath = path.join(codexHome, "config.toml");
  const configExists = fs.existsSync(configPath);
  const serviceTier = readCodexServiceTier(configPath);
  const sessions: NormalizedUsage[] = [];

  const stateExists = fs.existsSync(statePath);
  const sessionsExists = fs.existsSync(sessionsPath);
  const plan = options.prepared?.plan ?? planCodexScan(options);
  if (!options.prepared) includeRenamedCopies(plan, options);
  const warnings = [...plan.warnings];

  const threadIds = new Set(plan.threads?.map(({ row }) => stringValue(row.id)));
  const renamed = new Map<string, Transcript[]>();
  // A renamed or copied transcript keeps its session ID, so the best of all its copies stands for them.
  const standalone = new Map<string, { copies: Transcript[]; inWindow: boolean; active: boolean }>();
  for (const [name, { copies, inWindow }] of plan.standalone) {
    const read = copies.map((filePath) => readTranscript(filePath, options));
    // A copy too damaged to name its session belongs with the others under its file name.
    const named = read.find(({ breakdown }) => breakdown.id)?.breakdown.id ?? name;
    for (const copy of read) {
      const id = copy.breakdown.id ?? named;
      if (threadIds.has(id) || plan.outsideWindow.has(id)) renamed.set(id, [...(renamed.get(id) ?? []), copy]);
      else {
        const found = standalone.get(id);
        standalone.set(id, {
          copies: [...(found?.copies ?? []), copy],
          inWindow: inWindow || Boolean(found?.inWindow),
          active: !plan.archivedPaths.has(copy.filePath) || Boolean(found?.active),
        });
      }
    }
  }
  if (plan.threads) {
    const importedModels = readImportedModelMap(codexHome, warnings);
    const toSession = ({ row, copies }: CodexThread, index: number) => {
      const known = copies.map((filePath) => readTranscript(filePath, options));
      const copy = pickCopy([...known, ...(renamed.get(stringValue(row.id) ?? "") ?? []).filter(({ filePath }) => !copies.includes(filePath))]);
      return threadToUsage(row, index, copy ?? { filePath: "", breakdown: emptyBreakdown() }, options, importedModels);
    };
    const threadSessions = plan.threads.map(toSession);
    const parents = parentsOutsideWindow(plan).map(toSession);
    const rows = plan.threads.map(({ row }) => row);
    // A thread read only because its file changed counts when its recorded activity reaches the window.
    sessions.push(...attributeSubagentsToParentSurfaces(threadSessions, rows, parents).filter(({ endedAt }, index) =>
      !rowIsBefore(rows[index]!, options.scanWindow) || Date.parse(endedAt ?? "") >= options.scanWindow!.fromMs!));
  }
  for (const [id, { copies, inWindow, active }] of standalone) {
    const copy = inWindow && active ? pickCopy(copies) : undefined;
    if (copy) sessions.push(standaloneToUsage(id, copy, options));
  }

  return {
    source: {
      id: "codex",
      label: "Codex",
      available: stateExists || sessionsExists,
      paths: configExists ? [statePath, sessionsPath, configPath] : [statePath, sessionsPath],
      warnings: [...warnings, ...codexSessionWarnings(sessions)],
      serviceTier,
      serviceTierSource: serviceTier ? "current_config" : undefined,
      serviceTierConfidence: serviceTier ? "medium" : undefined,
      serviceTierDetail: serviceTier ? `Current Codex config service_tier: ${serviceTier}` : undefined,
    },
    sessions,
    stats: {
      sourceId: "codex",
      sourceLabel: "Codex",
      homePath: codexHome,
      codexHome,
      statePath,
      sessionsPath,
      stateExists,
      sessionsExists,
      sessionFileCount: plan.sessionFileCount,
      sessionsImported: sessions.length,
      ...countParseIssues("codex", sessions)!,
      serviceTier,
      serviceTierSource: serviceTier ? "current_config" : undefined,
      serviceTierConfidence: serviceTier ? "medium" : undefined,
      serviceTierDetail: serviceTier ? `Current Codex config service_tier: ${serviceTier}` : undefined,
      lastScannedAt: new Date().toISOString(),
    },
  };
}

function readCodexServiceTier(configPath: string): string | undefined {
  try {
    const text = fs.readFileSync(configPath, "utf8");
    const match = text.match(/^\s*service_tier\s*=\s*["']?([^"'\s#]+)["']?/m);
    return match?.[1]?.trim().toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

interface Transcript {
  filePath: string;
  breakdown: SessionTokenBreakdown;
}

const damagedCopyWarning = "codex_damaged_copy_skipped:";

/** Source warnings about these sessions. They follow from the sessions alone, so a narrower window can state its own. */
export function codexSessionWarnings(sessions: Pick<NormalizedUsage, "sourceClient" | "sourcePath" | "warnings">[]): string[] {
  const own = sessions.filter((session) => session.sourceClient === "codex");
  const damaged = own.flatMap(({ sourcePath, warnings }) => warnings.filter((warning) => warning.startsWith(damagedCopyWarning))
    .map((warning) => `Unable to decompress ${warning.slice(damagedCopyWarning.length)}. Read its other copy at ${sourcePath} instead, so the newest activity may be missing.`));
  const unreadable = zstdSupported() ? 0 : own.filter((session) => isCompressed(session.sourcePath)).length;
  return [...damaged, ...(unreadable ? [`${unreadable} compressed Codex ${unreadable === 1 ? "session needs" : "sessions need"} Node.js 22.15+ or 23.8+ to read (.jsonl.zst). This is Node.js ${process.versions.node}. Update Node.js and rescan to include their token split and cost.`] : [])];
}

function readTranscript(filePath: string, options: CodexAdapterOptions): Transcript {
  return { filePath, breakdown: readSessionBreakdown(filePath, options.prepared) };
}

const parseRank = { ok: 2, partial: 1, failed: 0 };
/** More recorded usage wins, whatever the file's age: a newer copy can be cut short, and an older one can miss the latest turns. */
function moreComplete(a: Transcript, b: Transcript): boolean {
  const difference = a.breakdown.totalTokens - b.breakdown.totalTokens
    || parseRank[a.breakdown.parseStatus] - parseRank[b.breakdown.parseStatus]
    || a.breakdown.rawEventCount - b.breakdown.rawEventCount;
  return difference > 0 || (difference === 0 && a.filePath < b.filePath);
}

/**
 * An intact copy with usage beats any copy that could not be read to its end, even one that yielded more tokens: what
 * comes out of a damaged file cannot be checked. Without an intact copy, the most complete damaged one is still used.
 */
function pickCopy(copies: Transcript[]): Transcript | undefined {
  const plain = copies.filter(({ filePath }) => !isCompressed(filePath));
  const readable = !zstdSupported() && plain.length ? plain : copies;
  const undamaged = readable.filter(({ breakdown }) => !isUnreadable(breakdown));
  const intact = undamaged.some(({ breakdown }) => breakdown.parseStatus === "ok" && breakdown.totalTokens > 0);
  const best = (intact ? undamaged : readable).reduce<Transcript | undefined>((found, copy) => (found && !moreComplete(copy, found) ? found : copy), undefined);
  if (!best || isUnreadable(best.breakdown)) return best;
  const damaged = readable.filter(({ filePath, breakdown }) => isCompressed(filePath) && isUnreadable(breakdown)).map(({ filePath }) => damagedCopyWarning + filePath);
  return damaged.length ? { ...best, breakdown: { ...best.breakdown, warnings: [...best.breakdown.warnings, ...damaged] } } : best;
}

function planCodexScan(options: CodexAdapterOptions): CodexScanPlan {
  const codexHome = options.codexHome ?? path.join(os.homedir(), ".codex");
  const statePath = path.join(codexHome, "state_5.sqlite");
  const sessionsPath = path.join(codexHome, "sessions");
  const warnings: string[] = [];
  const stateExists = fs.existsSync(statePath);
  if (!stateExists) warnings.push(`Codex SQLite state not found at ${statePath}`);
  const sessionsExists = fs.existsSync(sessionsPath);
  if (!sessionsExists) warnings.push(`Codex sessions directory not found at ${sessionsPath}`);

  const sessionFiles = sessionsExists ? indexSessionFiles(sessionsPath, warnings) : new Map<string, string[]>();
  const rows = stateExists ? readThreadRows(statePath, warnings) : undefined;
  const archivedPath = path.join(codexHome, "archived_sessions");
  const archivedFiles = fs.existsSync(archivedPath) ? indexSessionFiles(archivedPath, warnings) : new Map<string, string[]>();
  // Codex compresses or archives a transcript without always updating the path stored in SQLite, and can leave a partial copy behind.
  const byRolloutId = groupByRolloutId([...sessionFiles, ...archivedFiles]);
  const files = new Map([...sessionFiles].map(([name, own]) => {
    const copies = (hasRolloutId(name) && byRolloutId.get(rolloutId(name))) || own;
    return [name, { copies, inWindow: mayOverlapScanWindow(copies, options.scanWindow) }];
  }));
  // Every transcript found, whatever the window, so the count is the same for a scan that was narrowed.
  const sessionFileCount = files.size;
  const archivedPaths = new Set([...archivedFiles.values()].flat());
  // Read whatever the window: any of them can be the best copy of a session inside it. Parsed files come from the cache.
  const renamedArchives = [...archivedFiles].filter(([name]) => !hasRolloutId(name))
    .map(([name, copies]) => [`archived_sessions/${name}`, { copies, inWindow: mayOverlapScanWindow(copies, options.scanWindow) }] as const);
  const candidates = [...[...files].filter(([name, { inWindow }]) => inWindow || !hasRolloutId(name)), ...renamedArchives];
  const found = { byRolloutId, archivedPaths, sessionFileCount, warnings };
  if (!rows) return { ...found, threads: undefined, standalone: new Map(candidates), outsideWindow: new Map() };

  const threads: CodexThread[] = [];
  const outsideWindow: CodexScanPlan["outsideWindow"] = new Map();
  for (const row of rows) {
    const id = stringValue(row.id);
    const recorded = stringValue(row.rollout_path);
    const plain = recorded?.replace(/\.zst$/i, "");
    const named = [...new Set([...(plain ? [plain, `${plain}.zst`].filter((filePath) => fs.existsSync(filePath)) : []), ...((id && byRolloutId.get(id)) || [])])];
    const found = named.length ? named : matchSessionPath(id, sessionFiles) ?? [];
    const thread = { row, copies: found.length || !recorded ? found : [recorded] };
    // SQLite can lag behind a transcript. Compression also refreshes a file's time, so only the content settles whether an
    // older thread belongs here. Files untouched since the window began cannot, and are never read.
    if (rowMatchesScanWindow(row, options.scanWindow) || (rowIsBefore(row, options.scanWindow) && found.length && mayOverlapScanWindow(found, options.scanWindow))) threads.push(thread);
    else if (id) outsideWindow.set(id, thread);
  }

  const importedIds = new Set(threads.map(({ row }) => stringValue(row.id)));
  const importedPaths = new Set(threads.flatMap(({ copies }) => copies.map(comparableSourcePath)));
  const standalone = new Map(candidates.filter(([name, { copies }]) => {
    const id = rolloutId(name);
    return !importedIds.has(id) && !importedIds.has(name) && !outsideWindow.has(id) && !copies.some((filePath) => importedPaths.has(comparableSourcePath(filePath)));
  }));
  return { ...found, threads, standalone, outsideWindow };
}

/** Threads outside the window that started a subagent inside it. They name its app, and are not part of the result. */
function parentsOutsideWindow({ threads, outsideWindow }: CodexScanPlan): CodexThread[] {
  const ids = new Set(threads?.map(({ row }) => codexParentThreadId(stringValue(row.source)) ?? ""));
  return [...ids].flatMap((id) => outsideWindow.get(id) ?? []);
}

/**
 * Only the content of a renamed transcript names its session, so this runs once those files can be read. It adds that
 * session's thread or its other copies, left out by their own age, and returns their files.
 */
function includeRenamedCopies(plan: CodexScanPlan, options: CodexAdapterOptions): string[] {
  const added: string[] = [];
  const threadIds = new Set(plan.threads?.map(({ row }) => stringValue(row.id)));
  const listed = new Set([...plan.standalone.values()].flatMap(({ copies }) => copies));
  for (const { copies, inWindow } of [...plan.standalone.values()]) {
    for (const filePath of copies) {
      const breakdown = readSessionBreakdown(filePath, options.prepared);
      options.prepared?.read.set(filePath, breakdown);
      const id = breakdown.id ?? "";
      const thread = plan.outsideWindow.get(id);
      if (thread) {
        if (!inWindow || !rowIsBefore(thread.row, options.scanWindow)) continue;
        plan.outsideWindow.delete(id);
        plan.threads?.push(thread);
        threadIds.add(id);
        added.push(...thread.copies);
      } else if (!threadIds.has(id)) {
        const others = (plan.byRolloutId.get(id) ?? []).filter((other) => !listed.has(other));
        // Either side can be the recent one: an old renamed file can still make an archived copy count.
        const recent = others.length > 0 && mayOverlapScanWindow(others, options.scanWindow);
        if (!others.length || !(inWindow || recent)) continue;
        for (const other of others) listed.add(other);
        plan.standalone.set(id, { copies: others, inWindow: recent });
        added.push(...others);
      }
    }
  }
  return added;
}

function readThreadRows(statePath: string, warnings: string[]): CodexThreadRow[] | undefined {
  try {
    return withSqliteSnapshot(statePath, (db) => {
      const tableNames = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>;
      if (!tableNames.some((table) => table.name === "threads")) {
        warnings.push("Codex SQLite state does not contain a threads table.");
        return undefined;
      }

      const columns = (db.prepare("PRAGMA table_info(threads)").all() as Array<{ name: string }>).map((column) => column.name);
      const selectedColumns = ["id", "rollout_path", "created_at", "updated_at", "cwd", "title", "model_provider", "model", "tokens_used", "source", "thread_source"].filter((column) => columns.includes(column));
      if (!selectedColumns.length) {
        warnings.push("Codex threads table has no recognized columns.");
        return undefined;
      }
      return db.prepare(`SELECT ${selectedColumns.map((column) => `"${column}"`).join(", ")} FROM threads`).all() as CodexThreadRow[];
    });
  } catch (error) {
    warnings.push(`Unable to read Codex SQLite state at ${statePath}: ${errorMessage(error)}`);
    return undefined;
  }
}

function attributeSubagentsToParentSurfaces(sessions: NormalizedUsage[], rows: CodexThreadRow[], parents: NormalizedUsage[]): NormalizedUsage[] {
  const sessionsById = new Map([...parents, ...sessions].map((session) => [session.id, session]));
  const parentIdsByChildId = new Map<string, string>();
  for (const row of rows) {
    const childId = stringValue(row.id);
    const parentId = codexParentThreadId(stringValue(row.source));
    if (childId && parentId) parentIdsByChildId.set(childId, parentId);
  }

  return sessions.map((session) => {
    if (session.sourceApp !== "Codex subagent") return session;
    const parent = sessionsById.get(parentIdsByChildId.get(session.id) ?? "");
    if (!parent || parent.sourceApp === "Codex subagent") return session;
    return {
      ...session,
      sourceApp: parent.sourceApp,
      sourceAppRaw: session.sourceAppRaw,
      surfaceReason: `subagent attributed to parent thread ${parent.id}: ${parent.surfaceReason}`,
    };
  });
}

function codexParentThreadId(source: string | undefined): string | undefined {
  if (!source?.trim().startsWith("{")) return undefined;
  try {
    const object = asRecord(JSON.parse(source));
    const subagent = asRecord(object?.subagent);
    const threadSpawn = asRecord(subagent?.thread_spawn);
    return stringValue(threadSpawn?.parent_thread_id);
  } catch {
    return undefined;
  }
}

function threadToUsage(row: CodexThreadRow, index: number, { filePath: sourcePath, breakdown: sessionBreakdown }: Transcript, options: CodexAdapterOptions, importedModels: Map<string, ImportedModel>): NormalizedUsage {
  const id = stringValue(row.id) ?? `codex-thread-${index}`;
  const dbTokens = parseTokenTotal(row.tokens_used);
  const cwd = stringValue(row.cwd) ?? sessionBreakdown.cwd ?? fallbackCwdFromPath(sourcePath);
  const repo = resolveRepoInfo(cwd, options.config);
  const inferredModel = stringValue(row.model) || sessionBreakdown.model ? undefined : importedModels.get(id);
  const model = stringValue(row.model) ?? sessionBreakdown.model ?? inferredModel?.model;
  const provider = sessionBreakdown.provider ?? inferredModel?.provider ?? stringValue(row.model_provider);
  const inputTokens = sessionBreakdown.inputTokens;
  const cachedInputTokens = sessionBreakdown.cachedInputTokens;
  const outputTokens = sessionBreakdown.outputTokens;
  const reasoningTokens = sessionBreakdown.reasoningTokens;
  const totalTokens = sessionBreakdown.totalTokens || dbTokens || inputTokens + outputTokens + reasoningTokens;
  const missingSplit = inputTokens + cachedInputTokens + outputTokens + reasoningTokens === 0;
  const warnings = [...repo.warnings, ...sessionBreakdown.warnings, ...(inferredModel ? ["model_inferred_from_import_source"] : [])];
  const threadSource = stringValue(row.thread_source) ?? sessionBreakdown.threadSource;
  const sourceAppRaw = codexSourceRaw(stringValue(row.source), sessionBreakdown.source, sessionBreakdown.originator, threadSource);
  const surface = detectSurface(sourceAppRaw, threadSource);
  const startedAt = dateValue(row.created_at) ?? sessionBreakdown.startedAt;
  // A resumed thread can log turns before Codex updates its row.
  const updatedAt = dateValue(row.updated_at);
  const endedAt = updatedAt && sessionBreakdown.endedAt && sessionBreakdown.endedAt > updatedAt ? sessionBreakdown.endedAt : updatedAt ?? sessionBreakdown.endedAt;
  const usage: NormalizedUsage = {
    id,
    sourceClient: "codex",
    sourceApp: codexSourceAppLabel(sourceAppRaw, threadSource),
    sourceAppRaw,
    sourcePath,
    repoRoot: repo.repoRoot,
    worktreeRoot: repo.worktreeRoot,
    repoName: repo.repoName,
    cwd,
    gitRemoteUrl: repo.gitRemoteUrl,
    gitBranch: repo.gitBranch,
    title: stringValue(row.title) ?? sessionBreakdown.title,
    startedAt,
    endedAt,
    model,
    provider,
    inputTokens,
    cachedInputTokens,
    cacheCreationInputTokens: sessionBreakdown.cacheCreationInputTokens,
    cacheCreationInputTokens30m: sessionBreakdown.cacheCreationInputTokens30m,
    cacheCreationInputTokens12h: sessionBreakdown.cacheCreationInputTokens12h,
    outputTokens,
    reasoningTokens,
    reasoningOutputTokens: reasoningTokens,
    totalTokens,
    tokenAggregationMethod: sessionBreakdown.tokenAggregationMethod === "unknown" && dbTokens > 0 ? "estimated" : sessionBreakdown.tokenAggregationMethod,
    tokenConfidence: sessionBreakdown.tokenAggregationMethod === "unknown" && dbTokens > 0 ? "low" : sessionBreakdown.tokenConfidence,
    tokenSnapshotCount: sessionBreakdown.tokenSnapshotCount,
    estimatedCostUsd: undefined,
    messageCount: sessionBreakdown.messageCount,
    rawTokenTotal: dbTokens || sessionBreakdown.totalTokens || undefined,
    warnings,
    codexHome: options.codexHome ?? path.join(os.homedir(), ".codex"),
    durationMs: durationMs(startedAt, endedAt),
    rawEventCount: sessionBreakdown.rawEventCount,
    parseStatus: sessionBreakdown.parseStatus,
    parseErrors: sessionBreakdown.parseErrors,
    detectedSurface: surface.surface,
    surfaceConfidence: surface.confidence,
    surfaceReason: surface.reason,
    userPromptCount: sessionBreakdown.userPromptCount,
    assistantMessageCount: sessionBreakdown.assistantMessageCount,
    toolCallCount: sessionBreakdown.toolCallCount,
    shellCommandCount: sessionBreakdown.shellCommandCount,
    failedToolCallCount: sessionBreakdown.failedToolCallCount,
    nonZeroCommandEvents: sessionBreakdown.nonZeroCommandEvents,
    importantCommandFailures: sessionBreakdown.importantCommandFailures,
    harmlessNonZeroEvents: sessionBreakdown.harmlessNonZeroEvents,
    exploratoryMisses: sessionBreakdown.exploratoryMisses,
    repeatedFailureClusters: sessionBreakdown.repeatedFailureClusters,
    commandIssueSeverity: sessionBreakdown.commandIssueSeverity,
    commandIssueImpact: sessionBreakdown.commandIssueImpact,
    topFailureType: sessionBreakdown.topFailureType,
    commandIssueSamples: sessionBreakdown.commandIssueSamples,
    fileReadCount: sessionBreakdown.fileReadCount,
    fileEditCount: sessionBreakdown.fileEditCount,
    promptTimeline: sessionBreakdown.promptTimeline,
    sessionOutcome: inferOutcome(sessionBreakdown),
    compaction: sessionBreakdown.compaction,
  };
  const estimate = sessionBreakdown.requestUsages.length ? sessionEstimate(sessionBreakdown.requestUsages, model, provider, options.pricing) : undefined;
  return {
    ...usage,
    estimatedCostUsd: estimate?.result.costUsd,
    unpricedTokens: estimate?.result.unpricedTokens,
    modelUsage: estimate?.result.modelUsage,
    pricingRequests: repricingRequests(usage.tokenAggregationMethod, estimate?.pricingRequests),
    warnings: [...new Set([...warnings, ...(missingSplit ? ["missing_token_breakdown", "unknown_pricing"] : []), ...(estimate ? pricingNotes(estimate.result) : [])])],
  };
}

function standaloneToUsage(id: string, { filePath: sourcePath, breakdown }: Transcript, options: CodexAdapterOptions): NormalizedUsage {
  const cwd = breakdown.cwd ?? fallbackCwdFromPath(sourcePath);
  const repo = resolveRepoInfo(cwd, options.config);
  const model = breakdown.model;
  const provider = breakdown.provider ?? providerForModel(model ?? "");
  const sourceAppRaw = codexSourceRaw(undefined, breakdown.source, breakdown.originator, breakdown.threadSource);
  const surface = detectSurface(sourceAppRaw, breakdown.threadSource);
  const usage: NormalizedUsage = {
    id: breakdown.id ?? id,
    sourceClient: "codex",
    sourceApp: codexSourceAppLabel(sourceAppRaw, breakdown.threadSource),
    sourceAppRaw,
    sourcePath,
    repoRoot: repo.repoRoot,
    worktreeRoot: repo.worktreeRoot,
    repoName: repo.repoName,
    cwd,
    gitRemoteUrl: repo.gitRemoteUrl,
    gitBranch: repo.gitBranch,
    title: breakdown.title,
    startedAt: breakdown.startedAt,
    endedAt: breakdown.endedAt,
    model,
    provider,
    inputTokens: breakdown.inputTokens,
    cachedInputTokens: breakdown.cachedInputTokens,
    cacheCreationInputTokens: breakdown.cacheCreationInputTokens,
    cacheCreationInputTokens30m: breakdown.cacheCreationInputTokens30m,
    cacheCreationInputTokens12h: breakdown.cacheCreationInputTokens12h,
    outputTokens: breakdown.outputTokens,
    reasoningTokens: breakdown.reasoningTokens,
    reasoningOutputTokens: breakdown.reasoningTokens,
    totalTokens: breakdown.totalTokens,
    tokenAggregationMethod: breakdown.tokenAggregationMethod,
    tokenConfidence: breakdown.tokenConfidence,
    tokenSnapshotCount: breakdown.tokenSnapshotCount,
    estimatedCostUsd: undefined,
    messageCount: breakdown.messageCount,
    rawTokenTotal: breakdown.totalTokens || undefined,
    warnings: [...repo.warnings, ...breakdown.warnings],
    codexHome: options.codexHome ?? path.join(os.homedir(), ".codex"),
    durationMs: durationMs(breakdown.startedAt, breakdown.endedAt),
    rawEventCount: breakdown.rawEventCount,
    parseStatus: breakdown.parseStatus,
    parseErrors: breakdown.parseErrors,
    detectedSurface: surface.surface,
    surfaceConfidence: surface.confidence,
    surfaceReason: surface.reason,
    userPromptCount: breakdown.userPromptCount,
    assistantMessageCount: breakdown.assistantMessageCount,
    toolCallCount: breakdown.toolCallCount,
    shellCommandCount: breakdown.shellCommandCount,
    failedToolCallCount: breakdown.failedToolCallCount,
    nonZeroCommandEvents: breakdown.nonZeroCommandEvents,
    importantCommandFailures: breakdown.importantCommandFailures,
    harmlessNonZeroEvents: breakdown.harmlessNonZeroEvents,
    exploratoryMisses: breakdown.exploratoryMisses,
    repeatedFailureClusters: breakdown.repeatedFailureClusters,
    commandIssueSeverity: breakdown.commandIssueSeverity,
    commandIssueImpact: breakdown.commandIssueImpact,
    topFailureType: breakdown.topFailureType,
    commandIssueSamples: breakdown.commandIssueSamples,
    fileReadCount: breakdown.fileReadCount,
    fileEditCount: breakdown.fileEditCount,
    promptTimeline: breakdown.promptTimeline,
    sessionOutcome: inferOutcome(breakdown),
    compaction: breakdown.compaction,
  };
  const missingSplit = breakdown.inputTokens + breakdown.cachedInputTokens + breakdown.outputTokens + breakdown.reasoningTokens === 0;
  const estimate = breakdown.requestUsages.length ? sessionEstimate(breakdown.requestUsages, model, provider, options.pricing) : undefined;
  return {
    ...usage,
    estimatedCostUsd: estimate?.result.costUsd,
    unpricedTokens: estimate?.result.unpricedTokens,
    modelUsage: estimate?.result.modelUsage,
    pricingRequests: repricingRequests(usage.tokenAggregationMethod, estimate?.pricingRequests),
    warnings: [...new Set([...usage.warnings, ...(missingSplit ? ["missing_token_breakdown"] : []), ...(estimate ? pricingNotes(estimate.result) : [])])],
  };
}

function sessionEstimate(requestUsages: CodexRequestUsage[], fallbackModel: string | undefined, provider: string | undefined, pricing: PricingTable): { result: PricedRequests; pricingRequests: PricingRequest[] } {
  const pricingRequests: PricingRequest[] = requestUsages.map((request) => ({
    signals: request.signals,
    model: request.model ?? fallbackModel,
    inputTokens: request.inputTokens,
    cachedInputTokens: request.cachedInputTokens,
    cacheCreationInputTokens: request.cacheCreationInputTokens,
    cacheCreationInputTokens30m: request.cacheCreationInputTokens30m,
    cacheCreationInputTokens12h: request.cacheCreationInputTokens12h,
    outputTokens: request.outputTokens,
    reasoningTokens: request.reasoningTokens,
    // Keep a turn that logged only a total, so date and model views add up to the session.
    ...(hasTokenSplit(request) ? { requestInputTokens: request.requestInputTokens } : { totalTokens: request.totalTokens }),
    timestamp: request.timestamp,
    sourceClient: "codex",
    provider: request.provider ?? provider,
  }));
  return { result: priceRequests(pricingRequests, pricing), pricingRequests };
}

/**
 * A final snapshot is no request, so later repricing uses the session's model slice. Only when the provider or model
 * changed does it need each share. A share is an aggregate too, with no single time of its own.
 */
function repricingRequests(method: NormalizedUsage["tokenAggregationMethod"], requests: PricingRequest[] | undefined): PricingRequest[] | undefined {
  if (method !== "final_snapshot") return requests;
  return requests && requests.length > 1 ? requests.map((request) => ({ ...request, timestamp: undefined, signals: undefined, aggregate: true })) : undefined;
}

function readImportedModelMap(codexHome: string, warnings: string[]): Map<string, ImportedModel> {
  const importsPath = path.join(codexHome, "external_agent_session_imports.json");
  const models = new Map<string, ImportedModel>();
  if (!fs.existsSync(importsPath)) return models;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(importsPath, "utf8"));
  } catch (error) {
    warnings.push(`Unable to read Codex external import index at ${importsPath}: ${errorMessage(error)}`);
    return models;
  }
  const records = Array.isArray(asRecord(parsed)?.records) ? asRecord(parsed)?.records as unknown[] : [];
  for (const record of records) {
    const item = asRecord(record);
    const importedThreadId = stringValue(item?.imported_thread_id);
    const sourcePath = normalizeVerbatimPath(stringValue(item?.source_path));
    if (!importedThreadId || !sourcePath || !fs.existsSync(sourcePath)) continue;
    const model = readImportedSourceModel(sourcePath, warnings);
    if (model) models.set(importedThreadId, { model, provider: providerForModel(model) });
  }
  return models;
}

function readImportedSourceModel(sourcePath: string, warnings: string[]): string | undefined {
  const counts = new Map<string, number>();
  let content: string;
  try {
    content = fs.readFileSync(sourcePath, "utf8");
  } catch (error) {
    warnings.push(`Unable to read Codex external import source at ${sourcePath}: ${errorMessage(error)}`);
    return undefined;
  }
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const model = modelFromImportedRecord(JSON.parse(line));
      if (model) counts.set(model, (counts.get(model) ?? 0) + 1);
    } catch (error) {
      warnings.push(`Unable to parse Codex external import source ${sourcePath} line ${index + 1}: ${errorMessage(error)}`);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}

function modelFromImportedRecord(record: unknown): string | undefined {
  const object = asRecord(record);
  const type = stringValue(object?.type) ?? stringValue(asRecord(object?.payload)?.type);
  const message = asRecord(object?.message) ?? asRecord(asRecord(object?.payload)?.message);
  const model = stringValue(message?.model) ?? stringValue(object?.model);
  if (!model || model === "<synthetic>") return undefined;
  if (type && type !== "assistant") return undefined;
  return model;
}

function providerForModel(model: string): string | undefined {
  const normalized = model.toLowerCase();
  if (!normalized) return undefined;
  if (normalized.startsWith("claude")) return "anthropic";
  if (normalized.startsWith("gpt") || normalized.startsWith("o")) return "openai";
  return undefined;
}

function normalizeVerbatimPath(value: string | undefined): string | undefined {
  return value?.replace(/^\\\\\?\\/, "");
}

function comparableSourcePath(value: string | undefined): string | undefined {
  return normalizeVerbatimPath(value)?.replace(/\\/g, "/").replace(/\.zst$/i, "");
}

/** Every transcript by file name without extensions. Codex briefly keeps a plain and a compressed copy while compressing or resuming. */
function indexSessionFiles(sessionsPath: string, warnings: string[]): Map<string, string[]> {
  const files = new Map<string, string[]>();
  walk(sessionsPath, (filePath) => {
    if (!/\.(jsonl(\.zst)?|json|log)$/i.test(filePath)) return;
    const name = path.basename(filePath).replace(/\.(jsonl(\.zst)?|json|log)$/i, "");
    files.set(name, [...(files.get(name) ?? []), filePath]);
  }, warnings);
  return files;
}

const rolloutIdPattern = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function hasRolloutId(name: string): boolean {
  return rolloutIdPattern.test(name);
}

/** `rollout-<time>-<uuid>` is named after its thread; other files keep their whole name. */
function rolloutId(name: string): string {
  return name.match(rolloutIdPattern)?.[0] ?? name;
}

function groupByRolloutId(files: Array<[string, string[]]>): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const [name, copies] of files) groups.set(rolloutId(name), [...(groups.get(rolloutId(name)) ?? []), ...copies]);
  return groups;
}

function isCompressed(filePath: string): boolean {
  return /\.zst$/i.test(filePath);
}

function rowIsBefore(row: CodexThreadRow, scanWindow: SourceScanWindow | undefined): boolean {
  const latest = timestampMs(row.updated_at) ?? timestampMs(row.created_at);
  return scanWindow?.fromMs !== undefined && latest !== undefined && latest < scanWindow.fromMs;
}

function rowMatchesScanWindow(row: CodexThreadRow, scanWindow: SourceScanWindow | undefined): boolean {
  if (!scanWindow?.fromMs && !scanWindow?.toMs) return true;
  const updatedAt = timestampMs(row.updated_at);
  const createdAt = timestampMs(row.created_at);
  const latestTimestamp = updatedAt ?? createdAt;
  if (scanWindow.fromMs !== undefined && latestTimestamp !== undefined && latestTimestamp < scanWindow.fromMs) return false;
  if (scanWindow.toMs !== undefined && createdAt !== undefined && createdAt > scanWindow.toMs) return false;
  return true;
}

function mayOverlapScanWindow(copies: string[], scanWindow: SourceScanWindow | undefined): boolean {
  const fromMs = scanWindow?.fromMs;
  if (!fromMs) return true;
  return copies.some((filePath) => {
    try {
      return fs.statSync(filePath).mtimeMs >= fromMs;
    } catch {
      return true;
    }
  });
}

function walk(root: string, onFile: (path: string) => void, warnings: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    // One unreadable folder must not hide the sessions next to it.
    warnings.push(`Unable to read Codex sessions at ${root}: ${errorMessage(error)}`);
    return;
  }
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, onFile, warnings);
    } else if (entry.isFile()) {
      onFile(fullPath);
    }
  }
}

function readSessionBreakdown(filePath: string, prepared?: CodexPreparation): SessionTokenBreakdown {
  const ready = prepared?.read.get(filePath);
  if (ready) return ready;
  const cacheKey = sessionBreakdownCacheKey(filePath);
  const cached = cacheKey ? readJsonCache<SessionTokenBreakdown>("codex-session", cacheKey) : undefined;
  if (cached) return cached;
  if (isCompressed(filePath)) return sessionCollector().finish(zstdSupported() ? "compressed session was not prepared for this scan" : "this Node.js version cannot read zstd files");
  return cacheBreakdown(cacheKey, readPlainSession(filePath));
}

/** A failed read is retried on the next scan instead of being remembered. */
function cacheBreakdown(cacheKey: ReturnType<typeof sessionBreakdownCacheKey>, breakdown: SessionTokenBreakdown): SessionTokenBreakdown {
  if (cacheKey && !isUnreadable(breakdown)) writeJsonCache("codex-session", cacheKey, breakdown);
  return breakdown;
}

/** Native zstd arrived in Node.js 22.15 and 23.8; RepoSpend supports 22.12+. */
function zstdSupported(): boolean {
  return typeof zlib.createZstdDecompress === "function";
}

/**
 * Plan a scan and stream its compressed transcripts, which Node can only decompress asynchronously.
 * `parseElsewhere` may first fill the parse cache for uncached files, largest first; anything it leaves is read here.
 */
export async function prepareCodexScan(options: CodexAdapterOptions, parseElsewhere?: (files: string[]) => Promise<void>): Promise<CodexPreparation> {
  const plan = planCodexScan(options);
  const paths = [...new Set([...(plan.threads ?? []).flatMap(({ copies }) => copies), ...[...plan.standalone.values()].flatMap(({ copies }) => copies)])];
  if (parseElsewhere) {
    const uncached = paths.flatMap((filePath) => {
      const cacheKey = sessionBreakdownCacheKey(filePath);
      return cacheKey && !hasJsonCache("codex-session", cacheKey) && (zstdSupported() || !isCompressed(filePath)) ? [{ filePath, size: cacheKey.size }] : [];
    });
    if (uncached.length) await parseElsewhere(uncached.sort((a, b) => b.size - a.size).map(({ filePath }) => filePath));
  }
  const read = new Map<string, SessionTokenBreakdown>();
  const readCompressed = async (files: string[]) => {
    if (zstdSupported()) for (const filePath of files) if (isCompressed(filePath)) read.set(filePath, await readCompressedSession(filePath));
  };
  await readCompressed(paths);
  const prepared = { plan, read };
  await readCompressed(includeRenamedCopies(plan, { ...options, prepared }));
  await readCompressed(parentsOutsideWindow(plan).flatMap(({ copies }) => copies));
  return prepared;
}

/** Parse transcripts into the local cache only. Used by helper workers on a first scan. */
export async function cacheCodexSessions(files: string[]): Promise<void> {
  for (const filePath of files) {
    if (isCompressed(filePath)) await readCompressedSession(filePath);
    else readSessionBreakdown(filePath);
  }
}

async function readCompressedSession(filePath: string): Promise<SessionTokenBreakdown> {
  const cacheKey = sessionBreakdownCacheKey(filePath);
  const cached = cacheKey ? readJsonCache<SessionTokenBreakdown>("codex-session", cacheKey) : undefined;
  if (cached) return cached;
  const collector = sessionCollector();
  try {
    await pipeline(fs.createReadStream(filePath, { highWaterMark: readChunkBytes }), zlib.createZstdDecompress({ chunkSize: readChunkBytes }), async (chunks: AsyncIterable<Buffer>) => {
      for await (const chunk of chunks) collector.push(chunk);
    });
  } catch (error) {
    // Keep what was decoded before the damage, marked incomplete.
    return collector.finish(errorMessage(error));
  }
  return cacheBreakdown(cacheKey, collector.finish());
}

function readPlainSession(filePath: string): SessionTokenBreakdown {
  let collector = sessionCollector();
  let file: number | undefined;
  try {
    file = fs.openSync(filePath, "r");
    let wholeDocument = false;
    for (;;) {
      const chunk = Buffer.allocUnsafe(readChunkBytes);
      const size = fs.readSync(file, chunk);
      if (!size) break;
      collector.push(chunk.subarray(0, size));
      if (collector.firstLineFailed() && !wholeDocument) {
        wholeDocument = true;
        const document = parseDocument(filePath);
        if (!document) continue;
        collector = sessionCollector();
        for (const record of document) collector.add(record);
        break;
      }
    }
    return collector.finish();
  } catch (error) {
    return collector.finish(errorMessage(error));
  } finally {
    if (file !== undefined) fs.closeSync(file);
  }
}

/** Older transcripts are one indented JSON document instead of one record per line. Those are small; a large file with a damaged first line is not one. */
function parseDocument(filePath: string): unknown[] | undefined {
  try {
    if (fs.statSync(filePath).size > maxDocumentBytes) return undefined;
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return undefined;
  }
}

const readChunkBytes = 1024 * 1024;
const maxDocumentBytes = 64 * 1024 * 1024;

/** Builds one session from transcript bytes, holding a single line plus compact usage and tool summaries. */
function sessionCollector() {
  const breakdown = emptyBreakdown();
  const errors: string[] = [];
  const tokens = tokenCollector();
  const friction = frictionAnalyzer();
  const signalRecords: unknown[] = [];
  let eventMessageCount = 0;
  let responseMessageCount = 0;
  let lastUserMessageText: string | undefined;
  let currentModel: string | undefined;
  let currentProvider: string | undefined;
  let line: Buffer[] = [];
  let lineBytes = 0;
  let lineNumber = 0;
  let firstLineFailed = false;

  const add = (record: unknown, raw?: string) => {
    breakdown.rawEventCount += 1;
    applySessionBounds(breakdown, record);
    applySessionMetadata(breakdown, record);
    applyPromptTimeline(breakdown, record);
    if (isCodexEventMessage(record)) eventMessageCount += 1;
    if (isResponseMessage(record)) responseMessageCount += 1;
    lastUserMessageText = extractUserMessageText(record) ?? lastUserMessageText;
    applyCompactionEvent(breakdown, record, lastUserMessageText);
    // Price each request with the model and provider active when it was logged, not the session's first ones.
    currentModel = declaredRecordModel(record) ?? currentModel;
    currentProvider = declaredRecordProvider(record, breakdown.id) ?? currentProvider;
    const hasUsage = tokens.add(record, currentModel, currentProvider);
    const signal = codexSignalRecord(record) ?? (hasUsage ? { timestamp: asRecord(record)?.timestamp } : undefined);
    if (signal) signalRecords.push(signal);
    friction.add(record, raw);
  };

  const endLine = () => {
    lineNumber += 1;
    if (lineBytes > maxLineBytes) errors.push(`jsonl_line_${lineNumber}:line is larger than 256 MB`);
    else if (lineBytes) {
      const text = (line.length === 1 ? line[0]! : Buffer.concat(line, lineBytes)).toString("utf8").trim();
      if (text) {
        let record: unknown;
        let parsed = false;
        try {
          record = JSON.parse(text);
          parsed = true;
        } catch (error) {
          errors.push(`jsonl_line_${lineNumber}:${errorMessage(error)}`);
          if (!breakdown.rawEventCount && errors.length === 1) firstLineFailed = true;
        }
        if (parsed && Array.isArray(record) && !breakdown.rawEventCount) for (const item of record) add(item);
        else if (parsed) add(record, text);
      }
    }
    line = [];
    lineBytes = 0;
  };

  const append = (part: Buffer) => {
    lineBytes += part.length;
    if (lineBytes > maxLineBytes) line = [];
    else if (part.length) line.push(part);
  };

  return {
    add,
    firstLineFailed: () => firstLineFailed,
    push(chunk: Buffer) {
      let start = 0;
      for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
        append(chunk.subarray(start, end));
        endLine();
        start = end + 1;
      }
      append(chunk.subarray(start));
    },
    finish(failure?: string): SessionTokenBreakdown {
      if (failure === undefined) endLine();
      breakdown.messageCount = eventMessageCount || responseMessageCount;
      const tokenAggregation = tokens.finish();
      Object.assign(breakdown, tokenAggregation, { warnings: [...breakdown.warnings, ...tokenAggregation.warnings] });
      attachSignals(signalRecords, breakdown.requestUsages, breakdown.cwd ?? "");
      Object.assign(breakdown, friction.finish(breakdown.totalTokens));
      if (failure !== undefined) {
        const message = `unable_to_read_session_file:${failure}`;
        errors.push(message);
        breakdown.warnings.push(message);
      }
      breakdown.parseErrors = errors;
      breakdown.parseStatus = errors.length ? (breakdown.rawEventCount ? "partial" : "failed") : "ok";
      return breakdown;
    },
  };
}

function declaredRecordModel(record: unknown): string | undefined {
  const object = asRecord(record);
  const payload = firstObject(object?.payload) ?? object;
  const collaborationSettings = firstObject(firstObject(payload?.collaboration_mode)?.settings);
  return stringValue(payload?.model) ?? stringValue(collaborationSettings?.model) ?? stringValue(firstObject(payload?.thread_settings)?.model);
}

/** A fork repeats its parent's session_meta, which says nothing about the fork's own requests. */
function declaredRecordProvider(record: unknown, sessionId: string | undefined): string | undefined {
  const object = asRecord(record);
  const payload = firstObject(object?.payload) ?? object;
  if (object?.type === "session_meta" && sessionId !== undefined && stringValue(payload?.id) !== sessionId) return undefined;
  return stringValue(payload?.model_provider) ?? stringValue(payload?.model_provider_id) ?? stringValue(firstObject(payload?.thread_settings)?.model_provider_id);
}

function sessionBreakdownCacheKey(filePath: string): { version: string; filePath: string; size: number; mtimeMs: number } | undefined {
  try {
    const stat = fs.statSync(filePath);
    return {
      version: codexSessionCacheVersion,
      filePath: path.resolve(filePath),
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  } catch {
    return undefined;
  }
}

function firstObject(...values: unknown[]): Record<string, unknown> | undefined {
  return values.find((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value));
}

function numberFromKeys(object: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && Number.isFinite(Number(value))) return Number(value);
  }
  return 0;
}

function parseTokenTotal(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === "number") return parsed;
      if (parsed && typeof parsed === "object") {
        return numberFromKeys(parsed as Record<string, unknown>, ["total_tokens", "totalTokens", "tokens_used", "tokensUsed"]);
      }
    } catch {
      return 0;
    }
  }
  return 0;
}

function matchSessionPath(id: string | undefined, sessionFiles: Map<string, string[]>): string[] | undefined {
  // A UUID was already looked up by rollout ID; only unusual IDs need the slow partial match.
  if (!id || rolloutId(id) !== id || /^[0-9a-f]{8}-/i.test(id)) return undefined;
  return sessionFiles.get(id) ?? [...sessionFiles.entries()].find(([key]) => key.includes(id) || id.includes(key))?.[1];
}

function emptyBreakdown(): SessionTokenBreakdown {
  return {
    id: undefined,
    cwd: undefined,
    title: undefined,
    startedAt: undefined,
    endedAt: undefined,
    model: undefined,
    provider: undefined,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    requestUsages: [],
    tokenAggregationMethod: "unknown",
    tokenConfidence: "low",
    tokenSnapshotCount: 0,
    warnings: [],
    messageCount: 0,
    source: undefined,
    originator: undefined,
    threadSource: undefined,
    rawEventCount: 0,
    parseStatus: "ok",
    parseErrors: [],
    userPromptCount: 0,
    assistantMessageCount: 0,
    toolCallCount: 0,
    shellCommandCount: 0,
    failedToolCallCount: 0,
    commandIssues: [],
    nonZeroCommandEvents: 0,
    importantCommandFailures: 0,
    harmlessNonZeroEvents: 0,
    exploratoryMisses: 0,
    repeatedFailureClusters: 0,
    commandIssueSeverity: "none",
    commandIssueImpact: "none",
    topFailureType: undefined,
    commandIssueSamples: [],
    fileReadCount: 0,
    fileEditCount: 0,
    promptTimeline: [],
    compaction: { count: 0, autoCount: 0, manualCount: 0, events: [] },
  };
}

function fallbackCwdFromPath(filePath: string): string {
  return filePath ? path.dirname(filePath) : process.cwd();
}

function applySessionMetadata(breakdown: SessionTokenBreakdown, record: unknown): void {
  if (!record || typeof record !== "object") return;
  const object = record as Record<string, unknown>;
  const payload = firstObject(object.payload) ?? object;
  breakdown.id ??= stringValue(payload.id);
  breakdown.cwd ??= stringValue(payload.cwd);
  breakdown.title ??= stringValue(payload.title);
  breakdown.model ??= declaredRecordModel(record);
  breakdown.provider ??= stringValue(payload.model_provider);
  breakdown.source ??= stringValue(payload.source);
  breakdown.originator ??= stringValue(payload.originator);
  breakdown.threadSource ??= stringValue(payload.thread_source);
}

function applySessionBounds(breakdown: SessionTokenBreakdown, record: unknown): void {
  if (!record || typeof record !== "object") return;
  const object = record as Record<string, unknown>;
  const payload = firstObject(object.payload);
  const timestamp = dateValue(object.timestamp) ?? dateValue(payload?.timestamp);
  const sessionStartedAt = object.type === "session_meta" ? dateValue(payload?.timestamp) ?? timestamp : timestamp;
  if (sessionStartedAt && (!breakdown.startedAt || sessionStartedAt < breakdown.startedAt)) breakdown.startedAt = sessionStartedAt;
  if (timestamp && (!breakdown.endedAt || timestamp > breakdown.endedAt)) breakdown.endedAt = timestamp;
}

function isCodexEventMessage(record: unknown): boolean {
  if (!record || typeof record !== "object") return false;
  const object = record as Record<string, unknown>;
  if (object.type !== "event_msg") return false;
  const payload = firstObject(object.payload);
  return payload?.type === "user_message" || payload?.type === "agent_message";
}

function isResponseMessage(record: unknown): boolean {
  if (!record || typeof record !== "object") return false;
  const object = record as Record<string, unknown>;
  if (object.type !== "response_item") return false;
  const payload = firstObject(object.payload);
  return payload?.type === "message" && (payload.role === "user" || payload.role === "assistant");
}

function extractUserMessageText(record: unknown): string | undefined {
  if (!record || typeof record !== "object") return undefined;
  const object = record as Record<string, unknown>;
  const payload = firstObject(object.payload) ?? object;
  const payloadType = stringValue(payload.type);
  const roleValue = stringValue(payload.role);
  const isUser =
    payloadType === "user_message" ||
    (object.type === "response_item" && payloadType === "message" && roleValue === "user");
  if (!isUser) return undefined;
  return extractMessageText(payload) ?? extractMessageText(object);
}

function applyCompactionEvent(breakdown: SessionTokenBreakdown, record: unknown, lastUserMessageText: string | undefined): void {
  if (!record || typeof record !== "object") return;
  const object = record as Record<string, unknown>;
  if (object.type !== "event_msg") return;
  const payload = firstObject(object.payload);
  if (payload?.type !== "context_compacted") return;
  const trigger: "manual" | "auto" = isManualCompactCommand(lastUserMessageText) ? "manual" : "auto";
  breakdown.compaction.count += 1;
  if (trigger === "manual") breakdown.compaction.manualCount += 1;
  else breakdown.compaction.autoCount += 1;
  breakdown.compaction.events.push({
    timestamp: dateValue(object.timestamp) ?? dateValue(payload.timestamp),
    trigger,
  });
}

function isManualCompactCommand(text: string | undefined): boolean {
  if (!text) return false;
  // User typed `/compact` (optionally followed by an instruction). Codex passes the slash command through as a normal user message.
  return /^\s*\/compact\b/.test(text);
}

function applyPromptTimeline(breakdown: SessionTokenBreakdown, record: unknown): void {
  if (breakdown.promptTimeline.length >= 80 || !record || typeof record !== "object") return;
  const object = record as Record<string, unknown>;
  const payload = firstObject(object.payload) ?? object;
  const payloadType = stringValue(payload.type);
  const roleValue = stringValue(payload.role);
  const role: PromptTimelineItem["role"] | undefined =
    payloadType === "user_message" || roleValue === "user"
      ? "user"
      : payloadType === "agent_message" || roleValue === "assistant"
        ? "assistant"
        : undefined;
  if (!role) return;
  const text = extractMessageText(payload) ?? extractMessageText(object);
  if (!text) return;
  const timelineText = compactTimelineText(text);
  if (!timelineText || isCodexStartupContext(timelineText)) return;
  const item = {
    role,
    text: normalizeTimelineText(timelineText),
    timestamp: dateValue(payload.timestamp) ?? dateValue(object.timestamp) ?? dateValue(payload.created_at) ?? dateValue(object.created_at),
  };
  if (hasNearbyDuplicatePromptTimelineItem(breakdown.promptTimeline, item)) return;
  breakdown.promptTimeline.push(item);
}

function extractMessageText(record: Record<string, unknown>): string | undefined {
  for (const key of ["text", "message", "content", "input"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (Array.isArray(value)) {
      const parts = value
        .map((item) => {
          if (typeof item === "string") return item;
          if (item && typeof item === "object") {
            const object = item as Record<string, unknown>;
            return stringValue(object.text) ?? stringValue(object.content);
          }
          return undefined;
        })
        .filter((item): item is string => Boolean(item?.trim()));
      if (parts.length) return parts.join("\n");
    }
  }
  return undefined;
}

function compactTimelineText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function normalizeTimelineText(text: string): string {
  return compactTimelineText(text).slice(0, 1000);
}

function isCodexStartupContext(text: string): boolean {
  return text.includes("<environment_context>") && (text.includes("# AGENTS.md instructions") || text.includes("<INSTRUCTIONS>"));
}

function hasNearbyDuplicatePromptTimelineItem(items: PromptTimelineItem[], item: PromptTimelineItem): boolean {
  return items.some((existing) => {
    if (existing.role !== item.role || existing.text !== item.text) return false;
    if (!existing.timestamp || !item.timestamp) return true;
    const existingTime = new Date(existing.timestamp).getTime();
    const itemTime = new Date(item.timestamp).getTime();
    if (!Number.isFinite(existingTime) || !Number.isFinite(itemTime)) return false;
    return Math.abs(existingTime - itemTime) <= 5_000;
  });
}

function codexSourceRaw(source: string | undefined, sessionSource: string | undefined, originator: string | undefined, threadSource: string | undefined): string | undefined {
  if (originator && /codex\s+desktop/i.test(originator)) return originator;
  return source ?? sessionSource ?? originator ?? threadSource;
}

function detectSurface(source: string | undefined, threadSource: string | undefined): { surface: NormalizedUsage["detectedSurface"]; confidence: NormalizedUsage["surfaceConfidence"]; reason: string } {
  const raw = `${source ?? ""} ${threadSource ?? ""}`.toLowerCase();
  if (threadSource === "subagent") return { surface: "codex_exec", confidence: "medium", reason: "thread_source is subagent" };
  if (raw.includes("codex desktop")) return { surface: "local_agent", confidence: "high", reason: "originator metadata identifies Codex Desktop" };
  if (raw.includes("vscode")) return { surface: "vscode_extension", confidence: "high", reason: "source metadata includes vscode" };
  if (raw.includes("cli") || raw.includes("terminal") || raw.includes("tui")) return { surface: "terminal_cli", confidence: "high", reason: "source metadata indicates CLI/terminal" };
  if (raw.includes("exec")) return { surface: "codex_exec", confidence: "medium", reason: "source metadata includes exec" };
  if (raw.includes("codex_app") || raw.includes("codex-app")) return { surface: "codex_app_cloud", confidence: "low", reason: "source metadata references codex app; local logs may be incomplete" };
  return { surface: "unknown", confidence: "low", reason: "no recognized local surface metadata" };
}

function inferOutcome(breakdown: SessionTokenBreakdown): NormalizedUsage["sessionOutcome"] {
  if (breakdown.parseStatus === "failed") return "failed";
  if (breakdown.failedToolCallCount > 0) return "partial";
  if (breakdown.fileEditCount > 0) return "completed";
  if (breakdown.shellCommandCount > 0) return "setup_debugging";
  if (breakdown.userPromptCount > 0 || breakdown.assistantMessageCount > 0) return "research_only";
  return "unknown";
}

function durationMs(startedAt: string | undefined, endedAt: string | undefined): number | undefined {
  if (!startedAt || !endedAt) return undefined;
  const start = new Date(startedAt).getTime();
  const end = new Date(endedAt).getTime();
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function codexSourceAppLabel(source: string | undefined, threadSource: string | undefined): string {
  if (threadSource === "subagent") return "Codex subagent";
  if (!source) return "Codex";
  if (/codex\s+desktop/i.test(source)) return "Codex Desktop";
  if (source === "vscode" || source === "codex_vscode" || source === "codex-vscode") return "VS Code";
  if (source === "cli" || source === "terminal" || source === "codex-tui") return "Terminal";
  if (source === "codex_app" || source === "codex-app") return "Codex app";
  if (source.trim().startsWith("{")) return threadSource === "subagent" ? "Codex subagent" : "Codex";
  return source
    .replace(/^codex[_-]/, "")
    .split(/[_-]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function dateValue(value: unknown): string | undefined {
  if (typeof value === "number") {
    return isoFromEpochMs(value > 10_000_000_000 ? value : value * 1000);
  }
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  return undefined;
}

function timestampMs(value: unknown): number | undefined {
  const date = dateValue(value);
  if (!date) return undefined;
  const timestamp = new Date(date).getTime();
  return Number.isFinite(timestamp) ? timestamp : undefined;
}
