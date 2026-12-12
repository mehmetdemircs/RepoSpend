import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NormalizedUsage, PricingRequest, RepoSpendConfig, SourceStatus } from "@repospend/types";
import type { PricingTable } from "../pricing.js";
import { buildRequestSession, errorMessage, isoFromString, nonNegative } from "./request-session.js";
import type { SourceScanWindow } from "./types.js";

const maxFileBytes = 100 * 1024 * 1024;

export interface GeminiCliAdapterOptions {
  geminiHome?: string;
  config?: RepoSpendConfig;
  scanWindow?: SourceScanWindow;
  pricing: PricingTable;
}

export interface GeminiCliScanStats {
  sourceId: "gemini-cli";
  sourceLabel: "Gemini CLI";
  homePath: string;
  geminiHome: string;
  sessionsExists: boolean;
  sessionFileCount: number;
  sessionsImported: number;
  parseFailureCount: number;
  unreadableFileCount: number;
  malformedFileCount: number;
  lastScannedAt: string;
}

export interface GeminiCliScanResult {
  source: SourceStatus;
  sessions: NormalizedUsage[];
  stats: GeminiCliScanStats;
}

interface GeminiSession {
  id: string;
  sourcePath: string;
  projectDir: string;
  cwd: string | undefined;
  startedAt: string | undefined;
  endedAt: string | undefined;
  userPrompts: Set<string>;
  /** Keyed by message id so streamed rewrites and JSON/JSONL copies count once (last write wins). */
  requests: Map<string, PricingRequest>;
  rawEventCount: number;
  parseErrors: string[];
}

export function scanGeminiCli(options: GeminiCliAdapterOptions): GeminiCliScanResult {
  const geminiHome = options.geminiHome ?? path.join(os.homedir(), ".gemini");
  const tmpRoot = path.join(geminiHome, "tmp");
  const warnings: string[] = [];
  const projectRoots = readProjectRegistry(geminiHome, warnings);
  const files = discoverChatFiles(tmpRoot, warnings).filter((file) => mayOverlapWindow(file, options.scanWindow));
  const sessions = new Map<string, GeminiSession>();
  let parseFailureCount = 0;
  let unreadableFileCount = 0;
  let malformedFileCount = 0;

  for (const file of files) {
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      unreadableFileCount += 1;
      parseFailureCount += 1;
      warnings.push(`Unable to read Gemini CLI chat at ${file}: ${errorMessage(error)}`);
      continue;
    }
    const projectDir = projectDirFor(tmpRoot, file);
    const parsed = file.endsWith(".jsonl") ? parseJsonl(text) : parseJsonDocument(text);
    if (parsed.errors.length) {
      malformedFileCount += 1;
      if (!parsed.records.length) parseFailureCount += 1;
    }
    applyRecords(sessions, parsed.records, parsed.errors, file, projectDir, resolveProjectRoot(tmpRoot, projectDir, projectRoots), projectRoots);
  }

  const result = [...sessions.values()]
    .map((session) => buildRequestSession({
      id: `gemini-cli:${session.id}`,
      sourceClient: "gemini-cli",
      sourceApp: "Gemini CLI",
      sourcePath: session.sourcePath,
      cwd: session.cwd,
      title: undefined,
      provider: "google",
      requests: [...session.requests.values()].sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? "")),
      fallbackStartedAt: session.startedAt,
      fallbackEndedAt: session.endedAt,
      userPromptCount: session.userPrompts.size,
      rawEventCount: session.rawEventCount,
      parseErrors: session.parseErrors,
      warnings: session.cwd ? [] : ["gemini_cli_project_path_unresolved"],
      surfaceReason: "Gemini CLI chat recording",
      sourceMetadata: { geminiCli: { projectDir: session.projectDir } },
    }, options))
    .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));

  if (!fs.existsSync(tmpRoot)) warnings.push(`Gemini CLI chat directory not found at ${tmpRoot}`);
  return {
    source: { id: "gemini-cli", label: "Gemini CLI", available: files.length > 0, paths: [geminiHome, tmpRoot, ...files], warnings },
    sessions: result,
    stats: {
      sourceId: "gemini-cli",
      sourceLabel: "Gemini CLI",
      homePath: geminiHome,
      geminiHome,
      sessionsExists: files.length > 0,
      sessionFileCount: files.length,
      sessionsImported: result.length,
      parseFailureCount,
      unreadableFileCount,
      malformedFileCount,
      lastScannedAt: new Date().toISOString(),
    },
  };
}

