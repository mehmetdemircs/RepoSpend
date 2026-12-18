import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { NormalizedUsage, PricingRequest, RepoSpendConfig, SourceStatus } from "@repospend/types";
import { readJsonCache, writeJsonCache } from "../cache.js";
import type { PricingTable } from "../pricing.js";
import { buildRequestSession, errorMessage, isoFromMs, nonNegative } from "./request-session.js";
import { sqliteFileSignature, sqliteRows, tableColumns, tableExists, withSqliteSnapshot } from "./sqlite-snapshot.js";
import type { SourceScanWindow } from "./types.js";

// v2: records sessions with message rows so missing-usage sessions stay visible.
// v4: requests carry the OpenCode provider ID for free-model pricing.
const cacheVersion = "opencode-v4";

export interface OpenCodeAdapterOptions {
  opencodeHome?: string;
  config?: RepoSpendConfig;
  scanWindow?: SourceScanWindow;
  pricing: PricingTable;
}

export interface OpenCodeScanStats {
  sourceId: "opencode";
  sourceLabel: "OpenCode";
  homePath: string;
  opencodeHome: string;
  sessionsExists: boolean;
  sessionFileCount: number;
  databaseFileCount: number;
  sessionsImported: number;
  parseFailureCount: number;
  unreadableFileCount: number;
  malformedFileCount: number;
  lastScannedAt: string;
}

export interface OpenCodeScanResult {
  source: SourceStatus;
  sessions: NormalizedUsage[];
  stats: OpenCodeScanStats;
}

interface OpenCodeSession {
  id: string;
  directory: string | undefined;
  title: string | undefined;
  parentId: string | undefined;
  createdAt: string | undefined;
  updatedAt: string | undefined;
}

interface OpenCodeMessage {
  id: string;
  sessionId: string;
  kind: "assistant" | "compaction";
  provider: string | undefined;
  request: PricingRequest;
}

interface OpenCodeDatabase {
  schema: "session_v2" | "legacy" | "session_v2+legacy" | "unsupported";
  sessions: OpenCodeSession[];
  messages: OpenCodeMessage[];
  userPrompts: Array<{ sessionId: string; id: string }>;
  /** Sessions with any user, assistant, or compaction row, including replies without token data. */
  activeSessionIds: string[];
  malformedRows: number;
}

