import { publicDemo } from "./demo";
import type { Filters, MetricKey, RangePreset, ViewKey } from "./app-types";
import { metricOptions, rangeOptions } from "./app-types";
import { dateInputValue, presetRange } from "./ui-utils";

export function parseUrlState(): { activeView: ViewKey; filters: Filters; rangePreset: RangePreset; metric: MetricKey; selectedRepo: string | null; selectedSessionId: string | null } {
  const params = new URLSearchParams(window.location.search);
  const pathParts = window.location.pathname.split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  // Static hosts can decode %2F and collapse consecutive slashes before serving the SPA.
  const repoPath = pathParts[0] === "repos" && pathParts[1] ? pathParts.slice(1).join("/") : null;
  const selectedRepo = publicDemo && repoPath?.startsWith("demo/") ? "/" + repoPath : repoPath;
  const rangePreset = parseRangePreset(params.get("range"));
  const range = rangePreset === "custom"
    ? { from: params.get("from") ?? "", to: params.get("to") ?? "" }
    : presetRange(rangePreset);
  return {
    activeView: parsePathView(pathParts) ?? "dashboard",
    rangePreset,
    filters: {
      source: parseListParam(params, "source"),
      sourceApp: parseListParam(params, "sourceApp"),
      repo: selectedRepo && !params.has("repo") ? [selectedRepo] : parseListParam(params, "repo"),
      model: parseListParam(params, "model"),
      ...range,
    },
    metric: parseMetric(params.get("metric")),
    selectedRepo,
    selectedSessionId: pathParts[0] === "sessions" && pathParts[1] ? pathParts.slice(1).join("/") : null,
  };
}

export function buildUrlPath({ activeView, selectedRepo, selectedSessionId }: { activeView: ViewKey; selectedRepo: string | null; selectedSessionId: string | null }): string {
  if (activeView === "sessionDetail" && selectedSessionId) return `/sessions/${encodeURIComponent(selectedSessionId)}`;
  if (activeView === "repoDetail" && selectedRepo) {
    if (publicDemo && selectedRepo.startsWith("/demo/")) return "/repos" + selectedRepo.split("/").map(encodeURIComponent).join("/");
    return `/repos/${encodeURIComponent(selectedRepo)}`;
  }
  if (activeView === "sessions") return "/sessions";
  if (activeView === "repos") return "/repos";
  if (activeView === "models") return "/models";
  if (activeView === "costLab") return "/cost-lab";
  if (activeView === "commands") return "/agent-friction";
  if (activeView === "insights") return "/insights";
  if (activeView === "agents" || activeView === "efficiency" || activeView === "capacity") return "/"+activeView;
  if (activeView === "rtk") return "/rtk";
  if (activeView === "settings") return "/settings";
  return "/";
}

export function buildUrlSearch({
  filters,
  rangePreset,
  metric,
  includeDefaultRange = false,
}: {
  filters: Filters;
  rangePreset: RangePreset;
  metric: MetricKey;
  includeDefaultRange?: boolean;
}): string {
  const params = new URLSearchParams();
  setListParam(params, "source", filters.source);
  setListParam(params, "sourceApp", filters.sourceApp);
  setListParam(params, "repo", filters.repo);
  setListParam(params, "model", filters.model);
  appendRange(params, rangePreset, filters, includeDefaultRange);
  if (metric !== "totalTokens") params.set("metric", metric);
  return queryString(params);
}

export function buildRangeSearch(rangePreset: RangePreset, filters: Filters): string {
  const params = new URLSearchParams();
  appendRange(params, rangePreset, filters, false);
  return queryString(params);
}

function appendRange(params: URLSearchParams, rangePreset: RangePreset, filters: Filters, includeDefaultRange: boolean) {
  if (includeDefaultRange || rangePreset !== "last7") params.set("range", rangePreset);
  if (rangePreset === "custom") {
    if (filters.from) params.set("from", dateInputValue(filters.from));
    if (filters.to) params.set("to", dateInputValue(filters.to));
  }
}

function queryString(params: URLSearchParams): string {
  const search = params.toString();
  return search ? `?${search}` : "";
}

export function parsePathView(pathParts: string[]): ViewKey | undefined {
  if (pathParts.length === 0) return undefined;
  if (pathParts[0] === "sessions") return pathParts[1] ? "sessionDetail" : "sessions";
  if (pathParts[0] === "repos") return pathParts[1] ? "repoDetail" : "repos";
  if (pathParts[0] === "models") return "models";
  if (pathParts[0] === "cost-lab") return "costLab";
  if (pathParts[0] === "agent-friction" || pathParts[0] === "commands") return "commands";
  if (pathParts[0] === "insights") return "insights";
  if (pathParts[0] === "agents" || pathParts[0] === "efficiency" || pathParts[0] === "capacity") return pathParts[0];
  if (pathParts[0] === "rtk") return "rtk";
  if (pathParts[0] === "settings") return "settings";
  return undefined;
}

function parseRangePreset(value: string | null): RangePreset {
  return rangeOptions.some((option) => option.value === value) ? value as RangePreset : "last7";
}

function parseMetric(value: string | null): MetricKey {
  return metricOptions.some((option) => option.value === value) ? value as MetricKey : "totalTokens";
}

function parseListParam(params: URLSearchParams, primary: string, fallback?: string): string[] {
  const values = [...params.getAll(primary), ...(fallback ? params.getAll(fallback) : [])];
  return [...new Set(values.flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean))];
}

function setListParam(params: URLSearchParams, key: string, values: string[]): void {
  if (values.length) params.set(key, values.join(","));
}