/** `~/.gemini/tmp/<project>/chats/session-*.json(l)`; `<project>` is a SHA-256 of the root or a registry short id. */
function discoverChatFiles(tmpRoot: string, warnings: string[]): string[] {
  const files: string[] = [];
  let projects: fs.Dirent[];
  try {
    projects = fs.readdirSync(tmpRoot, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const chats = path.join(tmpRoot, project.name, "chats");
    try {
      for (const entry of fs.readdirSync(chats, { withFileTypes: true })) {
        const filePath = path.join(chats, entry.name);
        if (!entry.isFile() || !/\.jsonl?$/i.test(entry.name)) continue;
        if (fs.statSync(filePath).size > maxFileBytes) {
          warnings.push(`Skipped Gemini CLI chat larger than ${maxFileBytes} bytes at ${filePath}`);
          continue;
        }
        files.push(filePath);
      }
    } catch {
      // Project temp folders without recorded chats are normal.
    }
  }
  return files.sort();
}

function parseJsonDocument(text: string): { records: Array<Record<string, unknown>>; errors: string[] } {
  try {
    const value: unknown = JSON.parse(text);
    const root = asRecord(value);
    if (!root) return { records: [], errors: [] };
    const header = { ...root, messages: undefined };
    const messages = Array.isArray(root.messages) ? root.messages.map(asRecord).filter((item): item is Record<string, unknown> => Boolean(item)) : [];
    return { records: [header, ...messages], errors: [] };
  } catch (error) {
    return { records: [], errors: [`json_parse: ${errorMessage(error)}`] };
  }
}

function parseJsonl(text: string): { records: Array<Record<string, unknown>>; errors: string[] } {
  const records: Array<Record<string, unknown>> = [];
  const errors: string[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const record = asRecord(JSON.parse(line));
      if (record) records.push(record);
    } catch (error) {
      errors.push(`jsonl_line_${index + 1}: ${errorMessage(error)}`);
    }
  }
  return { records, errors };
}

function applyRecords(sessions: Map<string, GeminiSession>, records: Array<Record<string, unknown>>, errors: string[], file: string, projectDir: string, cwd: string | undefined, registry: Map<string, string>): void {
  let sessionId = path.basename(file).replace(/\.jsonl?$/i, "");
  let currentModel: string | undefined;
  for (const [index, record] of records.entries()) {
    // Newer recordings may wrap updates as {"$set": {...}}; treat the payload as the record.
    const body = asRecord(record.$set) ?? record;
    sessionId = stringValue(body.sessionId) ?? stringValue(body.session_id) ?? sessionId;
    const projectHash = stringValue(body.projectHash);
    const session = sessionFor(sessions, sessionId, file, projectDir, cwd ?? (projectHash ? registry.get(projectHash) : undefined));
    if (errors.length) session.parseErrors = [...new Set([...session.parseErrors, ...errors])];
    session.rawEventCount += 1;
    const started = isoFromString(body.startTime);
    const updated = isoFromString(body.lastUpdated);
    if (started && (!session.startedAt || started < session.startedAt)) session.startedAt = started;
    if (updated && (!session.endedAt || updated > session.endedAt)) session.endedAt = updated;
    currentModel = stringValue(body.model) ?? currentModel;
    const type = stringValue(body.type);
    if (type === "user") session.userPrompts.add(stringValue(body.id) ?? `${file}:${index}`);
    if (type !== "gemini") continue;
    const request = geminiRequestFromTokens(asRecord(body.tokens), stringValue(body.model) ?? currentModel, isoFromString(body.timestamp));
    if (!request) continue;
    const id = stringValue(body.id) ?? `${request.timestamp ?? "untimed"}:${request.inputTokens}:${request.outputTokens}:${session.requests.size}`;
    session.requests.set(id, request);
  }
}

/**
 * Gemini API usage: `input` (promptTokenCount) already includes `cached`, `thoughts` are billed
 * as output apart from `output` (candidates), and `tool` prompt tokens are extra input. A total
 * that only reconciles with cached added on top marks an exclusive (additive) cached bucket.
 */
