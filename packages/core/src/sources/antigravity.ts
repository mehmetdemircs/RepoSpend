import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import type { NormalizedUsage, PricingRequest, RepoSpendConfig, SourceStatus } from "@repospend/types";
import { readJsonCache, writeJsonCache } from "../cache.js";
import type { PricingTable } from "../pricing.js";
import { buildRequestSession, errorMessage } from "./request-session.js";
import { sqliteFileSignature, sqliteRows, tableExists, withSqliteSnapshot } from "./sqlite-snapshot.js";
import type { SourceScanWindow } from "./types.js";

// v2: undated requests keep no timestamp; step fallback survives empty generations.
const cacheVersion = "antigravity-v6";

export interface AntigravityAdapterOptions {
  /** Antigravity data root containing `conversations/` and `conversation_summaries.db`. */
  antigravityHome?: string;
  config?: RepoSpendConfig;
  scanWindow?: SourceScanWindow;
  pricing: PricingTable;
}

export interface AntigravityScanStats {
  sourceId: "antigravity";
  sourceLabel: "Antigravity";
  homePath: string;
  antigravityHome: string;
  sessionsExists: boolean;
  sessionFileCount: number;
  databaseFileCount: number;
  sessionsImported: number;
  parseFailureCount: number;
  unreadableFileCount: number;
  malformedFileCount: number;
  lastScannedAt: string;
}

export interface AntigravityScanResult {
  source: SourceStatus;
  sessions: NormalizedUsage[];
  stats: AntigravityScanStats;
}

/** One usage record decoded from a conversation database (no prompt or response content). */
export interface AntigravityUsageEvent {
  effort?: string | undefined;
  retry?: boolean;
  key: string;
  model: string | undefined;
  modelId: number | undefined;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  visibleOutputTokens: number;
  reasoningTokens: number;
  timestamp: string | undefined;
}

export interface AntigravityConversation {
  events: AntigravityUsageEvent[];
  trajectoryTimestamp: string | undefined;
  stepCount: number;
  malformedRows: number;
  unsupported: boolean;
}

interface ConversationSummary {
  title: string | undefined;
  workspacePath: string | undefined;
  lastModified: string | undefined;
}

