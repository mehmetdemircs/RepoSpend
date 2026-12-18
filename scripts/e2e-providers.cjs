// Preloaded into the e2e test server only (NODE_OPTIONS --require). Claude, Antigravity and the Codex
// app server get fixed fixtures on every OS; unexpected provider calls fail and are logged, never executed.
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const { syncBuiltinESMExports } = require("node:module");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");

const log = process.env.REPOSPEND_E2E_PROVIDER_LOG;
if (!log) throw new Error("REPOSPEND_E2E_PROVIDER_LOG is required");
const name = (file) => path.basename(String(file)).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
const isProvider = (file) => ["claude", "agy", "codex"].includes(name(file));

function reply(file, args) {
  const call = [name(file), ...args].join(" ");
  fs.appendFileSync(log, call + "\n");
  if (call === "claude auth status")
    return JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max", apiProvider: "firstParty" });
  if (name(file) === "claude" && args.at(-2) === "-p" && args.at(-1) === "/usage")
    return "You are using your subscription.\nCurrent session: 20% used\nCurrent week (all models): 40% used\n";
  if (call === "agy usage --json") return JSON.stringify({ response: "Gemini Models\tWeekly Limit Remaining\t80%\t" });
  fs.appendFileSync(log, "UNEXPECTED " + call + "\n");
  throw Object.assign(new Error("Unexpected provider call: " + call), { code: "E2E_UNEXPECTED" });
}

// A weekly-only plan, so the dashboard must not invent a short window. Each JSON-RPC method is logged.
function codexAppServer(args) {
  const call = ["codex", ...args].join(" ");
  fs.appendFileSync(log, call + "\n");
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  child.kill = () => (child.stdout.end(), true);
  if (call !== "codex app-server") {
    fs.appendFileSync(log, "UNEXPECTED " + call + "\n");
    process.nextTick(() => child.emit("error", Object.assign(new Error("Unexpected provider call"), { code: "E2E_UNEXPECTED" })));
    return child;
  }
  let buffer = "";
  child.stdin.setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      fs.appendFileSync(log, "codex rpc " + message.method + "\n");
      const result = message.id === 1 ? { userAgent: "e2e" }
        : message.id === 2 ? { rateLimits: { limitId: "codex", primary: null, secondary: { usedPercent: 30, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 } } }
        : undefined;
      if (result) child.stdout.write(JSON.stringify({ id: message.id, result }) + "\n");
    }
  });
  return child;
}

const execFile = cp.execFile;
cp.execFile = function (file, args, options, callback) {
  if (!isProvider(file)) return execFile.apply(this, arguments);
  const done = [args, options, callback].find((f) => typeof f === "function");
  process.nextTick(() => {
    try {
      done?.(null, reply(file, Array.isArray(args) ? args : []), "");
    } catch (error) {
      done?.(error, "", "");
    }
  });
  return { stdin: { end() {} }, kill() {} };
};
cp.execFile[promisify.custom] = (...args) => {
  let child;
  const pending = new Promise((resolve, reject) => {
    child = cp.execFile(...args, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr }));
  });
  pending.child = child;
  return pending;
};
for (const method of ["spawn", "spawnSync", "execFileSync"]) {
  const original = cp[method];
  cp[method] = function (file, ...rest) {
    if (method === "spawn" && name(file) === "codex") return codexAppServer(rest[0] ?? []);
    if (isProvider(file)) {
      fs.appendFileSync(log, `UNEXPECTED ${method} ${name(file)}\n`);
      throw new Error("Unexpected provider " + method);
    }
    return original.call(this, file, ...rest);
  };
}
syncBuiltinESMExports();
