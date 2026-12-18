import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyRequest } from "fastify";
import { demoCapacity, demoNow } from "./demo/capacity.js";
import { defaultPricing as demoPricing, pricingInfo, pricingContextRules, toCsv } from "@repospend/core";
import type { CostAnalysisResponse, DashboardFilterOptions, DashboardResponse, ModelPricing, RepoSpendConfig, UsageFilters } from "@repospend/types";
import { clearRepoSpendLocalData, clearRepoSpendParseCache, exportCsv, exportJson, parseAnalysisOptions, parseDashboardOptions, parseFilters, readConfigData, readCostAnalysis, readDashboardData, readPricingData, warmDashboardCache, writeConfigData, writePricingData } from "./data.js";
import { dashboardFilterOptions, responseRepos } from "./dashboard-query.js";
import { readDemoEfficiency, readDemoReductions, demoModeEnabled, readDemoCostAnalysis, readDemoDashboardData, readDemoRtkGain } from "./demo/index.js";
import { readRtkGain } from "./rtk.js";
import { withLocalData, clearScanCache, readEfficiency } from "./data.js";
import { capacity } from "./capacity.js";
import { readReductions } from "./reductions.js";

export interface ServerOptions {
  host?: string;
  port?: number;
  portFallbackCount?: number;
  serveWeb?: boolean;
}

