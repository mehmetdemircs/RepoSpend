import type { PricingRequest, SessionModelUsage } from "@repospend/types";
import { calculateRequestCosts, type PricingTable } from "../pricing.js";

export interface PricedRequests {
  costUsd: number | undefined;
  warnings: string[];
  assumptions: string[];
  /** Per-model slices; undefined when there are no requests. */
  modelUsage: SessionModelUsage[] | undefined;
}

/** Prices normalized requests individually and rolls them up into per-model slices. */
export function priceRequests(requests: PricingRequest[], pricing: PricingTable): PricedRequests {
  const result = calculateRequestCosts(requests, pricing);
  return { costUsd: result.costUsd, warnings: result.warnings, assumptions: result.assumptions, modelUsage: buildSessionModelUsage(requests, result.requestCosts) };
}

export function buildSessionModelUsage(requests: PricingRequest[], requestCosts: Array<number | undefined>): SessionModelUsage[] | undefined {
  if (!requests.length) return undefined;
  const groups = new Map<string | undefined, SessionModelUsage>();
  requests.forEach((request, index) => {
    const entry = groups.get(request.model) ?? {
      model: request.model,
      requestCount: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0 as number | undefined,
    };
    entry.requestCount += 1;
    entry.inputTokens += request.inputTokens;
    entry.cachedInputTokens += request.cachedInputTokens;
    entry.cacheCreationInputTokens += request.cacheCreationInputTokens ?? 0;
    for (const key of ["cacheCreationInputTokens5m", "cacheCreationInputTokens1h", "cacheCreationInputTokens30m", "cacheCreationInputTokens12h"] as const) {
      const value = request[key];
      if (value !== undefined) entry[key] = (entry[key] ?? 0) + value;
    }
    entry.outputTokens += request.outputTokens;
    entry.reasoningTokens += request.reasoningTokens;
    entry.totalTokens += request.inputTokens + request.outputTokens + request.reasoningTokens;
    const requestCost = requestCosts[index];
    entry.estimatedCostUsd = requestCost === undefined || entry.estimatedCostUsd === undefined ? undefined : Number((entry.estimatedCostUsd + requestCost).toFixed(6));
    groups.set(request.model, entry);
  });
  return [...groups.values()];
}
