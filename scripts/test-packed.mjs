// Run after pnpm build. Exercise the actual npm package with lifecycle scripts disabled.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedFixtures } from "./e2e-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-packed-"));
try {
  const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  const home = path.join(sandbox, "home");
  fs.mkdirSync(home);
  const { sessions } = seedFixtures(home);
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
  for (const row of rows) counts[row.sourceClient] = (counts[row.sourceClient] ?? 0) + 1;
  assert.deepEqual(counts, sessions);
  console.log(`Packed RepoSpend ${version} read all ${rows.length} sessions with install scripts disabled.`);
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
}