export function createServer(options: ServerOptions = {}) {
  const app = Fastify({ logger: false });

  app.addHook("onRequest", async (request, reply) => {
    const mode = request.headers["x-repospend-mode"];
    if (mode !== undefined && mode !== (demoModeEnabled() ? "demo" : "local")) {
      return reply.code(409).send({ error: "Dashboard mode changed. Reload the page to continue." });
    }
    const path = guardRequestPath(request);
    if (isProtectedLocalMutation(request.method, path)) {
      if (!isAllowedLocalHost(request.headers.host)) {
        return reply.code(403).send({ error: "Mutating RepoSpend local settings requires a localhost Host header." });
      }
      if (!isAllowedLocalOrigin(request.headers.origin)) {
        return reply.code(403).send({ error: "Mutating RepoSpend local settings requires a localhost Origin." });
      }
      return;
    }
    if (isSensitiveLocalRead(request.method, path) && request.headers.host && !isAllowedLocalHost(request.headers.host)) {
      return reply.code(403).send({ error: "Reading RepoSpend local data requires a localhost Host header." });
    }
  });

  app.get("/api/health", async () => ({ ok: true, app: "RepoSpend", version: readPackageVersion() }));

  app.get("/api/efficiency", async request => {
    const query = request.query as Record<string, unknown>;
    const filters = parseFilters(query);
    return demoModeEnabled() ? readDemoEfficiency(filters, parseDashboardOptions(query)) : withLocalData(() => readEfficiency(filters, parseDashboardOptions(query)), filters);
  });
  app.get("/api/rtk/global", async () => demoModeEnabled() ? readDemoRtkGain() : readRtkGain());
  app.get("/api/rtk", async request => (demoModeEnabled() ? readDemoReductions : readReductions)(parseFilters(request.query as Record<string, unknown>)));
  app.get("/api/capacity", async () => demoModeEnabled() ? demoCapacity() : capacity(false));
  app.post("/api/capacity", async (request, reply) => {
    if (request.headers["x-repospend-refresh"] !== "usage" ||
        (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host)) {
      return reply.code(403).send({ error: "Use the local capacity refresh button." });
    }
    return demoModeEnabled() ? demoCapacity() : capacity(true);
  });

  app.get("/api/dashboard", async (request): Promise<DashboardResponse | DashboardResponse["summary"] | DashboardFilterOptions> => {
    const query = request.query as Record<string, unknown>;
    const filters = parseFilters(query);
    const dashboardOptions = parseDashboardOptions(query);
    const demoMode = demoModeEnabled();
    const data = demoMode ? readDemoDashboardData(filters, dashboardOptions) : await withLocalData(() => readDashboardData(filters, dashboardOptions), filters);

    const summary = { ...data.summary, skippedZeroTokenSessions: data.skippedZeroTokenSessions };
    if (query.summaryOnly === "1") return summary;
    if (query.optionsOnly === "1") return dashboardFilterOptions(data);
    const configData = demoMode ? { path: "Demo · read-only", config: {} } : readConfigData();
    return {
      ...data,
      repos: responseRepos(data.repos),
      appVersion: readPackageVersion(),
      summary,
      pricing: {
        info: pricingInfo,
        ...(demoMode ? { path: "Demo · bundled rates", defaults: demoPricing, models: demoPricing, contextRules: pricingContextRules() } : readPricingData()),
      },
      config: configData.config,
      configPath: configData.path,
      ...(demoMode ? { rtkGain: readDemoRtkGain() } : {}),
    };
  });

  app.get("/api/analysis", async (request): Promise<CostAnalysisResponse> => {
    const query = request.query as Record<string, unknown>;
    const filters = parseFilters(query);
    const options = parseAnalysisOptions(query);
    const now = new Date();
    return demoModeEnabled() ? readDemoCostAnalysis(filters, options) : readCostAnalysis(filters, options, now);
  });

  app.addHook("preHandler", async (request, reply) => {
    if (demoModeEnabled() && request.routeOptions.url?.startsWith("/api/settings/")) {
      return reply.code(403).send({ error: "Demo settings are read-only." });
    }
  });

  app.put("/api/settings/pricing", async (request) => withLocalData(() => ({
    info: pricingInfo,
    ...writePricingData(validatePricingBody(request.body)),
  })));

  app.put("/api/settings/config", async (request) => withLocalData(() => writeConfigData(validateConfigBody(request.body))));

  app.delete("/api/settings/local-data", async () => withLocalData(clearRepoSpendLocalData));

  app.delete("/api/settings/cache", async () => {
    return withLocalData(clearRepoSpendParseCache);
  });

  app.post("/api/cache/refresh", async () => demoModeEnabled() ? { refreshed: true } : withLocalData(() => { clearScanCache(); return { refreshed: true }; }));
  app.post("/api/cache/warm", async (request) => {
    if (demoModeEnabled()) return { started: false, reason: "demo_mode" };
    const query = request.query as Record<string, unknown>;
    return warmDashboardCache(warmCacheFilters(), parseDashboardOptions(query));
  });

  app.get("/api/export.json", async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    reply.header("content-type", "application/json; charset=utf-8");
    const filters = parseFilters(query);
    if (demoModeEnabled()) return JSON.stringify(readDemoDashboardData(filters, parseDashboardOptions(query)).sessions);
    return withLocalData(() => exportJson(filters, parseDashboardOptions(query)), filters);
  });

  app.get("/api/export.csv", async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", "attachment; filename=\"repospend-export.csv\"");
    const filters = parseFilters(query);
    if (demoModeEnabled()) return toCsv(readDemoDashboardData(filters, parseDashboardOptions(query)).sessions);
    return withLocalData(() => exportCsv(filters, parseDashboardOptions(query)), filters);
  });

  if (options.serveWeb !== false) {
    const serverDist = path.dirname(fileURLToPath(import.meta.url));
    const packagedWebDist = path.resolve(serverDist, "../web-dist");
    const workspaceWebDist = path.resolve(serverDist, "../../web/dist");
    const webDist = fsExists(packagedWebDist) ? packagedWebDist : workspaceWebDist;
    if (!fsExists(webDist)) {
      throw new Error(`RepoSpend web assets are missing. Expected ${packagedWebDist} in the published package, or ${workspaceWebDist} during local development. Run "pnpm pack:prepare" before packaging.`);
    }
    const demoHtml = demoModeEnabled() ? fs.readFileSync(path.join(webDist, "index.html"), "utf8")
      .replace("<html ", `<html data-demo-now="${demoNow}" `) : undefined;
    if (demoHtml) {
      app.get("/", (_, reply) => reply.type("text/html").send(demoHtml));
      app.get("/index.html", (_, reply) => reply.type("text/html").send(demoHtml));
    }
    app.register(fastifyStatic, {
      ...(demoHtml ? { index: false, globIgnore: ["index.html"] } : {}),
      root: webDist,
      prefix: "/",
      wildcard: false,
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith("/api/")) {
        reply.code(404).send({ error: "API route not found" });
        return;
      }
      if (demoHtml) return reply.type("text/html").send(demoHtml);
      reply.sendFile("index.html");
    });
  }

  return app;
}

