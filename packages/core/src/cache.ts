import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { threadId } from "node:worker_threads";
import { repospendHome } from "./pricing-storage.js";

const activeCacheVersion = "parse-v3";
let preparedCacheRoot: string | undefined;

export function parseCacheRoot(): string {
  return path.join(repospendHome(), "cache", activeCacheVersion);
}

export function hasJsonCache(namespace: string, keyParts: unknown): boolean {
  const cachePath = cacheEntryPath(namespace, keyParts);
  return Boolean(cachePath && fs.existsSync(cachePath));
}

export function readJsonCache<T>(namespace: string, keyParts: unknown): T | undefined {
  const cachePath = cacheEntryPath(namespace, keyParts);
  if (!cachePath || !fs.existsSync(cachePath)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(cachePath, "utf8")) as T;
  } catch {
    fs.rmSync(cachePath, { force: true });
    return undefined;
  }
}

export function writeJsonCache(namespace: string, keyParts: unknown, value: unknown): void {
  const cachePath = cacheEntryPath(namespace, keyParts);
  if (!cachePath) return;
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    // Several scan workers share this cache and may be stopped mid-write, so entries appear whole or not at all.
    const partial = `${cachePath}.${process.pid}-${threadId}.tmp`;
    fs.writeFileSync(partial, `${JSON.stringify(value)}\n`);
    fs.renameSync(partial, cachePath);
    // A file has one entry. This drops those of its earlier content or an older parser, and writes a stopped worker left unfinished.
    if (cacheOwner(keyParts)) for (const name of fs.readdirSync(path.dirname(cachePath))) {
      if (name !== path.basename(cachePath)) fs.rmSync(path.join(path.dirname(cachePath), name), { force: true });
    }
  } catch {
    // Cache writes are best-effort; source scans should never fail because of cache I/O.
  }
}

export function clearRepoSpendCache(): { path: string; removed: boolean } {
  const target = path.join(repospendHome(), "cache");
  const removed = fs.existsSync(target);
  fs.rmSync(target, { recursive: true, force: true });
  preparedCacheRoot = undefined;
  return { path: target, removed };
}

function cacheEntryPath(namespace: string, keyParts: unknown): string | undefined {
  prepareCacheRoot();
  const safeNamespace = namespace.replace(/[^a-z0-9_-]/gi, "-");
  const owner = cacheOwner(keyParts);
  return path.join(parseCacheRoot(), safeNamespace, ...(owner ? [sha256(owner)] : []), `${sha256(JSON.stringify(keyParts))}.json`);
}

/** The source file an entry was parsed from. Its entries share a folder. */
function cacheOwner(keyParts: unknown): string | undefined {
  const { filePath, dbPath } = (keyParts ?? {}) as { filePath?: unknown; dbPath?: unknown };
  return typeof filePath === "string" ? filePath : typeof dbPath === "string" ? dbPath : undefined;
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function prepareCacheRoot(): void {
  const root = path.join(repospendHome(), "cache");
  if (preparedCacheRoot === root) return;
  preparedCacheRoot = root;
  try {
    fs.mkdirSync(parseCacheRoot(), { recursive: true });
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== activeCacheVersion) {
        fs.rmSync(path.join(root, entry.name), { recursive: true, force: true });
      }
    }
  } catch {
    // Cache cleanup is best-effort.
  }
}
