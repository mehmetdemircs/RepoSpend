// Entry point only for the static build. Never fall through to the machine running a visitor's browser.
import { defaultPricing as demoPricing, pricingContextRules, pricingInfo } from "@repospend/core";
import { dashboardFilterOptions, parseAnalysisOptions, parseDashboardOptions, parseFilters, responseRepos } from "../dashboard-query.js";
import { demoCapacity, demoNow } from "./capacity.js";
import { readDemoCostAnalysis, readDemoDashboardData, readDemoEfficiency, readDemoReductions, readDemoRtkGain } from "./index.js";

export { demoNow };
export { demoInputs } from "./fixtures.js";
export { validDemoFilters } from "./index.js";
export const publicDemo = true;
export const preferenceKey = (key: string) => "demo." + key;

export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  init?.signal?.throwIfAborted();
  const { pathname, searchParams } = new URL(url, "https://demo.repospend.com");
  const params = Object.create(null) as Record<string, string | string[]>;
  for (const key of new Set(searchParams.keys())) {
    const values = searchParams.getAll(key);
    params[key] = values.length === 1 ? values[0]! : values;
  }
  const filters = parseFilters(params);
  const options = parseDashboardOptions(params);
  const method = init?.method ?? "GET";
  if (method === "POST" && pathname === "/api/cache/refresh") return Response.json({ refreshed: true });
  if (method !== "GET") return new Response(null, { status: 403 });
  switch (pathname) {
    case "/api/dashboard": {
      const data = readDemoDashboardData(filters, options);
      const summary = { ...data.summary, skippedZeroTokenSessions: data.skippedZeroTokenSessions };
      if (params.summaryOnly === "1") return Response.json(summary);
      if (params.optionsOnly === "1") return Response.json(dashboardFilterOptions(data));
      return Response.json({
        ...data, repos: responseRepos(data.repos), summary, appVersion: __DEMO_VERSION__, config: {}, configPath: "Demo · read-only",
        pricing: { path: "Demo · bundled rates", info: pricingInfo, models: demoPricing, defaults: demoPricing, contextRules: pricingContextRules() },
        rtkGain: readDemoRtkGain(),
      });
    }
    case "/api/capacity": return Response.json(demoCapacity());
    case "/api/efficiency": return Response.json(readDemoEfficiency(filters, options));
    case "/api/rtk": return Response.json(readDemoReductions(filters));
    case "/api/rtk/global": return Response.json(readDemoRtkGain());
    case "/api/analysis": return Response.json(await readDemoCostAnalysis(filters, parseAnalysisOptions(params)));
    default: return new Response(null, { status: 404 });
  }
}

declare const __DEMO_VERSION__: string;
