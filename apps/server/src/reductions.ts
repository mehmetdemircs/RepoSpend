import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  loadConfig,
  resolveRepoInfo,
  sqliteFileSignature,
  sqliteRows,
  tableExists,
  withSqliteSnapshot,
} from "@repospend/core";
import type { ReductionReport, RepoSpendConfig, UsageFilters } from "@repospend/types";

import { summarizeReductions, type Command, type Hook, type Recall } from "./reduction-report.js";

export function reductions(db: DatabaseSync, filters: UsageFilters, config: RepoSpendConfig = {}): ReductionReport {
  const invocation = db
    .prepare("PRAGMA table_info(commands)")
    .all()
    .some((c) => c.name === "invocation_id")
    ? "invocation_id"
    : "NULL AS invocation_id";
  const commands = sqliteRows(db,
    `SELECT id,timestamp,project_path,original_cmd,rtk_cmd,input_tokens,output_tokens,${invocation} FROM commands`,
  ) as Iterable<Command>;
  const hooks = tableExists(db, "hook_decisions")
    ? sqliteRows(db, "SELECT timestamp, project_path, raw_cmd, tool_use_id FROM hook_decisions") as Iterable<Hook> : [];
  const recalls = tableExists(db, "recall_events")
    ? sqliteRows(db, "SELECT timestamp,project_path,output_tokens,source_invocation_id FROM recall_events") as Iterable<Recall> : null;
  return summarizeReductions(commands, hooks, recalls, filters, dir =>
    dir && path.isAbsolute(dir) && fs.existsSync(dir) ? resolveRepoInfo(dir, config) : null);
}

let cache: { key: string; value: ReductionReport; expires: number } | undefined;
export function readReductions(filters: UsageFilters) {
  const home = os.homedir();
  const dir =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : process.platform === "win32"
        ? process.env.APPDATA
        : process.env.XDG_DATA_HOME || path.join(home, ".local", "share");
  if (!dir) return { status: "unreadable" as const };
  try {
    const file = path.join(dir, "rtk", "history.db");
    try {
      fs.accessSync(file, fs.constants.R_OK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { status:"unreadable" as const };
      const binary = process.platform === "win32" ? "rtk.exe" : "rtk";
      const found = (process.env.PATH ?? "").split(path.delimiter).some(folder =>
        path.isAbsolute(folder) && fs.existsSync(path.join(folder,binary)));
      return { status:found ? "missing" as const : "not-detected" as const };
    }
    const config = loadConfig();
    const key = JSON.stringify([file, sqliteFileSignature(file), filters.repo, filters.from, filters.to, config.repos]);
    if (cache?.key === key && cache.expires > Date.now()) return cache.value;
    const value = withSqliteSnapshot(file, (db) => reductions(db, filters, config));
    cache = { key, value, expires: Date.now() + 30000 };
    return value;
  } catch {
    return { status:"unreadable" as const };
  }
}
