import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { providerPricingKey, type RepoSpendConfig } from "@repospend/types";
import { defaultPricing, migrateLegacyBundledPricing, type PricingTable } from "./pricing.js";

export function loadPricingTable(pricingPath?: string): PricingTable {
  if (!pricingPath) {
    return defaultPricing;
  }

  try {
    const resolved = path.resolve(pricingPath);
    const stored = JSON.parse(fs.readFileSync(resolved, "utf8")) as PricingTable;
    return { ...defaultPricing, ...Object.fromEntries(Object.entries(migrateLegacyBundledPricing(stored)).map(([key, row]) => [canonicalPricingKey(key), row])) };
  } catch {
    return defaultPricing;
  }
}

/** Requests look up `provider/model` rows in lower case, so a row typed as `Ollama/Qwen3` still applies. Bare models keep their case. */
function canonicalPricingKey(key: string): string {
  const slash = key.indexOf("/");
  return (slash > 0 && providerPricingKey(key.slice(0, slash), key.slice(slash + 1))) || key;
}

export function resolvePricingPath(config: RepoSpendConfig = {}): string {
  return config.pricingPath ? path.resolve(repospendHome(), config.pricingPath) : path.join(repospendHome(), "pricing.json");
}

export function savePricingTable(pricingPath: string, pricing: PricingTable): void {
  fs.mkdirSync(path.dirname(pricingPath), { recursive: true });
  fs.writeFileSync(pricingPath, `${JSON.stringify(pricing, null, 2)}\n`);
}

export function repospendHome(): string {
  return process.env.REPOSPEND_HOME || path.join(os.homedir(), ".repospend");
}