function fsExists(inputPath: string): boolean {
  return Boolean(inputPath) && path.isAbsolute(inputPath) && fs.existsSync(inputPath);
}

function readPackageVersion(): string {
  const serverDist = path.dirname(fileURLToPath(import.meta.url));
  const packagePath = path.resolve(serverDist, "../package.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(packagePath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "unknown";
  } catch {
    return "unknown";
  }
}

export async function startServer(options: ServerOptions = {}) {
  const port = options.port ?? Number(process.env.REPOSPEND_PORT ?? 2005);
  const host = options.host ?? "127.0.0.1";
  const candidatePorts = portCandidates(port, options.portFallbackCount ?? 20);
  let lastError: unknown;

  for (const candidatePort of candidatePorts) {
    const app = createServer(options);
    try {
      await app.listen({ host, port: candidatePort });
      return { app, url: `http://localhost:${candidatePort}`, port: candidatePort };
    } catch (error) {
      await app.close().catch(() => undefined);
      lastError = error;
      if (!isAddressInUse(error)) throw error;
    }
  }

  throw lastError;
}

function portCandidates(startPort: number, fallbackCount: number): number[] {
  if (!Number.isInteger(startPort) || startPort <= 0 || startPort > 65535) return [2005];
  const count = Math.max(0, Math.min(fallbackCount, 100));
  return Array.from({ length: count + 1 }, (_value, index) => startPort + index).filter((port) => port <= 65535);
}

function isAddressInUse(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "EADDRINUSE");
}

function isProtectedLocalMutation(method: string, url: string): boolean {
  if (method !== "PUT" && method !== "POST" && method !== "DELETE") return false;
  const pathname = routerNormalizedPath(url);
  return pathname === "/api/capacity" || pathname.startsWith("/api/settings/") || pathname.startsWith("/api/cache/");
}

// DNS-rebinding guard: local data reads are still reachable only to callers presenting a
// loopback Host header. CLI and health checks stay open (missing Host is allowed).
const SENSITIVE_LOCAL_READS = new Set(["/api/efficiency", "/api/rtk/global", "/api/rtk", "/api/capacity", "/api/dashboard", "/api/analysis", "/api/export.json", "/api/export.csv"]);

function isSensitiveLocalRead(method: string, url: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  return SENSITIVE_LOCAL_READS.has(routerNormalizedPath(url));
}

// The matched route pattern is the same path the router used, so it is the most reliable
// guard input. When it is not available in this hook, fall back to normalizing the request
// target the way the router does — including absolute-form targets like
// `GET http://host/api/dashboard`, which the router matches on the path portion.
function guardRequestPath(request: FastifyRequest): string {
  const matched = request.routeOptions?.url;
  return typeof matched === "string" ? matched : routerNormalizedPath(request.url);
}

// find-my-way decodes percent-encoded path segments before matching, so the guard must
// compare the same normalized path — a raw URL like /api/%64ashboard would otherwise
// serve /api/dashboard while skipping the Host check.
function routerNormalizedPath(url: string): string {
  const absoluteStripped = url.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, "");
  const raw = absoluteStripped.split("?")[0] ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function isAllowedLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const host = hostFromHeader(hostHeader).toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function isAllowedLocalOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  try {
    return isAllowedLocalHost(new URL(originHeader).host);
  } catch {
    return false;
  }
}

