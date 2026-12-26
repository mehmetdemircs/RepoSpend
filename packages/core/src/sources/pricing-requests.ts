import { requestTokens, separateProvider, type PricingRequest, type SessionModelUsage } from "@repospend/types";
import { calculateRequestCosts, type PricingTable } from "../pricing.js";

export interface PricedRequests {
  /** Known subtotal; unpricedTokens says what it leaves out. */
  costUsd: number | undefined;
  unpricedTokens: number | undefined;
  warnings: string[];
  assumptions: string[];
  /** Per-model slices; undefined when there are no requests. */
  modelUsage: SessionModelUsage[] | undefined;
}

/** Prices normalized requests individually and rolls them up into per-model slices. */
export function priceRequests(requests: PricingRequest[], pricing: PricingTable): PricedRequests {
  const result = calculateRequestCosts(requests, pricing);
  return { costUsd: result.costUsd, unpricedTokens: result.unpricedTokens, warnings: result.warnings, assumptions: result.assumptions, modelUsage: buildSessionModelUsage(requests, result.requestCosts) };
}

/** Session warnings for request pricing: every gap, also when a subtotal is known, then the assumptions. */
export function pricingNotes(priced: PricedRequests): string[] {
  const incomplete = priced.costUsd === undefined || priced.unpricedTokens !== undefined;
  const fastMode = priced.warnings.some((warning) => warning.startsWith("unknown_pricing_model:") && warning.includes("fast-mode"));
  return [...(incomplete ? ["unknown_pricing", ...priced.warnings, ...(fastMode ? ["unknown_fast_mode_pricing"] : [])] : []), ...priced.assumptions];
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
      estimatedCostUsd: undefined as number | undefined,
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
    const tokens = requestTokens(request);
    entry.totalTokens += tokens;
    const requestCost = requestCosts[index];
    if (requestCost !== undefined) entry.estimatedCostUsd = Number(((entry.estimatedCostUsd ?? 0) + requestCost).toFixed(6));
    else if (tokens > 0) entry.unpricedTokens = (entry.unpricedTokens ?? 0) + tokens;
    const provider = separateProvider(request.provider);
    if (provider && requestCost === undefined && tokens > 0) entry.unpricedProviders = [...new Set([...(entry.unpricedProviders ?? []), provider])];
    if (provider && requestCost) entry.pricedProviders = [...new Set([...(entry.pricedProviders ?? []), provider])];
    if (entry.requestCount === 1) entry.provider = provider;
    else if (entry.provider !== provider) entry.provider = undefined;
    groups.set(request.model, entry);
  });
  return [...groups.values()];
}
