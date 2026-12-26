import type { NormalizedUsage, RepoSpendConfig, SourceStatus } from "@repospend/types";
import type { PricingTable } from "../pricing.js";
import { scanAntigravity, type AntigravityScanStats } from "./antigravity.js";
import { scanClaude, type ClaudeScanStats } from "./claude.js";
import { prepareCodexScan, scanCodex, type CodexPreparation, type CodexScanStats } from "./codex.js";
import { scanCopilot, type CopilotScanStats } from "./copilot.js";
import { scanCursor, type CursorScanStats } from "./cursor.js";
import { scanGeminiCli, type GeminiCliScanStats } from "./gemini-cli.js";
import { scanOpenCode, type OpenCodeScanStats } from "./opencode.js";
import type { BaseScanResult, SourceAdapter, SourceScanWindow } from "./types.js";

export type { BaseScanOptions, BaseScanResult, BaseScanStats, SourceAdapter, SourceScanWindow } from "./types.js";

export interface UsageSourceScanOptions {
  partition?: "codex" | "other";
  config?: RepoSpendConfig;
  pricing: PricingTable;
  codexHome?: string;
  claudeHome?: string;
  cursorHome?: string;
  copilotHome?: string;
  antigravityHome?: string;
  geminiHome?: string;
  opencodeHome?: string;
  scanWindow?: SourceScanWindow;
  codexPrepared?: CodexPreparation;
}

export interface UsageSourceScanResult {
  sources: SourceStatus[];
  sourceStats: Array<CodexScanStats | ClaudeScanStats | CursorScanStats | CopilotScanStats | AntigravityScanStats | GeminiCliScanStats | OpenCodeScanStats>;
  sessions: NormalizedUsage[];
}

interface AdapterEntry {
  adapter: SourceAdapter<{ config?: RepoSpendConfig; scanWindow?: SourceScanWindow; pricing: PricingTable } & Record<string, unknown>, { sourceId: string }>;
  homeKey: "codexHome" | "claudeHome" | "copilotHome" | "cursorHome" | "antigravityHome" | "geminiHome" | "opencodeHome";
  homeOption: string;
  enabled?: (options: UsageSourceScanOptions) => boolean;
}

const codexAdapter: SourceAdapter<Parameters<typeof scanCodex>[0], CodexScanStats> = { id: "codex", scan: scanCodex };
const claudeAdapter: SourceAdapter<Parameters<typeof scanClaude>[0], ClaudeScanStats> = { id: "claude", scan: scanClaude };
const copilotAdapter: SourceAdapter<Parameters<typeof scanCopilot>[0], CopilotScanStats> = { id: "copilot", scan: scanCopilot };
const cursorAdapter: SourceAdapter<Parameters<typeof scanCursor>[0], CursorScanStats> = { id: "cursor", scan: scanCursor };
const antigravityAdapter: SourceAdapter<Parameters<typeof scanAntigravity>[0], AntigravityScanStats> = { id: "antigravity", scan: scanAntigravity };
const geminiCliAdapter: SourceAdapter<Parameters<typeof scanGeminiCli>[0], GeminiCliScanStats> = { id: "gemini-cli", scan: scanGeminiCli };
const opencodeAdapter: SourceAdapter<Parameters<typeof scanOpenCode>[0], OpenCodeScanStats> = { id: "opencode", scan: scanOpenCode };

const adapters: AdapterEntry[] = [
  { adapter: codexAdapter as unknown as AdapterEntry["adapter"], homeKey: "codexHome", homeOption: "codexHome" },
  { adapter: claudeAdapter as unknown as AdapterEntry["adapter"], homeKey: "claudeHome", homeOption: "claudeHome" },
  { adapter: copilotAdapter as unknown as AdapterEntry["adapter"], homeKey: "copilotHome", homeOption: "copilotHome" },
  { adapter: antigravityAdapter as unknown as AdapterEntry["adapter"], homeKey: "antigravityHome", homeOption: "antigravityHome" },
  { adapter: geminiCliAdapter as unknown as AdapterEntry["adapter"], homeKey: "geminiHome", homeOption: "geminiHome" },
  { adapter: opencodeAdapter as unknown as AdapterEntry["adapter"], homeKey: "opencodeHome", homeOption: "opencodeHome" },
  {
    adapter: cursorAdapter as unknown as AdapterEntry["adapter"],
    homeKey: "cursorHome",
    homeOption: "cursorHome",
    enabled: (options) => options.config?.experimentalSources?.cursor === true || Boolean(options.cursorHome),
  },
];

export function scanUsageSources(options: UsageSourceScanOptions): UsageSourceScanResult {
  const sources: SourceStatus[] = [];
  const sourceStats: UsageSourceScanResult["sourceStats"] = [];
  const sessions: NormalizedUsage[] = [];

  for (const entry of adapters) {
    if (options.partition && (entry.adapter.id === "codex") !== (options.partition === "codex")) continue;
    if (entry.enabled && !entry.enabled(options)) continue;
    const home = options[entry.homeKey];
    const result: BaseScanResult = entry.adapter.scan({
      ...(home ? { [entry.homeOption]: home } : {}),
      ...(options.config ? { config: options.config } : {}),
      ...(options.scanWindow ? { scanWindow: options.scanWindow } : {}),
      ...(options.codexPrepared && entry.adapter.id === "codex" ? { prepared: options.codexPrepared } : {}),
      pricing: options.pricing,
    });
    sources.push(result.source);
    sourceStats.push(result.stats as UsageSourceScanResult["sourceStats"][number]);
    sessions.push(...result.sessions);
  }

  return { sources, sourceStats, sessions };
}

/** Full scan, including compressed Codex transcripts that the synchronous adapters cannot decompress themselves. */
export async function scanAllUsageSources(options: UsageSourceScanOptions, parseElsewhere?: (files: string[]) => Promise<void>): Promise<UsageSourceScanResult> {
  if (options.partition === "other") return scanUsageSources(options);
  const codexPrepared = await prepareCodexScan(options, parseElsewhere);
  return scanUsageSources({ ...options, codexPrepared });
}