function hostFromHeader(hostHeader: string): string {
  const value = hostHeader.trim();
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end >= 0 ? value.slice(1, end) : value;
  }
  const colonCount = (value.match(/:/g) ?? []).length;
  if (colonCount === 1) return value.slice(0, value.indexOf(":"));
  return value;
}

function validatePricingBody(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Expected JSON body with a models object.");
  }
  const models = (body as { models?: unknown }).models;
  if (!models || typeof models !== "object" || Array.isArray(models)) {
    throw new Error("Expected JSON body with a models object.");
  }

  const validated: Record<string, ModelPricing> = {};
  for (const [model, value] of Object.entries(models as Record<string, unknown>)) {
    if (!model.trim() || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    const inputPerMillion = finiteNumber(row.inputPerMillion);
    const outputPerMillion = finiteNumber(row.outputPerMillion);
    if (inputPerMillion === undefined || outputPerMillion === undefined) continue;
    const modelPricing: ModelPricing = {
      inputPerMillion,
      outputPerMillion,
    };
    const cachedInputPerMillion = finiteNumber(row.cachedInputPerMillion);
    const cacheCreationInput5mPerMillion = finiteNumber(row.cacheCreationInput5mPerMillion);
    const cacheCreationInput1hPerMillion = finiteNumber(row.cacheCreationInput1hPerMillion);
    const cacheCreationInput30mPerMillion = finiteNumber(row.cacheCreationInput30mPerMillion);
    const cacheCreationInput12hPerMillion = finiteNumber(row.cacheCreationInput12hPerMillion);
    const cacheCreationInputPerMillion = finiteNumber(row.cacheCreationInputPerMillion);
    const reasoningOutputPerMillion = finiteNumber(row.reasoningOutputPerMillion);
    if (cachedInputPerMillion !== undefined) modelPricing.cachedInputPerMillion = cachedInputPerMillion;
    if (cacheCreationInput5mPerMillion !== undefined) modelPricing.cacheCreationInput5mPerMillion = cacheCreationInput5mPerMillion;
    if (cacheCreationInput1hPerMillion !== undefined) modelPricing.cacheCreationInput1hPerMillion = cacheCreationInput1hPerMillion;
    if (cacheCreationInput30mPerMillion !== undefined) modelPricing.cacheCreationInput30mPerMillion = cacheCreationInput30mPerMillion;
    if (cacheCreationInput12hPerMillion !== undefined) modelPricing.cacheCreationInput12hPerMillion = cacheCreationInput12hPerMillion;
    if (cacheCreationInputPerMillion !== undefined) modelPricing.cacheCreationInputPerMillion = cacheCreationInputPerMillion;
    if (reasoningOutputPerMillion !== undefined) modelPricing.reasoningOutputPerMillion = reasoningOutputPerMillion;
    if (typeof row.note === "string") modelPricing.note = row.note;
    validated[model] = modelPricing;
  }
  return validated;
}

function validateConfigBody(body: unknown): RepoSpendConfig {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const input = body as Record<string, unknown>;
  const config: RepoSpendConfig = {};
  if (Array.isArray(input.repos)) config.repos = input.repos as NonNullable<RepoSpendConfig["repos"]>;
  if (typeof input.pricingPath === "string") config.pricingPath = input.pricingPath;
  const experimentalSources = input.experimentalSources;
  if (experimentalSources && typeof experimentalSources === "object" && !Array.isArray(experimentalSources)) {
    config.experimentalSources = {
      cursor: (experimentalSources as Record<string, unknown>).cursor === true,
    };
  }
  return config;
}

function warmCacheFilters(): UsageFilters {
  const days = 30;
  const now = new Date();
  return {
    from: dateOnly(new Date(now.getTime() - days * 24 * 60 * 60 * 1000)),
    to: dateOnly(now),
  };
}

function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function finiteNumber(value: unknown): number | undefined {
  if (value === "" || value === null || value === undefined) return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}
