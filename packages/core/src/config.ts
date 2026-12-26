import fs from "node:fs";
import path from "node:path";
import type { RepoSpendConfig } from "@repospend/types";
import { repospendHome } from "./pricing-storage.js";

export function configPath(): string {
  return path.join(repospendHome(), "config.json");
}

export function loadConfig(): RepoSpendConfig {
  return loadConfigWithWarnings().config;
}

export function loadConfigWithWarnings(): { config: RepoSpendConfig; warnings: string[] } {
  const localConfigPath = configPath();
  if (!fs.existsSync(localConfigPath)) {
    return { config: {}, warnings: [] };
  }

  try {
    return usableConfig(JSON.parse(fs.readFileSync(localConfigPath, "utf8")), localConfigPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { config: {}, warnings: [`Unable to parse ${localConfigPath}: ${message}`] };
  }
}

/** Drops settings of the wrong shape, so a hand-edited file costs one setting and a warning instead of the scan. */
function usableConfig(value: unknown, file: string): { config: RepoSpendConfig; warnings: string[] } {
  const isObject = (item: unknown): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item);
  if (!isObject(value)) return { config: {}, warnings: [`Ignored ${file}: it must contain a JSON object.`] };
  const config: Record<string, unknown> = { ...value };
  const warnings: string[] = [];
  const drop = (key: string, expected: string) => {
    delete config[key];
    warnings.push(`Ignored "${key}" in ${file}: expected ${expected}.`);
  };
  if (config.pricingPath !== undefined && typeof config.pricingPath !== "string") drop("pricingPath", "a file path");
  if (config.experimentalSources !== undefined && !isObject(config.experimentalSources)) drop("experimentalSources", 'an object such as {"cursor": true}');
  if (config.repos !== undefined) {
    const repos = Array.isArray(config.repos) ? config.repos : [];
    const valid = repos.filter((repo) => isObject(repo) && typeof repo.name === "string" && Array.isArray(repo.paths) && repo.paths.every((item) => typeof item === "string"));
    if (!Array.isArray(config.repos) || valid.length < repos.length) warnings.push(`Ignored invalid "repos" entries in ${file}: each needs a name and a list of paths.`);
    config.repos = valid;
  }
  return { config: config as RepoSpendConfig, warnings };
}

export function saveConfig(config: RepoSpendConfig): RepoSpendConfig {
  const localConfigPath = configPath();
  fs.mkdirSync(path.dirname(localConfigPath), { recursive: true });
  // Saving drops whatever the load ignored, so keep the hand-edited original.
  if (loadConfigWithWarnings().warnings.length) fs.copyFileSync(localConfigPath, `${localConfigPath}.bak`);
  fs.writeFileSync(localConfigPath, `${JSON.stringify(config, null, 2)}\n`);
  return loadConfig();
}

export function normalizePathForMatch(inputPath: string): string {
  return path.resolve(inputPath).replace(/\/+$/, "");
}

export function aliasForPath(repoRoot: string, config: RepoSpendConfig): string | undefined {
  const resolvedRoot = normalizePathForMatch(repoRoot);
  const match = config.repos?.find((repo) =>
    repo.paths.some((repoPath) => {
      const candidate = normalizePathForMatch(repoPath);
      return resolvedRoot === candidate || resolvedRoot.startsWith(`${candidate}${path.sep}`);
    }),
  );
  return match?.name;
}
