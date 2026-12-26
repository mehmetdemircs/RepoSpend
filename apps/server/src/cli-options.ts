import { parseArgs } from "node:util";
import { lowerBound, upperBound } from "@repospend/core";
import type { UsageFilters } from "@repospend/types";
import type { DashboardReadOptions } from "./data.js";

const sources = ["codex", "claude", "copilot", "antigravity", "gemini-cli", "opencode", "cursor"];
const list = { type: "string", multiple: true } as const;
const text = { type: "string" } as const;
const flag = { type: "boolean" } as const;

export interface CliOptions {
  filters: UsageFilters;
  dashboard: DashboardReadOptions;
  format: "json" | "csv";
}

/** Rejects anything it does not recognize, so a typo never reports unfiltered numbers as if they were filtered. */
export function parseCliOptions(args: string[], command?: string): CliOptions {
  const { values } = parseArgs({
    args,
    strict: true,
    options: {
      source: list,
      sourceApp: list,
      "source-app": list,
      app: list,
      repo: list,
      model: list,
      from: text,
      to: text,
      splitSourceApps: flag,
      "split-source-apps": flag,
      ...(command === "export" ? { format: text } : {}),
    },
  });
  const format = (values as { format?: string }).format ?? "json";
  if (format !== "json" && format !== "csv") throw new Error(`Unknown --format "${format}". Use json or csv.`);

  const source = items("--source", values.source);
  const unknown = source.find((value) => value !== "all" && !sources.includes(value));
  if (unknown) throw new Error(`Unknown --source "${unknown}". Use all, ${sources.join(", ")}.`);
  const from = dateOption("--from", values.from);
  const to = dateOption("--to", values.to);
  if (from && to && lowerBound(from)! > upperBound(to)!) throw new Error(`--from ${from} is after --to ${to}.`);

  const filters: UsageFilters = {};
  const sourceApp = items("--source-app", [...(values.sourceApp ?? []), ...(values["source-app"] ?? []), ...(values.app ?? [])]);
  const repo = items("--repo", values.repo);
  const model = items("--model", values.model);
  if (source.length && !source.includes("all")) filters.source = source;
  if (sourceApp.length) filters.sourceApp = sourceApp;
  if (repo.length) filters.repo = repo;
  if (model.length) filters.model = model;
  if (from) filters.from = from;
  if (to) filters.to = to;
  return { filters, dashboard: { splitSourceApps: Boolean(values.splitSourceApps || values["split-source-apps"]) }, format };
}

/** The dashboard port from REPOSPEND_PORT, or 2005. */
export function dashboardPort(value = process.env.REPOSPEND_PORT): number {
  if (!value?.trim()) return 2005;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`REPOSPEND_PORT must be a whole number from 1 to 65535, not "${value}".`);
  return port;
}

function dateOption(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const day = value.slice(0, 10);
  const parsed = /^\d{4}-\d{2}-\d{2}(T.+)?$/.test(value) ? new Date(`${day}T00:00:00.000Z`) : undefined;
  // Date rolls 2026-02-30 over to March, so compare the day back.
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day || Number.isNaN(Date.parse(value))) {
    throw new Error(`${name} needs a real date as YYYY-MM-DD, not "${value}".`);
  }
  return value;
}

function items(name: string, values: string[] = []): string[] {
  const lists = values.map((value) => value.split(",").map((item) => item.trim()).filter(Boolean));
  // An empty shell variable must not turn into a report on everything.
  if (lists.some((list) => !list.length)) throw new Error(`${name} needs a value.`);
  return [...new Set(lists.flat())];
}