export function scanAntigravity(options: AntigravityAdapterOptions): AntigravityScanResult {
  const roots = options.antigravityHome ? [options.antigravityHome] : defaultAntigravityHomes();
  const home = roots[0]!;
  const warnings: string[] = [];
  const files = roots.flatMap((root) => discoverConversations(root, warnings));
  const summaries = new Map<string, ConversationSummary>();
  for (const root of roots) for (const [id, summary] of readSummaries(root, warnings)) if (!summaries.has(id)) summaries.set(id, summary);
  const parsed: Array<{ id: string; filePath: string; conversation: AntigravityConversation }> = [];
  const seenConversations = new Set<string>();
  let parseFailureCount = 0;
  let unreadableFileCount = 0;
  let malformedFileCount = 0;

  for (const filePath of files) {
    const id = path.basename(filePath, ".db");
    if (seenConversations.has(id)) continue;
    // Active conversations may only have new requests in the WAL, so use the newer of the two.
    if (options.scanWindow?.fromMs !== undefined && latestMtimeMs(filePath) < options.scanWindow.fromMs) continue;
    seenConversations.add(id);
    try {
      const conversation = readConversation(filePath);
      if (conversation.unsupported) {
        parseFailureCount += 1;
        warnings.push(`Antigravity conversation at ${filePath} has an unsupported schema; skipped.`);
        continue;
      }
      if (conversation.malformedRows > 0) malformedFileCount += 1;
      parsed.push({ id, filePath, conversation });
    } catch (error) {
      parseFailureCount += 1;
      unreadableFileCount += 1;
      warnings.push(`Unable to read Antigravity conversation at ${filePath}: ${errorMessage(error)}`);
    }
  }

  // Rows sometimes carry only a numeric model id; learn id -> name from rows that carry both.
  const modelNames = new Map<number, string>();
  for (const { conversation } of parsed) for (const event of conversation.events) if (event.model && event.modelId !== undefined && !modelNames.has(event.modelId)) modelNames.set(event.modelId, event.model);
  const seenKeys = new Set<string>();
  const sessions = parsed.map(({ id, filePath, conversation }) => {
    const summary = summaries.get(id);
    // Session-level dates only; requests without their own time stay undated for repricing.
    const fallbackTime = conversation.trajectoryTimestamp ?? summary?.lastModified ?? isoMtime(filePath);
    const requests: PricingRequest[] = [];
    let untimed = 0;
    let unresolvedModels = 0;
    for (const event of conversation.events) {
      // Subagent and parent conversations can echo the same response; count it once.
      if (seenKeys.has(event.key)) continue;
      seenKeys.add(event.key);
      const raw = event.model ?? (event.modelId !== undefined ? modelNames.get(event.modelId) : undefined);
      if (!raw) unresolvedModels += 1;
      if (!event.timestamp) untimed += 1;
      const inputTokens = event.inputTokens + event.cacheReadTokens + event.cacheWriteTokens;
      requests.push({
        effort: event.effort ?? modelEffort(event.model),
        ...(event.retry ? {retry:true} : {}),
        model: raw ? normalizeAntigravityModel(raw) : undefined,
        inputTokens,
        cachedInputTokens: event.cacheReadTokens,
        cacheCreationInputTokens: event.cacheWriteTokens,
        outputTokens: event.visibleOutputTokens,
        reasoningTokens: event.reasoningTokens,
        requestInputTokens: inputTokens,
        timestamp: event.timestamp,
        sourceClient: "antigravity",
      });
    }
    const sessionWarnings = [
      ...(untimed ? ["antigravity_request_time_from_conversation"] : []),
      ...(unresolvedModels ? ["antigravity_model_unresolved"] : []),
      ...(conversation.malformedRows ? ["antigravity_malformed_rows_skipped"] : []),
    ];
    return buildRequestSession({
      id: `antigravity:${id}`,
      sourceClient: "antigravity",
      sourceApp: "Antigravity",
      sourcePath: filePath,
      cwd: summary?.workspacePath,
      title: summary?.title,
      requests,
      fallbackStartedAt: fallbackTime,
      fallbackEndedAt: summary?.lastModified ?? fallbackTime,
      rawEventCount: conversation.stepCount,
      parseErrors: conversation.malformedRows ? [`malformed_rows:${conversation.malformedRows}`] : [],
      warnings: sessionWarnings,
      surfaceReason: "Antigravity local conversation database",
      sourceMetadata: { antigravity: { conversationId: id, rawModels: [...new Set(conversation.events.map((event) => event.model).filter(Boolean))] } },
    }, options);
    // Keep conversations that ran without token data; drop ones whose usage was all echoed elsewhere.
  }).filter((session, index) => session.tokenSnapshotCount > 0 || (parsed[index]!.conversation.events.length === 0 && parsed[index]!.conversation.stepCount > 0))
    .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));

  if (!roots.some((root) => fs.existsSync(root))) warnings.push(`Antigravity data directory not found at ${roots.join(", ")}`);
  return {
    source: { id: "antigravity", label: "Antigravity", available: files.length > 0, paths: [...roots, ...files], warnings },
    sessions,
    stats: {
      sourceId: "antigravity",
      sourceLabel: "Antigravity",
      homePath: home,
      antigravityHome: home,
      sessionsExists: files.length > 0,
      sessionFileCount: files.length,
      databaseFileCount: files.length,
      sessionsImported: sessions.length,
      parseFailureCount,
      unreadableFileCount,
      malformedFileCount,
      lastScannedAt: new Date().toISOString(),
    },
  };
}

export function defaultAntigravityHomes(): string[] {
  const gemini = path.join(os.homedir(), ".gemini");
  return [path.join(gemini, "antigravity-cli"), path.join(gemini, "antigravity")];
}

function discoverConversations(root: string, warnings: string[]): string[] {
  const dir = path.join(root, "conversations");
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".db"))
      .map((entry) => path.join(dir, entry.name))
      .sort();
  } catch (error) {
    if (fs.existsSync(dir)) warnings.push(`Unable to list Antigravity conversations at ${dir}: ${errorMessage(error)}`);
    return [];
  }
}

function readSummaries(root: string, warnings: string[]): Map<string, ConversationSummary> {
  const dbPath = path.join(root, "conversation_summaries.db");
  const summaries = new Map<string, ConversationSummary>();
  if (!fs.existsSync(dbPath)) return summaries;
  try {
    const key = { version: cacheVersion, dbPath: path.resolve(dbPath), ...sqliteFileSignature(dbPath) };
    const cached = readJsonCache<Array<[string, ConversationSummary]>>("antigravity-summaries", key);
    const rows = cached ?? withSqliteSnapshot(dbPath, (db) => {
      if (!tableExists(db, "conversation_summaries")) return [];
      return (db.prepare("SELECT conversation_id, title, workspace_uris, last_modified_time FROM conversation_summaries").all() as Array<Record<string, unknown>>)
        .map((row): [string, ConversationSummary] => [String(row.conversation_id), {
          title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : undefined,
          workspacePath: workspacePathFromUris(row.workspace_uris),
          lastModified: summaryTime(row.last_modified_time),
        }]);
    });
    if (!cached) writeJsonCache("antigravity-summaries", key, rows);
    for (const [id, summary] of rows) summaries.set(id, summary);
  } catch (error) {
    warnings.push(`Unable to read Antigravity conversation summaries at ${dbPath}: ${errorMessage(error)}`);
  }
  return summaries;
}

