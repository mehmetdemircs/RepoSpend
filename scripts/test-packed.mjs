// Run after pnpm build. Exercise the actual npm package with lifecycle scripts disabled.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { seedFixtures } from "./e2e-fixtures.mjs";

// A fictional rollout (1,000 input and 100 output tokens), stored compressed because Node 22.12 cannot compress it here.
const compressedId = "00000000-0000-4000-8000-00000000c0de";
const compressedRollout = "KLUv/WA7AWUHAAKOKiBgh6oDgFfVRMCskC7abBTUUJ4h6HoYqC0lkFAYAg/rBIQYY8w8LPX2abiHRNEBldSPzDzoDJ9buiSGSXNiq3DLQSXYs3BL2mmBsmWDFBKm33J0psq2PtB2qxK3gE2I8Yupo6tawOUfZ8ntarUUhtfaYKB+XJVUACYzD8bk0ZX1BrqSljHS+3GBzCwkyhOAOAY5JoEkcvTXUrO21T+eWlvidjErH10fo98IGQD8hgngHFLgVWCxm+x6WoJPuXA6ubm0D+oNMoJ6wyqzkzIEgHL9Jp5kOILg0ICMEqis7KSFEpsSWLjEo+X2";

const root = fileURLToPath(new URL("../", import.meta.url));
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-packed-"));
try {
  const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  const home = path.join(sandbox, "home");
  fs.mkdirSync(home);
  const { sessions } = seedFixtures(home);
  fs.writeFileSync(path.join(home, ".codex", "sessions", `rollout-2026-12-15T10-00-00-${compressedId}.jsonl.zst`), Buffer.from(compressedRollout, "base64"));
  fs.writeFileSync(path.join(sandbox, "package.json"), JSON.stringify({ name: "packed-smoke", private: true }));
  const run = (cmd, args, cwd, env) => execFileSync(cmd, args, { cwd, env, encoding: "utf8", timeout: 120_000 });
  run("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", sandbox], root);
  run("npm", ["install", "--prefix", sandbox, "--ignore-scripts", "--no-save", "--no-audit", "--no-fund", `./repospend-${version}.tgz`], sandbox);
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local/share"),
    REPOSPEND_NO_OPEN: "1",
    npm_config_offline: "true",
    npm_config_ignore_scripts: "true",
  };
  const rows = JSON.parse(run("npx", ["repospend", "export", "--format", "json"], sandbox, env));
  const counts = {};
  const compressed = rows.filter((row) => row.id === compressedId);
  if (zlib.createZstdDecompress) {
    assert.deepEqual(compressed.map((row) => row.totalTokens), [1100]);
    assert.ok(compressed[0].estimatedCostUsd > 0);
  } else {
    assert.deepEqual(compressed, []);
    const { sources } = JSON.parse(run("npx", ["repospend", "scan"], sandbox, env));
    assert.match(sources.find((source) => source.id === "codex").warnings.join("\n"), /needs Node\.js 22\.15\+ or 23\.8\+/);
  }
  for (const row of rows.filter((row) => row !== compressed[0])) counts[row.sourceClient] = (counts[row.sourceClient] ?? 0) + 1;
  assert.deepEqual(counts, sessions);
  console.log(`Packed RepoSpend ${version} read all ${rows.length} sessions with install scripts disabled${compressed.length ? ", including compressed Codex history" : " and explained how to read compressed Codex history"}.`);
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
}
