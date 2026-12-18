#!/usr/bin/env node
import { spawn } from "node:child_process";
import { isBuiltin } from "node:module";
import { fileURLToPath } from "node:url";

// Node 22.12 and early Node 23 ship SQLite behind a flag. Enable it for the
// bundled CLI only on those versions. Newer Node releases run in-process.
if (isBuiltin("node:sqlite")) {
  await import("./main.js");
} else {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (!(major === 22 && minor === 12) && !(major === 23 && minor < 4)) {
    console.error(`RepoSpend needs Node.js 22.12 or newer with built-in SQLite. Detected ${process.version}. Install Node.js 24 LTS from https://nodejs.org/ and run npx repospend doctor.`);
    process.exit(1);
  }
  const main = fileURLToPath(new URL("./main.js", import.meta.url));
  const child = spawn(process.execPath, ["--experimental-sqlite", main, ...process.argv.slice(2)], { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill(signal));
  child.once("exit", (code, signal) => {
    process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
  });
}