export function workspacePathFromUris(value: unknown): string | undefined {
  let uris: unknown;
  try {
    uris = typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return undefined;
  }
  const first = Array.isArray(uris) ? uris.find((uri): uri is string => typeof uri === "string" && uri.startsWith("file:")) : undefined;
  if (!first) return undefined;
  try {
    return fileURLToPath(first);
  } catch {
    return undefined;
  }
}

function summaryTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // Go zero time ("0001-01-01 ...") means unset.
  const ms = Date.parse(value.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1"));
  return Number.isFinite(ms) && ms > Date.UTC(2000, 0, 1) ? new Date(ms).toISOString() : undefined;
}

function readConversation(filePath: string): AntigravityConversation {
  const key = { version: cacheVersion, filePath: path.resolve(filePath), ...sqliteFileSignature(filePath) };
  const cached = readJsonCache<AntigravityConversation>("antigravity-conversation", key);
  if (cached) return cached;
  const conversation = withSqliteSnapshot(filePath, (db) => parseAntigravityConversation(db, path.basename(filePath, ".db")));
  writeJsonCache("antigravity-conversation", key, conversation);
  return conversation;
}

/**
 * `gen_metadata` rows hold one generator call each (primary usage plus retries); `steps.metadata`
 * repeats the usage with the step timestamp. Generations are the source of truth, steps supply
 * timestamps and any usage missing from generations; shared response ids dedupe the two.
 */