export function scanOpenCode(options: OpenCodeAdapterOptions): OpenCodeScanResult {
  const home = options.opencodeHome ?? defaultOpenCodeHome();
  const warnings: string[] = [];
  const databases = discoverDatabases(home, warnings);
  const sessions = new Map<string, OpenCodeSession & { sourcePath: string }>();
  const messages = new Map<string, OpenCodeMessage>();
  const userPrompts = new Map<string, Set<string>>();
  const activeSessions = new Set<string>();
  const usageSessions = new Set<string>();
  let parseFailureCount = 0;
  let unreadableFileCount = 0;
  let malformedFileCount = 0;

  for (const dbPath of databases) {
    let parsed: OpenCodeDatabase;
    try {
      parsed = readDatabase(dbPath);
    } catch (error) {
      parseFailureCount += 1;
      unreadableFileCount += 1;
      warnings.push(`Unable to read OpenCode database at ${dbPath}: ${errorMessage(error)}`);
      continue;
    }
    if (parsed.schema === "unsupported") {
      parseFailureCount += 1;
      warnings.push(`OpenCode database at ${dbPath} has no session_message or message table; skipped.`);
      continue;
    }
    if (parsed.malformedRows > 0) {
      malformedFileCount += 1;
      warnings.push(`Skipped ${parsed.malformedRows} malformed OpenCode message rows in ${dbPath}`);
    }
    for (const session of parsed.sessions) if (!sessions.has(session.id)) sessions.set(session.id, { ...session, sourcePath: dbPath });
    // Message ids are globally unique; a v2 row and its migrated legacy copy collapse to one request.
    for (const message of parsed.messages) {
      usageSessions.add(message.sessionId);
      if (!messages.has(message.id)) messages.set(message.id, message);
    }
    for (const sessionId of parsed.activeSessionIds ?? []) activeSessions.add(sessionId);
    for (const { sessionId, id } of parsed.userPrompts) {
      const ids = userPrompts.get(sessionId) ?? new Set<string>();
      ids.add(id);
      userPrompts.set(sessionId, ids);
    }
  }

  const bySession = new Map<string, OpenCodeMessage[]>();
  for (const message of messages.values()) bySession.set(message.sessionId, [...(bySession.get(message.sessionId) ?? []), message]);
  // Sessions with activity but no token data stay visible with unknown cost; sessions whose usage
  // was entirely deduped into another session (echoes) do not.
  for (const sessionId of activeSessions) if (!usageSessions.has(sessionId) && !bySession.has(sessionId)) bySession.set(sessionId, []);
  const result: NormalizedUsage[] = [];
  for (const [sessionId, sessionMessages] of bySession) {
    const session = sessions.get(sessionId);
    const requests = sessionMessages.map((message) => message.request).sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? ""));
    const compactions = sessionMessages.filter((message) => message.kind === "compaction").length;
    result.push(buildRequestSession({
      id: `opencode:${sessionId}`,
      sourceClient: "opencode",
      sourceApp: "OpenCode",
      sourcePath: session?.sourcePath ?? databases[0] ?? home,
      cwd: session?.directory,
      title: session?.title,
      provider: sessionMessages.find((message) => message.provider)?.provider,
      requests,
      fallbackStartedAt: session?.createdAt,
      fallbackEndedAt: session?.updatedAt,
      userPromptCount: userPrompts.get(sessionId)?.size ?? 0,
      assistantMessageCount: sessionMessages.length - compactions,
      rawEventCount: sessionMessages.length,
      parseErrors: [],
      warnings: session ? [] : ["opencode_session_metadata_missing"],
      surfaceReason: "OpenCode local SQLite database",
      sourceMetadata: { opencode: { sessionId, parentSessionId: session?.parentId, compactionCount: compactions } },
    }, options));
  }
  result.sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));

  if (!fs.existsSync(home)) warnings.push(`OpenCode data directory not found at ${home}`);
  return {
    source: { id: "opencode", label: "OpenCode", available: databases.length > 0, paths: [home, ...databases], warnings },
    sessions: result,
    stats: {
      sourceId: "opencode",
      sourceLabel: "OpenCode",
      homePath: home,
      opencodeHome: home,
      sessionsExists: databases.length > 0,
      sessionFileCount: databases.length,
      databaseFileCount: databases.length,
      sessionsImported: result.length,
      parseFailureCount,
      unreadableFileCount,
      malformedFileCount,
      lastScannedAt: new Date().toISOString(),
    },
  };
}

export function defaultOpenCodeHome(): string {
  // OpenCode uses XDG data paths on every platform, including macOS and Windows.
  const xdg = process.env.XDG_DATA_HOME;
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".local", "share"), "opencode");
}

function discoverDatabases(home: string, warnings: string[]): string[] {
  try {
    return fs.readdirSync(home, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^opencode.*\.db$/i.test(entry.name))
      .map((entry) => path.join(home, entry.name))
      // The main opencode.db is read first so duplicated message ids stay with its sessions.
      .sort((a, b) => Number(path.basename(a) !== "opencode.db") - Number(path.basename(b) !== "opencode.db") || a.localeCompare(b));
  } catch (error) {
    if (fs.existsSync(home)) warnings.push(`Unable to list OpenCode data directory at ${home}: ${errorMessage(error)}`);
    return [];
  }
}

function readDatabase(dbPath: string): OpenCodeDatabase {
  const key = { version: cacheVersion, dbPath: path.resolve(dbPath), ...sqliteFileSignature(dbPath) };
  const cached = readJsonCache<OpenCodeDatabase>("opencode-db", key);
  if (cached) return cached;
  const parsed = withSqliteSnapshot(dbPath, parseOpenCodeDatabase);
  writeJsonCache("opencode-db", key, parsed);
  return parsed;
}