export function geminiRequestFromTokens(tokens: Record<string, unknown> | undefined, model: string | undefined, timestamp: string | undefined): PricingRequest | undefined {
  if (!tokens) return undefined;
  const input = nonNegative(tokens.input ?? tokens.prompt ?? tokens.input_tokens);
  const output = nonNegative(tokens.output ?? tokens.candidates ?? tokens.output_tokens);
  const cached = nonNegative(tokens.cached ?? tokens.cached_tokens);
  const thoughts = nonNegative(tokens.thoughts ?? tokens.reasoning ?? tokens.thoughts_tokens);
  const tool = nonNegative(tokens.tool ?? tokens.tool_tokens);
  const total = nonNegative(tokens.total ?? tokens.total_tokens);
  if (input + output + cached + thoughts + tool === 0) return undefined;
  const additiveCache = cached > 0 && (cached > input || (total > 0 && total === input + cached + output + thoughts + tool && total !== input + output + thoughts + tool));
  const promptTokens = (additiveCache ? input + cached : input) + tool;
  return {
    model: model ? normalizeGeminiModel(model) : undefined,
    inputTokens: promptTokens,
    cachedInputTokens: cached,
    cacheCreationInputTokens: 0,
    outputTokens: output,
    reasoningTokens: thoughts,
    requestInputTokens: promptTokens,
    timestamp,
    sourceClient: "gemini-cli",
  };
}

function normalizeGeminiModel(model: string): string {
  return model.trim().toLowerCase().replace(/^models\//, "").replace(/^(?:google|gemini|vertex_ai)\//, "");
}

function sessionFor(sessions: Map<string, GeminiSession>, id: string, file: string, projectDir: string, cwd: string | undefined): GeminiSession {
  const existing = sessions.get(id);
  if (existing) {
    // Prefer the JSONL recording as the session's source path when both formats exist.
    if (file.endsWith(".jsonl") && !existing.sourcePath.endsWith(".jsonl")) existing.sourcePath = file;
    existing.cwd ??= cwd;
    return existing;
  }
  const created: GeminiSession = { id, sourcePath: file, projectDir, cwd, startedAt: undefined, endedAt: undefined, userPrompts: new Set(), requests: new Map(), rawEventCount: 0, parseErrors: [] };
  sessions.set(id, created);
  return created;
}

function projectDirFor(tmpRoot: string, file: string): string {
  return path.relative(tmpRoot, file).split(path.sep)[0] ?? "";
}

/**
 * Maps a tmp project folder back to its workspace: a `.project_root` marker, then the
 * `projects.json` registry (short ids), then a SHA-256 match against registered roots.
 */
function resolveProjectRoot(tmpRoot: string, projectDir: string, registry: Map<string, string>): string | undefined {
  try {
    const marker = fs.readFileSync(path.join(tmpRoot, projectDir, ".project_root"), "utf8").trim();
    if (marker) return marker;
  } catch {
    // Older Gemini CLI versions do not write the marker.
  }
  return registry.get(projectDir);
}

function readProjectRegistry(geminiHome: string, warnings: string[]): Map<string, string> {
  const byId = new Map<string, string>();
  const registryPath = path.join(geminiHome, "projects.json");
  if (!fs.existsSync(registryPath)) return byId;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  } catch (error) {
    warnings.push(`Unable to read Gemini CLI project registry at ${registryPath}: ${errorMessage(error)}`);
    return byId;
  }
  const root = asRecord(parsed);
  const projects = root?.projects ?? root;
  const add = (projectPath: unknown, id: unknown) => {
    if (typeof projectPath !== "string" || !projectPath) return;
    if (typeof id === "string" && id) byId.set(id, projectPath);
    byId.set(crypto.createHash("sha256").update(projectPath).digest("hex"), projectPath);
  };
  if (Array.isArray(projects)) for (const item of projects) add(asRecord(item)?.path ?? asRecord(item)?.root, asRecord(item)?.id ?? asRecord(item)?.name);
  else for (const [projectPath, id] of Object.entries(asRecord(projects) ?? {})) add(projectPath, typeof id === "string" ? id : asRecord(id)?.id ?? asRecord(id)?.name);
  return byId;
}

function mayOverlapWindow(file: string, window: SourceScanWindow | undefined): boolean {
  if (window?.fromMs === undefined) return true;
  try {
    return fs.statSync(file).mtimeMs >= window.fromMs;
  } catch {
    return true;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