export function parseAntigravityConversation(db: DatabaseSync, conversationId: string): AntigravityConversation {
  const out: AntigravityConversation = { events: [], trajectoryTimestamp: undefined, stepCount: 0, malformedRows: 0, unsupported: false };
  if (!tableExists(db, "gen_metadata")) {
    out.unsupported = tableExists(db, "steps");
    return out;
  }
  if (tableExists(db, "trajectory_metadata_blob")) {
    const row = db.prepare("SELECT data FROM trajectory_metadata_blob ORDER BY rowid LIMIT 1").get() as { data?: unknown } | undefined;
    try {
      const fields = row?.data instanceof Uint8Array ? decodeFields(row.data) : [];
      const ts = fieldBytes(fields, 2);
      out.trajectoryTimestamp = ts ? timestampFromMessage(ts) : undefined;
    } catch {
      out.malformedRows += 1;
    }
  }
  const stepEfforts = new Map<string, string>();
  const stepTimes = new Map<string, string>();
  const stepEvents: Array<{ idx: number; event: AntigravityUsageEvent }> = [];
  const stepsCoveredByGenerations = new Set<number>();
  if (tableExists(db, "steps")) {
    for (const row of sqliteRows(db, "SELECT idx, metadata FROM steps ORDER BY idx") as Iterable<{ idx: number; metadata: unknown }>) {
      out.stepCount += 1;
      if (!(row.metadata instanceof Uint8Array)) continue;
      try {
        const fields = decodeFields(row.metadata);
        const timeBlob = fieldBytes(fields, 8) ?? fieldBytes(fields, 1);
        const timestamp = timeBlob ? timestampFromMessage(timeBlob) : undefined;
        if (timestamp) stepTimes.set(`step:${conversationId}:${row.idx}`, timestamp);
        const usageBlob = fieldBytes(fields, 9);
        if (!usageBlob) continue;
        const info = fieldBytes(fields, 24);
        const infoFields = info ? decodeFields(info) : [];
        const usage = parseUsage(usageBlob, `step:${conversationId}:${row.idx}`);
        usage.model = fieldText(infoFields, 12) ?? fieldText(infoFields, 8);
        usage.effort = modelEffort(usage.model) ?? modelEffort(fieldText(infoFields, 8));
        if (usage.effort) {
          stepEfforts.set(usage.key, usage.effort);
          stepEfforts.set(`step:${conversationId}:${row.idx}`, usage.effort);
        }
        usage.modelId ??= positive(fieldVarint(infoFields, 1));
        usage.timestamp = timestamp;
        if (timestamp) stepTimes.set(usage.key, timestamp);
        stepEvents.push({ idx: row.idx, event: usage });
      } catch {
        out.malformedRows += 1;
      }
    }
  }
  const keys = new Set<string>();
  for (const row of sqliteRows(db, "SELECT idx, data FROM gen_metadata ORDER BY idx") as Iterable<{ idx: number; data: unknown }>) {
    if (!(row.data instanceof Uint8Array)) continue;
    try {
      const root = decodeFields(row.data);
      const chat = fieldBytes(root, 1);
      if (!chat) continue;
      const chatFields = decodeFields(chat);
      const model = fieldText(chatFields, 19) ?? fieldText(chatFields, 21);
      const modelId = positive(fieldVarint(chatFields, 3));
      const stepIndices = root.filter((field) => field.number === 2).flatMap((field) => (field.varint !== undefined ? [field.varint] : field.bytes ? packedVarints(field.bytes) : []));
      const stepTime = stepIndices.map((index) => stepTimes.get(`step:${conversationId}:${index}`)).find(Boolean);
      const linkedEfforts = new Set(stepIndices.map(index => stepEfforts.get(`step:${conversationId}:${index}`)).filter(Boolean));
      const primaryBlob = fieldBytes(chatFields, 4);
      const usages = primaryBlob ? [parseUsage(primaryBlob, `gen:${conversationId}:${row.idx}`)].filter(hasTokens) : [];
      for (const [retryIndex, retry] of chatFields.filter((field) => field.number === 17 && field.bytes).entries()) {
        const retryUsage = fieldBytes(decodeFields(retry.bytes!), 2);
        if (!retryUsage) continue;
        const parsed = parseUsage(retryUsage, `gen:${conversationId}:${row.idx}:retry:${retryIndex}`);
        if (!hasTokens(parsed)) continue;
        // A retry entry that mirrors the primary usage is the same call, not an extra one.
        // Distinct explicit response ids are distinct calls even when token counts match.
        if (usages[0] && (parsed.key === usages[0].key || (sameTokens(parsed, usages[0]) && !(isResponseKey(parsed.key) && isResponseKey(usages[0].key))))) continue;
        parsed.retry = true;
        usages.push(parsed);
      }
      // Only recovered, non-empty generation usage replaces the linked steps' own usage.
      if (usages.length) for (const index of stepIndices) stepsCoveredByGenerations.add(index);
      for (const usage of usages) {
        if (keys.has(usage.key)) continue;
        keys.add(usage.key);
        usage.effort = modelEffort(model) ?? modelEffort(fieldText(chatFields, 21)) ?? stepEfforts.get(usage.key)
          ?? (!usage.retry && linkedEfforts.size === 1 ? [...linkedEfforts][0] : undefined);
        usage.model ??= model;
        usage.modelId ??= modelId;
        usage.timestamp = stepTimes.get(usage.key) ?? stepTime;
        out.events.push(usage);
      }
    } catch {
      out.malformedRows += 1;
    }
  }
  for (const { idx, event } of stepEvents) {
    if (!hasTokens(event) || keys.has(event.key) || stepsCoveredByGenerations.has(idx)) continue;
    keys.add(event.key);
    out.events.push(event);
  }
  return out;
}

/**
 * ModelUsage message: 1 model id, 2 input (excludes cache), 3 output incl. reasoning, 4 cache
 * writes, 5 cache reads, 9 reasoning, 10 visible output, 7/11/12 message and response ids.
 * Locally observed cache reads exceed input, so cache buckets are additive to input.
 */
function parseUsage(blob: Uint8Array, fallbackKey: string): AntigravityUsageEvent {
  const fields = decodeFields(blob);
  const totalOutput = fieldVarint(fields, 3) ?? 0;
  const reasoning = fieldVarint(fields, 9) ?? 0;
  const visible = fieldVarint(fields, 10) ?? Math.max(totalOutput - reasoning, 0);
  const id = fieldText(fields, 11) ?? fieldText(fields, 7) ?? fieldText(fields, 12);
  return {
    key: id ? `response:${id}` : fallbackKey,
    model: undefined,
    modelId: positive(fieldVarint(fields, 1)),
    inputTokens: fieldVarint(fields, 2) ?? 0,
    cacheReadTokens: fieldVarint(fields, 5) ?? 0,
    cacheWriteTokens: fieldVarint(fields, 4) ?? 0,
    visibleOutputTokens: visible,
    reasoningTokens: reasoning,
    timestamp: undefined,
  };
}

function hasTokens(event: AntigravityUsageEvent): boolean {
  return event.inputTokens + event.cacheReadTokens + event.cacheWriteTokens + event.visibleOutputTokens + event.reasoningTokens > 0;
}

function isResponseKey(key: string): boolean {
  return key.startsWith("response:");
}