export function parseOpenCodeDatabase(db: DatabaseSync): OpenCodeDatabase {
  const hasV2 = tableExists(db, "session_message");
  const hasLegacy = tableExists(db, "message");
  const out: OpenCodeDatabase = { schema: hasV2 && hasLegacy ? "session_v2+legacy" : hasV2 ? "session_v2" : hasLegacy ? "legacy" : "unsupported", sessions: [], messages: [], userPrompts: [], activeSessionIds: [], malformedRows: 0 };
  const active = new Set<string>();
  for (const table of ["session_v2", "session"]) {
    if (!tableExists(db, table)) continue;
    const columns = tableColumns(db, table);
    if (!columns.has("id")) continue;
    const select = ["id", ...["directory", "title", "parent_id", "time_created", "time_updated"].map((column) => (columns.has(column) ? column : `NULL AS ${column}`))].join(", ");
    for (const row of db.prepare(`SELECT ${select} FROM ${table}`).all() as Array<Record<string, unknown>>) {
      out.sessions.push({
        id: String(row.id),
        directory: typeof row.directory === "string" && row.directory ? row.directory : undefined,
        title: typeof row.title === "string" && row.title ? row.title : undefined,
        parentId: typeof row.parent_id === "string" && row.parent_id ? row.parent_id : undefined,
        createdAt: isoFromMs(row.time_created),
        updatedAt: isoFromMs(row.time_updated),
      });
    }
  }
  if (hasV2 && hasColumns(db, "session_message", ["id", "session_id", "type", "data"])) {
    const timeColumn = tableColumns(db, "session_message").has("time_created") ? "time_created" : "NULL AS time_created";
    for (const row of sqliteRows(db, `SELECT id, session_id, type, ${timeColumn}, CASE WHEN type IN ('assistant','compaction') THEN data END AS data FROM session_message WHERE type IN ('assistant','compaction','user')`) as Iterable<Record<string, unknown>>) {
      active.add(String(row.session_id));
      if (row.type === "user") {
        out.userPrompts.push({ sessionId: String(row.session_id), id: String(row.id) });
        continue;
      }
      addMessage(out, row, row.type === "compaction" ? "compaction" : "assistant");
    }
  }
  if (hasLegacy && hasColumns(db, "message", ["id", "session_id", "data"])) {
    const timeColumn = tableColumns(db, "message").has("time_created") ? "time_created" : "NULL AS time_created";
    for (const row of sqliteRows(db, `SELECT id, session_id, ${timeColumn}, data FROM message`) as Iterable<Record<string, unknown>>) {
      const data = parseJson(row.data);
      if (data === undefined) {
        out.malformedRows += 1;
        continue;
      }
      if (data.role !== "user" && data.role !== "assistant") continue;
      active.add(String(row.session_id));
      if (data.role === "user") {
        out.userPrompts.push({ sessionId: String(row.session_id), id: String(row.id) });
        continue;
      }
      addMessage(out, { ...row, data }, data.summary === true ? "compaction" : "assistant");
    }
  }
  out.activeSessionIds = [...active];
  return out;
}

function addMessage(out: OpenCodeDatabase, row: Record<string, unknown>, kind: OpenCodeMessage["kind"]): void {
  const data = typeof row.data === "object" && row.data !== null ? row.data as Record<string, unknown> : parseJson(row.data);
  if (!data) {
    out.malformedRows += 1;
    return;
  }
  const tokens = asRecord(data.tokens);
  if (!tokens) return;
  const cache = asRecord(tokens.cache);
  const input = nonNegative(tokens.input);
  const cacheRead = nonNegative(cache?.read);
  const cacheWrite = nonNegative(cache?.write);
  const output = nonNegative(tokens.output);
  const reasoning = nonNegative(tokens.reasoning);
  if (input + cacheRead + cacheWrite + output + reasoning === 0) return;
  const model = asRecord(data.model);
  const rawModel = stringValue(model?.id) ?? stringValue(data.modelID);
  const time = asRecord(data.time);
  // OpenCode reports input, cache reads, and cache writes as separate buckets and reasoning apart
  // from output (reasoning can exceed output), so normalized input is their sum.
  const totalInput = input + cacheRead + cacheWrite;
  out.messages.push({
    id: String(row.id),
    sessionId: String(row.session_id),
    kind,
    provider: stringValue(model?.providerID) ?? stringValue(data.providerID),
    request: {
      model: pricingModel(rawModel),
      inputTokens: totalInput,
      cachedInputTokens: cacheRead,
      cacheCreationInputTokens: cacheWrite,
      outputTokens: output,
      reasoningTokens: reasoning,
      requestInputTokens: totalInput,
      timestamp: isoFromMs(time?.created) ?? isoFromMs(row.time_created),
      sourceClient: "opencode",
      // A routed ID (`x/model`) is priced by its last segment, so it never counts as an exact provider model.
      ...(rawModel && !rawModel.includes("/") ? { provider: stringValue(model?.providerID) ?? stringValue(data.providerID) } : {}),
    },
  });
}

/** Routed ids such as `anthropic/claude-sonnet-4.5` price by their final segment. */
function pricingModel(model: string | undefined): string | undefined {
  const last = model?.split("/").at(-1)?.trim();
  return last ? last : undefined;
}

function hasColumns(db: DatabaseSync, table: string, columns: string[]): boolean {
  const existing = tableColumns(db, table);
  return columns.every((column) => existing.has(column));
}

function parseJson(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "string") return undefined;
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
