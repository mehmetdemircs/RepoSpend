import type { AnalysisPricingMode, DashboardFilterOptions, DashboardRepo, DashboardSnapshot, NormalizedUsage, SourceClient, UsageFilters } from "@repospend/types";

export interface DashboardReadOptions {
  splitSourceApps?: boolean;
}

export interface AnalysisReadOptions extends DashboardReadOptions {
  pricingMode: AnalysisPricingMode;
  whatIfModel?: string | undefined;
  compare?: string[] | undefined;
  whatIfFrom?: string[] | undefined;
}

export function parseAnalysisOptions(query: Record<string, unknown>): AnalysisReadOptions {
  return {
    pricingMode: query.pricing === "historical" ? "historical" : "current",
    compare: listQuery(query.compare)?.slice(0, 2),
    whatIfModel: stringQuery(query.whatIf)?.slice(0, 200),
    whatIfFrom: listQuery(query.whatIfFrom)?.slice(0, 50),
    ...parseDashboardOptions(query),
  };
}

export function parseFilters(query: Record<string, unknown>): UsageFilters {
  const filters: UsageFilters = {};
  const source = listQuery(query.source);
  const sourceApp = listQuery(query.sourceApp);
  const repo = listQuery(query.repo);
  const model = listQuery(query.model);
  const from = stringQuery(query.from);
  const to = stringQuery(query.to);
  if (source) filters.source = source;
  if (sourceApp) filters.sourceApp = sourceApp;
  if (repo) filters.repo = repo;
  if (model) filters.model = model;
  if (from) filters.from = from;
  if (to) filters.to = to;
  return filters;
}

export function parseDashboardOptions(query: Record<string, unknown>): DashboardReadOptions {
  return {
    splitSourceApps: query.splitSourceApps === "true" || query.splitSourceApps === "1",
  };
}

function stringQuery(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function listQuery(value: unknown): string[] | undefined {
  const values = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const parsed = values.flatMap((item) => typeof item === "string" ? item.split(",") : []).map((item) => item.trim()).filter(Boolean);
  return parsed.length ? parsed : undefined;
}

/** Repo rollups repeat every top-level session. Responses send each session once; clients regroup by repoRoot. */
export function responseRepos(repos: DashboardSnapshot["repos"]): DashboardRepo[] {
  return repos.map(({ sessions, ...repo }) => (void sessions, repo));
}

/** Filter choices without per-session payloads, for pages that never list sessions. */
export function dashboardFilterOptions(data: DashboardSnapshot): DashboardFilterOptions {
  const totals = new Map<SourceClient, number>();
  for (const session of data.sessions) totals.set(session.sourceClient, (totals.get(session.sourceClient) ?? 0) + session.totalTokens);
  return {
    sources: data.sources,
    sourceTotals: Array.from(totals, ([sourceClient, totalTokens]) => ({ sourceClient, totalTokens })),
    repos: data.repos.map(({ sessions, days, ...repo }) => (void sessions, void days, repo)),
    models: data.models,
    sourceApps: data.sourceApps,
    scan: data.scan,
  };
}

export function displaySessions(sessions: NormalizedUsage[], options: DashboardReadOptions): NormalizedUsage[] {
  if (!options.splitSourceApps) return sessions;
  return sessions.map((session) => {
    const sourceApp = sourceScopedAppLabel(session);
    return sourceApp === session.sourceApp ? session : { ...session, sourceApp };
  });
}

function sourceScopedAppLabel(session: NormalizedUsage): string {
  const app = session.sourceApp || fallbackSurfaceLabel(session.detectedSurface);
  if (!app || app === "Unknown") return sourceClientLabel(session.sourceClient);
  if (session.sourceClient === "copilot" && app === "Copilot CLI") return "GitHub Copilot CLI";
  const client = sourceClientLabel(session.sourceClient);
  // "Gemini CLI" already names its client; avoid "Gemini CLI on Gemini CLI".
  if (!shouldScopeApp(app) || app.toLowerCase().startsWith(client.toLowerCase())) return app;
  return `${client} on ${app}`;
}

function shouldScopeApp(app: string): boolean {
  const normalized = app.toLowerCase();
  return normalized.includes("vs code") || normalized.includes("vscode") || normalized.includes("terminal") || normalized.includes("cli");
}

function sourceClientLabel(source: NormalizedUsage["sourceClient"]): string {
  if (source === "codex") return "Codex";
  if (source === "claude") return "Claude Code";
  if (source === "copilot") return "GitHub Copilot";
  if (source === "gemini-cli") return "Gemini CLI";
  if (source === "opencode") return "OpenCode";
  if (source === "antigravity") return "Antigravity";
  if (source === "cursor") return "Cursor";
  return "Unknown";
}

function fallbackSurfaceLabel(surface: NormalizedUsage["detectedSurface"]): string {
  if (surface === "terminal_cli") return "Terminal";
  if (surface === "vscode_extension") return "VS Code";
  if (surface === "local_agent") return "Desktop local agent";
  if (surface === "codex_exec") return "Codex";
  if (surface === "codex_app_cloud") return "Codex app";
  return "Unknown";
}