function sameTokens(a: AntigravityUsageEvent, b: AntigravityUsageEvent): boolean {
  return a.inputTokens === b.inputTokens && a.cacheReadTokens === b.cacheReadTokens && a.cacheWriteTokens === b.cacheWriteTokens && a.visibleOutputTokens === b.visibleOutputTokens && a.reasoningTokens === b.reasoningTokens;
}

function modelEffort(raw?: string) {
  return raw?.trim().toLowerCase().match(/(?:-|\()(minimal|low|medium|high|xhigh|max)\)?$/)?.[1];
}

/**
 * Antigravity labels models by routing id (`gemini-4-neon-r`, `claude-opus-5-5-high`) or display
 * name (`Gemini 4 Neon (High)`). Effort and routing suffixes do not change the API price card.
 */
export function normalizeAntigravityModel(raw: string): string {
  let model = raw.trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+/g, "-");
  model = model.replace(/-(?:minimal|low|medium|high|xhigh|max)$/, "").replace(/-trial$/, "");
  // shortcut: single-letter Gemini routing suffixes (-r, -n) are treated as the base model; revisit if Google prices them separately.
  if (model.startsWith("gemini-")) model = model.replace(/-[a-z]$/, "");
  return model.replace(/^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)\.(\d+)/, "claude-$1-$2-$3");
}

interface ProtoField {
  number: number;
  varint?: number;
  bytes?: Uint8Array;
}

function decodeFields(blob: Uint8Array): ProtoField[] {
  const fields: ProtoField[] = [];
  const cursor = { offset: 0 };
  while (cursor.offset < blob.length) {
    const tag = readVarint(blob, cursor);
    const number = Math.floor(tag / 8);
    const wire = tag % 8;
    if (number === 0) throw new Error("protobuf field number is zero");
    if (wire === 0) fields.push({ number, varint: readVarint(blob, cursor) });
    else if (wire === 2) {
      const length = readVarint(blob, cursor);
      if (cursor.offset + length > blob.length) throw new Error("truncated protobuf bytes");
      fields.push({ number, bytes: blob.subarray(cursor.offset, cursor.offset + length) });
      cursor.offset += length;
    } else if (wire === 1 || wire === 5) {
      cursor.offset += wire === 1 ? 8 : 4;
      if (cursor.offset > blob.length) throw new Error("truncated protobuf fixed value");
    } else throw new Error(`unsupported protobuf wire type ${wire}`);
  }
  return fields;
}

function readVarint(blob: Uint8Array, cursor: { offset: number }): number {
  let value = 0;
  let scale = 1;
  for (let index = 0; index < 10; index += 1) {
    const byte = blob[cursor.offset];
    if (byte === undefined) throw new Error("truncated protobuf varint");
    cursor.offset += 1;
    value += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) {
      if (!Number.isSafeInteger(value)) throw new Error("protobuf varint overflow");
      return value;
    }
    scale *= 128;
  }
  throw new Error("protobuf varint overflow");
}

function packedVarints(bytes: Uint8Array): number[] {
  const values: number[] = [];
  const cursor = { offset: 0 };
  try {
    while (cursor.offset < bytes.length) values.push(readVarint(bytes, cursor));
  } catch {
    // Keep the indices decoded before a malformed tail.
  }
  return values;
}

function fieldBytes(fields: ProtoField[], number: number): Uint8Array | undefined {
  return fields.find((field) => field.number === number && field.bytes)?.bytes;
}

function fieldVarint(fields: ProtoField[], number: number): number | undefined {
  return fields.find((field) => field.number === number && field.varint !== undefined)?.varint;
}

function fieldText(fields: ProtoField[], number: number): string | undefined {
  const bytes = fieldBytes(fields, number);
  const text = bytes ? Buffer.from(bytes).toString("utf8").trim() : "";
  return text ? text : undefined;
}

function positive(value: number | undefined): number | undefined {
  return value !== undefined && value > 0 ? value : undefined;
}

function timestampFromMessage(blob: Uint8Array): string | undefined {
  const fields = decodeFields(blob);
  const seconds = fieldVarint(fields, 1);
  if (!seconds) return undefined;
  const nanos = Math.min(fieldVarint(fields, 2) ?? 0, 999_999_999);
  return new Date(seconds * 1000 + Math.floor(nanos / 1_000_000)).toISOString();
}

function latestMtimeMs(filePath: string): number {
  try {
    const signature = sqliteFileSignature(filePath);
    return Math.max(signature.mtimeMs, signature.walMtimeMs);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function isoMtime(filePath: string): string | undefined {
  const ms = latestMtimeMs(filePath);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}
