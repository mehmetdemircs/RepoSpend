import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { configPath, loadConfigWithWarnings, saveConfig } from "./config.js";

const previousHome = process.env.REPOSPEND_HOME;
let home = "";

beforeEach(() => {
  home = process.env.REPOSPEND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "repospend-config-"));
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  if (previousHome === undefined) delete process.env.REPOSPEND_HOME;
  else process.env.REPOSPEND_HOME = previousHome;
});

const load = (value: unknown) => {
  fs.writeFileSync(configPath(), JSON.stringify(value));
  return loadConfigWithWarnings();
};

it("keeps a valid config unchanged", () => {
  const config = { repos: [{ name: "App", paths: ["/tmp/app"] }], pricingPath: "/tmp/p.json", experimentalSources: { cursor: true } };
  expect(load(config)).toEqual({ config, warnings: [] });
});

it("drops settings of the wrong shape and says which", () => {
  expect(load([1]).config).toEqual({});
  expect(load(null).warnings).toHaveLength(1);
  const result = load({ repos: [{ name: "App", paths: "/tmp/app" }, { name: "Ok", paths: [] }], pricingPath: 5, experimentalSources: true });
  expect(result.config).toEqual({ repos: [{ name: "Ok", paths: [] }] });
  expect(result.warnings).toHaveLength(3);
  expect(load({ repos: {} }).config.repos).toEqual([]);
});

it("keeps a copy of the original before saving over ignored settings", () => {
  const original = { repos: [{ name: "App", paths: "/tmp/app" }] };
  const { config } = load(original);
  saveConfig({ ...config, experimentalSources: { cursor: true } });
  expect(JSON.parse(fs.readFileSync(`${configPath()}.bak`, "utf8"))).toEqual(original);
  fs.rmSync(`${configPath()}.bak`);
  saveConfig({ experimentalSources: { cursor: false } });
  expect(fs.existsSync(`${configPath()}.bak`)).toBe(false);
});
