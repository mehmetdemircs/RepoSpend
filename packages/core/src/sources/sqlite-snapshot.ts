import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Reads a client-owned SQLite database without touching it. better-sqlite3 cannot open
 * `immutable=1` URIs and a read-only WAL open may create `-shm`/`-wal` sidecars next to the
 * source, so the database (and its committed WAL, if any) is copied into a private temp
 * directory and opened there. The copy is always removed.
 */
export function withSqliteSnapshot<T>(dbPath: string, read: (db: Database.Database) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-sqlite-"));
  const copy = path.join(dir, "snapshot.db");
  let db: Database.Database | undefined;
  try {
    fs.copyFileSync(dbPath, copy);
    const wal = `${dbPath}-wal`;
    if (fs.existsSync(wal)) fs.copyFileSync(wal, `${copy}-wal`);
    db = new Database(copy, { fileMustExist: true });
    return read(db);
  } finally {
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Cache key that changes whenever the database or its WAL changes. */
export function sqliteFileSignature(dbPath: string): { size: number; mtimeMs: number; walSize: number; walMtimeMs: number } {
  const stat = fs.statSync(dbPath);
  let walSize = 0;
  let walMtimeMs = 0;
  try {
    const wal = fs.statSync(`${dbPath}-wal`);
    walSize = wal.size;
    walMtimeMs = wal.mtimeMs;
  } catch {
    // No WAL sidecar: the main file is the whole database.
  }
  return { size: stat.size, mtimeMs: stat.mtimeMs, walSize, walMtimeMs };
}

export function tableExists(db: Database.Database, table: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(table));
}

export function tableColumns(db: Database.Database, table: string): Set<string> {
  return new Set((db.prepare(`PRAGMA table_info(${JSON.stringify(table)})`).all() as Array<{ name: string }>).map((row) => row.name));
}
