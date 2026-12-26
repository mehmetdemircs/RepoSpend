import { hasTokenSplit, isLocalZeroPricing, isOpenCodeFreeRequest, isUsableModelPricing, normalizePricingModelId, providerPricingKey, requestTokens, resolvePricingForModel, type ModelPricing, type NormalizedUsage, type PricingContextRule, type PricingCoverageStatus, type PricingResolution, type SourceClient } from "@repospend/types";

export type { ModelPricing } from "@repospend/types";

export type PricingTable = Record<string, ModelPricing>;

interface PricingPeriod {
  model: string;
  /** Inclusive UTC dates (YYYY-MM-DD). An open end means "earliest known" or "until further notice". */
  from?: string;
  to?: string;
  pricing: ModelPricing;
  /** Direct provider API only; GitHub Copilot did not publish this change. */
  apiOnly?: true;
}

const gpt56SolPromotion = (note: string): ModelPricing => ({ inputPerMillion: 4, cachedInputPerMillion: 0.4, cacheCreationInputPerMillion: 5, cacheCreationInput30mPerMillion: 5, cacheCreationInput12hPerMillion: 10, outputPerMillion: 20, reasoningOutputPerMillion: 20, note });
const gemini4PaidWrites = (input: number, cached: number, output: number): ModelPricing => ({ inputPerMillion: input, cachedInputPerMillion: cached, cacheCreationInput5mPerMillion: input * 1.25, cacheCreationInputPerMillion: input * 1.25, outputPerMillion: output, reasoningOutputPerMillion: output, note: "Direct Gemini API from January 12, 2027: paid cache writes at 1.25x input with a 5-minute default minimum lifetime; reads stay at 5% of input." });

/**
 * Bundled rates that differ from `defaultPricing` on other dates. Only published, dated changes belong here;
 * `docs/pricing-data.json` is the reviewed public copy and pricing.test.ts keeps the two in sync.
 */
const PRICING_HISTORY: PricingPeriod[] = [
  { model: "gpt-5.6", to: "2026-11-30", pricing: gpt56SolPromotion("GPT-5.6 Sol promotional Standard rates through November 30, 2026.") },
  { model: "gpt-5.6-sol", to: "2026-11-30", pricing: gpt56SolPromotion("GPT-5.6 Sol promotional Standard rates through November 30, 2026.") },
  { model: "gpt-5.6-sol-long-context", to: "2026-11-30", pricing: { inputPerMillion: 8, cachedInputPerMillion: 0.8, cacheCreationInputPerMillion: 10, cacheCreationInput30mPerMillion: 10, cacheCreationInput12hPerMillion: 20, outputPerMillion: 30, reasoningOutputPerMillion: 30, note: "GPT-5.6 Sol promotional long-context rates through November 30, 2026." } },
  { model: "gemini-4-argon", to: "2026-11-30", pricing: { inputPerMillion: 2, cachedInputPerMillion: 0.1, outputPerMillion: 10, reasoningOutputPerMillion: 10, note: "Gemini 4 Argon introductory rates through November 30, 2026." } },
  { model: "gemini-4-carbon", to: "2026-11-30", pricing: { inputPerMillion: 2, cachedInputPerMillion: 0.1, outputPerMillion: 10, reasoningOutputPerMillion: 10, note: "Gemini 4 Carbon introductory rates through November 30, 2026." } },
  { model: "gemini-4-argon", from: "2027-01-12", apiOnly: true, pricing: gemini4PaidWrites(4, 0.2, 20) },
  { model: "gemini-4-carbon", from: "2027-01-12", apiOnly: true, pricing: gemini4PaidWrites(4, 0.2, 20) },
  { model: "gemini-4-neon", from: "2027-01-12", apiOnly: true, pricing: gemini4PaidWrites(3, 0.15, 15) },
  { model: "gemini-4-hydrogen", from: "2027-01-12", apiOnly: true, pricing: gemini4PaidWrites(1.5, 0.075, 7.5) },
  { model: "mai-code-2", from: "2027-05-17", pricing: { inputPerMillion: 1, cachedInputPerMillion: 0.05, outputPerMillion: 5, reasoningOutputPerMillion: 5, note: "GitHub Copilot rate from May 17, 2027, double the introductory rate." } },
  { model: "mai-code-2-flash", from: "2027-05-17", pricing: { inputPerMillion: 0.1, cachedInputPerMillion: 0.01, outputPerMillion: 0.5, reasoningOutputPerMillion: 0.5, note: "GitHub Copilot rate from May 17, 2027, double the introductory rate." } },
];

const PRICING_REVIEWED_AT = "2026-12-22";

export const pricingInfo = {
  sourceName: "Bundled API-equivalent model pricing",
  sourceUrl: "https://developers.openai.com/api/docs/pricing",
  sourceUrls: [
    { label: "OpenAI pricing reference", url: "https://developers.openai.com/api/docs/pricing" },
    { label: "OpenAI GPT-6 model reference", url: "https://developers.openai.com/api/docs/models" },
    { label: "OpenAI GPT-6.3 Astra reference", url: "https://developers.openai.com/api/docs/models/gpt-6.3-astra" },
    { label: "OpenAI GPT-5.6 Sol reference", url: "https://developers.openai.com/api/docs/models/gpt-5.6-sol" },
    { label: "OpenAI GPT-6.1 Sol reference", url: "https://developers.openai.com/api/docs/models/gpt-6.1-sol" },
    { label: "OpenAI GPT-6.1 Terra reference", url: "https://developers.openai.com/api/docs/models/gpt-6.1-terra" },
    { label: "OpenAI prompt caching guide", url: "https://developers.openai.com/api/docs/guides/prompt-caching" },
    { label: "OpenAI GPT-5.6 preview pricing", url: "https://openai.com/index/previewing-gpt-5-6-sol/" },
    { label: "OpenAI GPT-5.6 price update", url: "https://openai.com/index/advancing-the-price-performance-frontier-with-gpt-5-6/" },
    { label: "Claude pricing reference", url: "https://platform.claude.com/docs/en/about-claude/pricing" },
    { label: "Claude Sonnet 4.5 and 4 requests above 200K (archived January 2026)", url: "https://web.archive.org/web/20260113151612/https://platform.claude.com/docs/en/about-claude/pricing" },
    { label: "Claude Haiku 5.5 and Sonnet cache update", url: "https://www.anthropic.com/claude-haiku-5-5" },
    { label: "Gemini API pricing", url: "https://aistudio.google.com/docs/pricing" },
    { label: "Gemini 4 caching pricing changes", url: "https://aistudio.google.com/docs/caching#gemini-4-caching-pricing-changes" },
    { label: "Gemini Helium model reference", url: "https://aistudio.google.com/docs/models/gemini-helium" },
    { label: "GitHub Copilot model pricing reference", url: "https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing" },
  ],
  unit: "USD per 1M tokens",
  updatedAt: PRICING_REVIEWED_AT,
  /** Same limit as docs/pricing-data.json; an older review shows an overdue notice. */
  maxAgeDays: 45,
  note: "RepoSpend estimates API-equivalent cost from local token counts and public Standard pricing reviewed on the date above. Current rates are the default, and published dated changes to bundled rates apply from their start date; historical pricing is an optional local recalculation using the rates in effect on each request's date. Requests over each model's long-context threshold reprice per request when request sizes are recorded; aggregate-only usage assumes short-context rates and is flagged. GitHub Copilot requests use Copilot's published cards where they differ. Claude transcript fast-mode speeds use explicit published cards; Opus 5.6 fast mode stays unpriced because its published price covers one Google Cloud platform that transcripts do not identify. Other processing modes, regional, and account-specific pricing can differ. This is not your actual bill.",
  /** Published promotions whose end or follow-up rates must be rechecked on or after `on`. */
  rechecks: [
    { id: "copilot-gemini-flash-promotion", on: "2027-01-01", note: "GitHub Copilot Gemini 3.6, 3.7 and 3.8 Flash promotional rates run through December 31, 2026. Follow-up rates were not published when reviewed." },
  ] as Array<{ id: string; on: string; note: string }>,
  /** Published changes after the review date. Current rates pick them up on their start date (UTC); historical pricing goes by request date. */
  scheduledChanges: PRICING_HISTORY
    .filter((period) => period.from && period.from > PRICING_REVIEWED_AT)
    .map((period) => ({ model: period.model, from: period.from!, apiOnly: period.apiOnly === true, note: period.pricing.note ?? "" })),
};

/** The latest model of each current family, most capable first per provider. Review this list whenever a model card is added. */
export const latestModels = [
  "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna",
  "claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5",
  "gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-helium",
  "grok-4.7", "mai-code-2", "mai-code-2-flash",
];

export const defaultPricing: PricingTable = {
  "gpt-6.3-astra": { inputPerMillion: 8, cachedInputPerMillion: 0.4, cacheCreationInputPerMillion: 10, cacheCreationInput30mPerMillion: 10, cacheCreationInput12hPerMillion: 20, outputPerMillion: 40, reasoningOutputPerMillion: 40, note: "Released December 11, 2026 at the same Standard rates as GPT-6.2 Astra. Limits: 922K input and 128K output tokens within a 1.05M window." },
  "gpt-6.3-astra-long-context": { inputPerMillion: 16, cachedInputPerMillion: 0.8, cacheCreationInputPerMillion: 20, cacheCreationInput30mPerMillion: 20, cacheCreationInput12hPerMillion: 40, outputPerMillion: 60, reasoningOutputPerMillion: 60, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-6.3 Astra request when a single API call exceeds 272K input tokens." },
  "gpt-6.2-astra": { inputPerMillion: 8, cachedInputPerMillion: 0.4, cacheCreationInputPerMillion: 10, cacheCreationInput30mPerMillion: 10, cacheCreationInput12hPerMillion: 20, outputPerMillion: 40, reasoningOutputPerMillion: 40 },
  "gpt-6.2-astra-long-context": { inputPerMillion: 16, cachedInputPerMillion: 0.8, cacheCreationInputPerMillion: 20, cacheCreationInput30mPerMillion: 20, cacheCreationInput12hPerMillion: 40, outputPerMillion: 60, reasoningOutputPerMillion: 60 },
  "gpt-6.2-sol": { inputPerMillion: 2, cachedInputPerMillion: 0.1, cacheCreationInputPerMillion: 2.5, cacheCreationInput30mPerMillion: 2.5, cacheCreationInput12hPerMillion: 5, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-6.2-sol-long-context": { inputPerMillion: 4, cachedInputPerMillion: 0.2, cacheCreationInputPerMillion: 5, cacheCreationInput30mPerMillion: 5, cacheCreationInput12hPerMillion: 10, outputPerMillion: 15, reasoningOutputPerMillion: 15 },
  "claude-fable-5-2": { inputPerMillion: 8, cachedInputPerMillion: 0.2, cacheCreationInput5mPerMillion: 10, cacheCreationInput1hPerMillion: 16, cacheCreationInputPerMillion: 16, outputPerMillion: 40 },
  "claude-mythos-5-2": { inputPerMillion: 8, cachedInputPerMillion: 0.2, cacheCreationInput5mPerMillion: 10, cacheCreationInput1hPerMillion: 16, cacheCreationInputPerMillion: 16, outputPerMillion: 40 },
  "claude-fable-5-2-fast-mode": { inputPerMillion: 16, cachedInputPerMillion: 0.4, cacheCreationInput5mPerMillion: 20, cacheCreationInput1hPerMillion: 32, cacheCreationInputPerMillion: 32, outputPerMillion: 80 },
  "claude-mythos-5-2-fast-mode": { inputPerMillion: 16, cachedInputPerMillion: 0.4, cacheCreationInput5mPerMillion: 20, cacheCreationInput1hPerMillion: 32, cacheCreationInputPerMillion: 32, outputPerMillion: 80 },
  "gemini-4-carbon": { inputPerMillion: 4, cachedInputPerMillion: 0.2, outputPerMillion: 20, reasoningOutputPerMillion: 20, note: "Standard rates from December 1, 2026 (introductory $2 / $0.10 / $10 through November 30). Direct Gemini API cache writes become paid at 1.25x input from January 12, 2027." },
  "gemini-4-neon": { inputPerMillion: 3, cachedInputPerMillion: 0.15, outputPerMillion: 15, reasoningOutputPerMillion: 15 },
  "gemini-4-hydrogen": { inputPerMillion: 1.5, cachedInputPerMillion: 0.075, outputPerMillion: 7.5, reasoningOutputPerMillion: 7.5 },
  // No cache-write rate or January 12, 2027 change: the caching guide lists no explicit caching for Helium and that change names Gemini 4 only.
  "gemini-helium": { inputPerMillion: 1.5, cachedInputPerMillion: 0.075, outputPerMillion: 7.5, reasoningOutputPerMillion: 7.5, note: "Gemini Helium Standard rates; output includes thinking. Implicit caching from 4,096 tokens; no explicit caching or paid cache writes are listed, so none are assumed. Antigravity records it as gemini-4-helium." },
  "mai-code-2": { inputPerMillion: 0.5, cachedInputPerMillion: 0.025, outputPerMillion: 2.5, reasoningOutputPerMillion: 2.5, note: "Introductory GitHub Copilot rate before May 17, 2027." },
  "mai-code-2-flash": { inputPerMillion: 0.05, cachedInputPerMillion: 0.005, outputPerMillion: 0.25, reasoningOutputPerMillion: 0.25, note: "Introductory GitHub Copilot rate before May 17, 2027." },
  "gpt-6-astra": { inputPerMillion: 10, cachedInputPerMillion: 1, cacheCreationInputPerMillion: 12.5, cacheCreationInput30mPerMillion: 12.5, cacheCreationInput12hPerMillion: 25, outputPerMillion: 50, reasoningOutputPerMillion: 50 },
  "gpt-6-astra-long-context": { inputPerMillion: 20, cachedInputPerMillion: 2, cacheCreationInputPerMillion: 25, cacheCreationInput30mPerMillion: 25, cacheCreationInput12hPerMillion: 50, outputPerMillion: 75, reasoningOutputPerMillion: 75, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-6-sol": { inputPerMillion: 2, cachedInputPerMillion: 0.2, cacheCreationInputPerMillion: 2.5, cacheCreationInput30mPerMillion: 2.5, cacheCreationInput12hPerMillion: 5, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-6-sol-long-context": { inputPerMillion: 4, cachedInputPerMillion: 0.4, cacheCreationInputPerMillion: 5, cacheCreationInput30mPerMillion: 5, cacheCreationInput12hPerMillion: 10, outputPerMillion: 15, reasoningOutputPerMillion: 15, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-6-luna": { inputPerMillion: 0.1, cachedInputPerMillion: 0.01, cacheCreationInputPerMillion: 0.125, cacheCreationInput30mPerMillion: 0.125, cacheCreationInput12hPerMillion: 0.25, outputPerMillion: 0.5, reasoningOutputPerMillion: 0.5 },
  "gpt-6-luna-long-context": { inputPerMillion: 0.2, cachedInputPerMillion: 0.02, cacheCreationInputPerMillion: 0.25, cacheCreationInput30mPerMillion: 0.25, cacheCreationInput12hPerMillion: 0.5, outputPerMillion: 0.75, reasoningOutputPerMillion: 0.75, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-6.1-sol": { inputPerMillion: 2, cachedInputPerMillion: 0.1, cacheCreationInputPerMillion: 2.5, cacheCreationInput30mPerMillion: 2.5, cacheCreationInput12hPerMillion: 5, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-6.1-sol-long-context": { inputPerMillion: 4, cachedInputPerMillion: 0.2, cacheCreationInputPerMillion: 5, cacheCreationInput30mPerMillion: 5, cacheCreationInput12hPerMillion: 10, outputPerMillion: 15, reasoningOutputPerMillion: 15, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-6.1-terra": { inputPerMillion: 1, cachedInputPerMillion: 0.05, cacheCreationInputPerMillion: 1.25, cacheCreationInput30mPerMillion: 1.25, cacheCreationInput12hPerMillion: 2.5, outputPerMillion: 5, reasoningOutputPerMillion: 5, note: "GPT-6.1 Terra Standard short-context rates, released October 26, 2026. Cache writes are 1.25x input for 30-minute TTL and 2.5x for 12-hour TTL." },
  "gpt-6.1-terra-long-context": { inputPerMillion: 2, cachedInputPerMillion: 0.1, cacheCreationInputPerMillion: 2.5, cacheCreationInput30mPerMillion: 2.5, cacheCreationInput12hPerMillion: 5, outputPerMillion: 7.5, reasoningOutputPerMillion: 7.5, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-5.6": { inputPerMillion: 5, cachedInputPerMillion: 0.5, cacheCreationInputPerMillion: 6.25, cacheCreationInput30mPerMillion: 6.25, cacheCreationInput12hPerMillion: 12.5, outputPerMillion: 30, reasoningOutputPerMillion: 30, note: "GPT-5.6 aliases Sol. Standard rates from December 1, 2026, after the promotion that ran through November 30. GitHub Copilot requests use the gpt-5.6-sol-copilot card." },
  "gpt-5.6-sol": { inputPerMillion: 5, cachedInputPerMillion: 0.5, cacheCreationInputPerMillion: 6.25, cacheCreationInput30mPerMillion: 6.25, cacheCreationInput12hPerMillion: 12.5, outputPerMillion: 30, reasoningOutputPerMillion: 30, note: "Standard rates from December 1, 2026, after the promotion that ran through November 30. GitHub Copilot requests use the gpt-5.6-sol-copilot card." },
  "gpt-5.6-sol-copilot": { inputPerMillion: 4, cachedInputPerMillion: 0.4, cacheCreationInputPerMillion: 5, outputPerMillion: 20, reasoningOutputPerMillion: 20, note: "GitHub Copilot GPT-5.6 Sol rates, applied only to Copilot requests. RepoSpend pricing card, not a provider model ID." },
  "gpt-5.6-sol-copilot-long-context": { inputPerMillion: 8, cachedInputPerMillion: 0.8, cacheCreationInputPerMillion: 10, outputPerMillion: 30, reasoningOutputPerMillion: 30, note: "GitHub Copilot GPT-5.6 Sol long-context rates for Copilot requests above 272K input tokens. RepoSpend pricing card, not a provider model ID." },
  "gpt-5.6-terra": { inputPerMillion: 2, cachedInputPerMillion: 0.2, cacheCreationInputPerMillion: 2.5, cacheCreationInput30mPerMillion: 2.5, cacheCreationInput12hPerMillion: 5, outputPerMillion: 12, reasoningOutputPerMillion: 12, note: "GPT-5.6 Terra reduced API pricing effective July 30, 2026. Cache reads are 90% below input and cache writes are 1.25x input." },
  "gpt-5.6-luna": { inputPerMillion: 0.2, cachedInputPerMillion: 0.02, cacheCreationInputPerMillion: 0.25, cacheCreationInput30mPerMillion: 0.25, cacheCreationInput12hPerMillion: 0.5, outputPerMillion: 1.2, reasoningOutputPerMillion: 1.2, note: "GPT-5.6 Luna reduced API pricing effective July 30, 2026. Cache reads are 90% below input and cache writes are 1.25x input." },
  "gpt-5.5": { inputPerMillion: 5, cachedInputPerMillion: 0.5, outputPerMillion: 30, reasoningOutputPerMillion: 30 },
  "gpt-5.5-pro": { inputPerMillion: 30, outputPerMillion: 180, reasoningOutputPerMillion: 180 },
  "gpt-5.4": { inputPerMillion: 2.5, cachedInputPerMillion: 0.25, outputPerMillion: 15, reasoningOutputPerMillion: 15 },
  "gpt-5.4-mini": { inputPerMillion: 0.75, cachedInputPerMillion: 0.075, outputPerMillion: 4.5, reasoningOutputPerMillion: 4.5 },
  "gpt-5.4-nano": { inputPerMillion: 0.2, cachedInputPerMillion: 0.02, outputPerMillion: 1.25, reasoningOutputPerMillion: 1.25 },
  "gpt-5.4-pro": { inputPerMillion: 30, outputPerMillion: 180, reasoningOutputPerMillion: 180 },
  "gpt-5.6-sol-long-context": { inputPerMillion: 10, cachedInputPerMillion: 1, cacheCreationInputPerMillion: 12.5, cacheCreationInput30mPerMillion: 12.5, cacheCreationInput12hPerMillion: 25, outputPerMillion: 45, reasoningOutputPerMillion: 45, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-5.6 request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-5.6-terra-long-context": { inputPerMillion: 4, cachedInputPerMillion: 0.4, cacheCreationInputPerMillion: 5, cacheCreationInput30mPerMillion: 5, cacheCreationInput12hPerMillion: 10, outputPerMillion: 18, reasoningOutputPerMillion: 18, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-5.6 Terra request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-5.6-luna-long-context": { inputPerMillion: 0.4, cachedInputPerMillion: 0.04, cacheCreationInputPerMillion: 0.5, cacheCreationInput30mPerMillion: 0.5, cacheCreationInput12hPerMillion: 1, outputPerMillion: 1.8, reasoningOutputPerMillion: 1.8, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-5.6 Luna request when a single API call exceeds 272K input tokens: input and cache rates 2x, output 1.5x." },
  "gpt-5.5-long-context": { inputPerMillion: 10, cachedInputPerMillion: 1, outputPerMillion: 45, reasoningOutputPerMillion: 45, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-5.5 request when a single API call exceeds 272K input tokens. No published cache-write rates." },
  "gpt-5.5-pro-long-context": { inputPerMillion: 60, outputPerMillion: 270, reasoningOutputPerMillion: 270, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-5.5 Pro request when a single API call exceeds 272K input tokens. No published cache rates." },
  "gpt-5.4-long-context": { inputPerMillion: 5, cachedInputPerMillion: 0.5, outputPerMillion: 22.5, reasoningOutputPerMillion: 22.5, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-5.4 request when a single API call exceeds 272K input tokens. No published cache-write rates." },
  "gpt-5.4-pro-long-context": { inputPerMillion: 60, outputPerMillion: 270, reasoningOutputPerMillion: 270, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole GPT-5.4 Pro request when a single API call exceeds 272K input tokens. No published cache rates." },
  "gpt-5.3-codex": { inputPerMillion: 1.75, cachedInputPerMillion: 0.175, outputPerMillion: 14, reasoningOutputPerMillion: 14 },
  "gpt-5.3-codex-spark": { inputPerMillion: 1.75, cachedInputPerMillion: 0.175, outputPerMillion: 14, reasoningOutputPerMillion: 14, note: "Research preview pricing is not final in the OpenAI Codex rate card; this API-equivalent rate matches the practical ccusage/LiteLLM-style estimate." },
  "gpt-5.2": { inputPerMillion: 1.75, cachedInputPerMillion: 0.175, outputPerMillion: 14, reasoningOutputPerMillion: 14 },
  "gpt-5.2-chat-latest": { inputPerMillion: 1.75, cachedInputPerMillion: 0.175, outputPerMillion: 14, reasoningOutputPerMillion: 14 },
  "gpt-5.2-codex": { inputPerMillion: 1.75, cachedInputPerMillion: 0.175, outputPerMillion: 14, reasoningOutputPerMillion: 14 },
  "gpt-5.2-pro": { inputPerMillion: 21, outputPerMillion: 168, reasoningOutputPerMillion: 168 },
  "gpt-5.1": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-5.1-chat-latest": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-5.1-codex": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-5.1-codex-max": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-5": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-5-chat-latest": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-5-codex": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, reasoningOutputPerMillion: 10 },
  "gpt-5-pro": { inputPerMillion: 15, outputPerMillion: 120, reasoningOutputPerMillion: 120 },
  "gpt-5-mini": { inputPerMillion: 0.25, cachedInputPerMillion: 0.025, outputPerMillion: 2, reasoningOutputPerMillion: 2 },
  "gpt-5-nano": { inputPerMillion: 0.05, cachedInputPerMillion: 0.005, outputPerMillion: 0.4, reasoningOutputPerMillion: 0.4 },
  "gpt-4.1": { inputPerMillion: 2, cachedInputPerMillion: 0.5, outputPerMillion: 8 },
  "gemini-2.5-pro": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, note: "GitHub Copilot supported Google-hosted model; API-equivalent estimate, not a Copilot bill." },
  "gemini-3-flash": { inputPerMillion: 0.5, cachedInputPerMillion: 0.05, outputPerMillion: 3, note: "GitHub Copilot supported Google-hosted model; API-equivalent estimate, not a Copilot bill." },
  "gemini-3.1-pro": { inputPerMillion: 2, cachedInputPerMillion: 0.2, outputPerMillion: 12, note: "GitHub Copilot supported Google-hosted model; API-equivalent estimate, not a Copilot bill." },
  "gemini-3.5-flash": { inputPerMillion: 1.5, cachedInputPerMillion: 0.15, outputPerMillion: 9, note: "GitHub Copilot supported Google-hosted model; API-equivalent estimate, not a Copilot bill." },
  "gemini-3.6-flash": { inputPerMillion: 0.75, cachedInputPerMillion: 0.075, outputPerMillion: 3.75, note: "GitHub Copilot promotional rates through December 31, 2026; API-equivalent estimate." },
  "gemini-3.7-flash": { inputPerMillion: 0.75, cachedInputPerMillion: 0.075, outputPerMillion: 3.75, note: "GitHub Copilot promotional rates through December 31, 2026; API-equivalent estimate." },
  "gemini-3.8-flash": { inputPerMillion: 0.75, cachedInputPerMillion: 0.075, outputPerMillion: 3.75, note: "GitHub Copilot promotional rates through December 31, 2026; API-equivalent estimate." },
  "gemini-4-argon": { inputPerMillion: 4, cachedInputPerMillion: 0.2, outputPerMillion: 20, reasoningOutputPerMillion: 20, note: "Standard rates from December 1, 2026 (introductory $2 / $0.10 / $10 through November 30); output includes thinking. Direct Gemini API cache writes become paid at 1.25x input from January 12, 2027." },
  "grok-4.5": { inputPerMillion: 2, cachedInputPerMillion: 0.5, outputPerMillion: 6, note: "GitHub Copilot Standard rates up to 200K input tokens; longer requests use different rates." },
  "grok-4.6": { inputPerMillion: 2, cachedInputPerMillion: 0.5, outputPerMillion: 6, note: "GitHub Copilot Standard rates up to 200K input tokens; longer requests use different rates." },
  "grok-4.7": { inputPerMillion: 2, cachedInputPerMillion: 0.5, outputPerMillion: 6, note: "GitHub Copilot Standard rates up to 200K input tokens; longer requests use different rates." },
  "grok-4.5-long-context": { inputPerMillion: 4, cachedInputPerMillion: 1, outputPerMillion: 12, note: "RepoSpend pricing card, not a provider model ID. GitHub Copilot rates for the whole request above 200K input tokens." },
  "grok-4.6-long-context": { inputPerMillion: 4, cachedInputPerMillion: 1, outputPerMillion: 12, note: "RepoSpend pricing card, not a provider model ID. GitHub Copilot rates for the whole request above 200K input tokens." },
  "grok-4.7-long-context": { inputPerMillion: 4, cachedInputPerMillion: 1, outputPerMillion: 12, note: "RepoSpend pricing card, not a provider model ID. GitHub Copilot rates for the whole request above 200K input tokens." },
  "mai-code-1.1-flash": { inputPerMillion: 0.2, cachedInputPerMillion: 0.02, outputPerMillion: 1.2, note: "GitHub Copilot Microsoft model; API-equivalent estimate." },
  "kimi-k3": { inputPerMillion: 3, cachedInputPerMillion: 0.3, outputPerMillion: 15, note: "GitHub Copilot Moonshot AI model; API-equivalent estimate." },
  "raptor-mini": { inputPerMillion: 0.25, cachedInputPerMillion: 0.025, outputPerMillion: 2, note: "GitHub Copilot fine-tuned model using GPT-5 mini pricing." },
  "oswe-vscode-prime": { inputPerMillion: 0.25, cachedInputPerMillion: 0.025, outputPerMillion: 2, note: "GitHub Copilot Raptor mini internal model id." },
  "lark": { inputPerMillion: 0.25, cachedInputPerMillion: 0.025, outputPerMillion: 2, note: "GitHub Copilot preview model; estimated with lightweight Copilot pricing." },
  "goldeneye": { inputPerMillion: 1.25, cachedInputPerMillion: 0.125, outputPerMillion: 10, note: "GitHub Copilot fine-tuned model using GPT-5.1-Codex pricing." },
  "mai-code-1-flash": { inputPerMillion: 0.75, cachedInputPerMillion: 0.075, outputPerMillion: 4.5, note: "GitHub Copilot supported Microsoft model; API-equivalent estimate, not a Copilot bill." },
  "kimi-k2.7-code": { inputPerMillion: 0.95, cachedInputPerMillion: 0.19, outputPerMillion: 4, note: "GitHub Copilot supported Moonshot AI model; API-equivalent estimate, not a Copilot bill." },
  "claude-fable-5": { inputPerMillion: 10, cacheCreationInput5mPerMillion: 12.5, cacheCreationInput1hPerMillion: 20, cacheCreationInputPerMillion: 20, cachedInputPerMillion: 1, outputPerMillion: 50 },
  "claude-fable-5-1": { inputPerMillion: 10, cacheCreationInput5mPerMillion: 12.5, cacheCreationInput1hPerMillion: 20, cacheCreationInputPerMillion: 20, cachedInputPerMillion: 0.25, outputPerMillion: 50 },
  "claude-mythos-5": { inputPerMillion: 10, cacheCreationInput5mPerMillion: 12.5, cacheCreationInput1hPerMillion: 20, cacheCreationInputPerMillion: 20, cachedInputPerMillion: 1, outputPerMillion: 50, note: "Limited availability Anthropic model; same public API-equivalent pricing as Claude Fable 5." },
  "claude-mythos-5-1": { inputPerMillion: 10, cacheCreationInput5mPerMillion: 12.5, cacheCreationInput1hPerMillion: 20, cacheCreationInputPerMillion: 20, cachedInputPerMillion: 0.25, outputPerMillion: 50, note: "Limited availability Anthropic model; same public API-equivalent pricing as Claude Fable 5.1." },
  // Fast mode for Opus 5.6 is published only for Claude Models on Google Cloud (Anthropic managed). Transcripts record the speed, not the
  // platform, so no `claude-opus-5-6-fast-mode` card exists and this one applies only when chosen or saved by the user.
  "claude-opus-5-6-fast-mode-google-cloud": { inputPerMillion: 8, cacheCreationInput5mPerMillion: 10, cacheCreationInput1hPerMillion: 16, cacheCreationInputPerMillion: 16, cachedInputPerMillion: 0.4, outputPerMillion: 40, note: "Fast mode on Claude Models on Google Cloud (Anthropic managed) only; cache multipliers apply. RepoSpend pricing card, not a provider model ID, and never applied automatically. If you use that platform, save these rates as claude-opus-5-6-fast-mode." },
  "claude-opus-5-6": { inputPerMillion: 4, cacheCreationInput5mPerMillion: 5, cacheCreationInput1hPerMillion: 8, cacheCreationInputPerMillion: 8, cachedInputPerMillion: 0.2, outputPerMillion: 20 },
  "claude-opus-5-5-fast-mode": { inputPerMillion: 8, cacheCreationInput5mPerMillion: 10.0, cacheCreationInput1hPerMillion: 16, cacheCreationInputPerMillion: 16, cachedInputPerMillion: 0.4, outputPerMillion: 40, note: "Anthropic first-party fast mode rates; cache multipliers apply." },
  "claude-opus-5-5": { inputPerMillion: 4, cacheCreationInput5mPerMillion: 5, cacheCreationInput1hPerMillion: 8, cacheCreationInputPerMillion: 8, cachedInputPerMillion: 0.2, outputPerMillion: 20 },
  "claude-opus-5-fast-mode": { inputPerMillion: 10, cacheCreationInput5mPerMillion: 12.5, cacheCreationInput1hPerMillion: 20, cacheCreationInputPerMillion: 20, cachedInputPerMillion: 1, outputPerMillion: 50, note: "Anthropic first-party fast mode rates; cache multipliers apply." },
  "claude-opus-5": { inputPerMillion: 5, cacheCreationInput5mPerMillion: 6.25, cacheCreationInput1hPerMillion: 10, cacheCreationInputPerMillion: 10, cachedInputPerMillion: 0.5, outputPerMillion: 25 },
  "claude-opus-4-8": { inputPerMillion: 5, cacheCreationInput5mPerMillion: 6.25, cacheCreationInput1hPerMillion: 10, cacheCreationInputPerMillion: 10, cachedInputPerMillion: 0.5, outputPerMillion: 25 },
  "claude-opus-4-8-fast-mode": { inputPerMillion: 10, cacheCreationInput5mPerMillion: 12.5, cacheCreationInput1hPerMillion: 20, cacheCreationInputPerMillion: 12.5, cachedInputPerMillion: 1, outputPerMillion: 50, note: "Claude Opus 4.8 fast mode research preview pricing. Prompt caching multipliers apply on top of fast mode pricing." },
  "claude-opus-4-7": { inputPerMillion: 5, cacheCreationInput5mPerMillion: 6.25, cacheCreationInput1hPerMillion: 10, cacheCreationInputPerMillion: 10, cachedInputPerMillion: 0.5, outputPerMillion: 25 },
  "claude-opus-4-6": { inputPerMillion: 5, cacheCreationInput5mPerMillion: 6.25, cacheCreationInput1hPerMillion: 10, cacheCreationInputPerMillion: 10, cachedInputPerMillion: 0.5, outputPerMillion: 25 },
  "claude-opus-4-6-fast-mode": { inputPerMillion: 0, cacheCreationInput5mPerMillion: 0, cacheCreationInput1hPerMillion: 0, cacheCreationInputPerMillion: 0, cachedInputPerMillion: 0, outputPerMillion: 0, note: "GitHub Copilot supported model, but public per-token pricing is not listed separately. RepoSpend leaves API-equivalent pricing unset." },
  "claude-opus-4-5": { inputPerMillion: 5, cacheCreationInput5mPerMillion: 6.25, cacheCreationInput1hPerMillion: 10, cacheCreationInputPerMillion: 10, cachedInputPerMillion: 0.5, outputPerMillion: 25 },
  "claude-opus-4-1": { inputPerMillion: 15, cacheCreationInput5mPerMillion: 18.75, cacheCreationInput1hPerMillion: 30, cacheCreationInputPerMillion: 30, cachedInputPerMillion: 1.5, outputPerMillion: 75 },
  "claude-opus-4": { inputPerMillion: 15, cacheCreationInput5mPerMillion: 18.75, cacheCreationInput1hPerMillion: 30, cacheCreationInputPerMillion: 30, cachedInputPerMillion: 1.5, outputPerMillion: 75 },
  "claude-sonnet-5-6": { inputPerMillion: 2, cacheCreationInput5mPerMillion: 2.5, cacheCreationInput1hPerMillion: 4, cacheCreationInputPerMillion: 4, cachedInputPerMillion: 0.1, outputPerMillion: 10 },
  "claude-sonnet-5-5": { inputPerMillion: 2, cacheCreationInput5mPerMillion: 2.5, cacheCreationInput1hPerMillion: 4, cacheCreationInputPerMillion: 4, cachedInputPerMillion: 0.1, outputPerMillion: 10 },
  "claude-sonnet-5": { inputPerMillion: 2, cacheCreationInput5mPerMillion: 2.5, cacheCreationInput1hPerMillion: 4, cacheCreationInputPerMillion: 4, cachedInputPerMillion: 0.2, outputPerMillion: 10, note: "Anthropic made the $2 input / $10 output introductory pricing permanent on August 10, 2026." },
  "claude-sonnet-4-6": { inputPerMillion: 3, cacheCreationInput5mPerMillion: 3.75, cacheCreationInput1hPerMillion: 6, cacheCreationInputPerMillion: 6, cachedInputPerMillion: 0.3, outputPerMillion: 15 },
  "claude-sonnet-4-5": { inputPerMillion: 3, cacheCreationInput5mPerMillion: 3.75, cacheCreationInput1hPerMillion: 6, cacheCreationInputPerMillion: 6, cachedInputPerMillion: 0.3, outputPerMillion: 15 },
  "claude-sonnet-4-5-long-context": { inputPerMillion: 6, cacheCreationInput5mPerMillion: 7.5, cacheCreationInput1hPerMillion: 12, cacheCreationInputPerMillion: 12, cachedInputPerMillion: 0.6, outputPerMillion: 22.5, note: "RepoSpend pricing card, not a provider model ID. Legacy global rates for the whole Sonnet 4.5 or Sonnet 4 request when total input, including cache reads and writes, is above 200,000 tokens. Not used for GitHub Copilot, which published no such tier." },
  "claude-sonnet-4": { inputPerMillion: 3, cacheCreationInput5mPerMillion: 3.75, cacheCreationInput1hPerMillion: 6, cacheCreationInputPerMillion: 6, cachedInputPerMillion: 0.3, outputPerMillion: 15 },
  "claude-haiku-4-5": { inputPerMillion: 1, cacheCreationInput5mPerMillion: 1.25, cacheCreationInput1hPerMillion: 2, cacheCreationInputPerMillion: 2, cachedInputPerMillion: 0.1, outputPerMillion: 5 },
  "claude-haiku-5-5": { inputPerMillion: 0.1, cacheCreationInput5mPerMillion: 0.125, cacheCreationInput1hPerMillion: 0.2, cacheCreationInputPerMillion: 0.2, cachedInputPerMillion: 0.01, outputPerMillion: 0.5, note: "Prompts up to 100,000 input tokens per request, including cache reads and writes. Larger prompts use the separately editable claude-haiku-5-5-long-context card. Aggregate-only usage stays unpriced when request lengths are unknown." },
  "claude-haiku-5-5-long-context": { inputPerMillion: 0.5, cacheCreationInput5mPerMillion: 0.625, cacheCreationInput1hPerMillion: 1, cacheCreationInputPerMillion: 1, cachedInputPerMillion: 0.05, outputPerMillion: 2.5, note: "RepoSpend pricing card, not a provider model ID. Applied to the whole Haiku 5.5 request when total prompt length exceeds 100,000 tokens." },
  "claude-3-5-haiku": { inputPerMillion: 0.8, cacheCreationInput5mPerMillion: 1, cacheCreationInput1hPerMillion: 1.6, cacheCreationInputPerMillion: 1.6, cachedInputPerMillion: 0.08, outputPerMillion: 4 },
};

/** Published rate changes that take effect after the reviewed snapshot. */
export const scheduledPricingChanges = pricingInfo.scheduledChanges;

export function isBundledRow(model: string, row: ModelPricing | undefined): boolean {
  return pricingEntriesEqual(row, defaultPricing[model]) || PRICING_HISTORY.some((period) => period.model === model && pricingEntriesEqual(row, period.pricing));
}

/**
 * Rates in effect on `isoDate` (UTC day of a YYYY-MM-DD or full ISO timestamp). Rows the user changed or added stay
 * as they are; only bundled rows switch. Models without dated history keep their current row, including models
 * released after that date. Copilot tables skip direct-API-only changes.
 */
export function pricingAtDate(pricing: PricingTable, isoDate: string, sourceClient?: SourceClient): PricingTable {
  const day = isoDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return pricing;
  const dated = { ...pricing };
  for (const period of PRICING_HISTORY) {
    if ((period.apiOnly && sourceClient === "copilot") || (period.from && day < period.from) || (period.to && day > period.to)) continue;
    if (Object.hasOwn(pricing, period.model) && isBundledRow(period.model, pricing[period.model])) dated[period.model] = period.pricing;
  }
  return dated;
}

/**
 * Rates in effect now: scheduled bundled changes switch on their own start date, so an installed version stays right without
 * an update. A clock before the review date reads the reviewed snapshot.
 */
export function currentPricing(pricing: PricingTable, now = new Date(), sourceClient?: SourceClient): PricingTable {
  const today = now.toISOString().slice(0, 10);
  return pricingAtDate(pricing, today > PRICING_REVIEWED_AT ? today : PRICING_REVIEWED_AT, sourceClient);
}

const legacyBundledPricing: PricingTable = {
  "claude-sonnet-5-5": { inputPerMillion: 2, cacheCreationInput5mPerMillion: 2.5, cacheCreationInput1hPerMillion: 4, cacheCreationInputPerMillion: 4, cachedInputPerMillion: 0.2, outputPerMillion: 10 },
  "gpt-5.6": { inputPerMillion: 5, cachedInputPerMillion: 0.5, cacheCreationInputPerMillion: 6.25, outputPerMillion: 30, reasoningOutputPerMillion: 30, note: "GPT-5.6 Sol flagship tier. OpenAI preview pricing lists Sol at $5 input / $30 output per 1M tokens, cache writes at 1.25x input, and cache reads at a 90% discount." },
  "gpt-5.6-sol": { inputPerMillion: 5, cachedInputPerMillion: 0.5, cacheCreationInputPerMillion: 6.25, outputPerMillion: 30, reasoningOutputPerMillion: 30 },
  "gpt-5.6-terra": { inputPerMillion: 2.5, cachedInputPerMillion: 0.25, cacheCreationInputPerMillion: 3.125, outputPerMillion: 15, reasoningOutputPerMillion: 15 },
  "gpt-5.6-luna": { inputPerMillion: 1, cachedInputPerMillion: 0.1, cacheCreationInputPerMillion: 1.25, outputPerMillion: 6, reasoningOutputPerMillion: 6 },
  "claude-sonnet-5": { inputPerMillion: 2, cacheCreationInput5mPerMillion: 2.5, cacheCreationInput1hPerMillion: 4, cacheCreationInputPerMillion: 4, cachedInputPerMillion: 0.2, outputPerMillion: 10, note: "Anthropic introductory pricing through August 31, 2026. Standard pricing from September 1, 2026 is $3 input / $15 output per 1M tokens." },
};

// Frozen model IDs from the 0.1.3 full-table settings file. Do not derive these from
// defaultPricing, since each new release can add rows that the saved file lacks.
const legacyFullTableModelIds = [
  "gpt-5.6", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5", "gpt-5.5-pro",
  "gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-5.4-pro", "gpt-5.3-codex", "gpt-5.3-codex-spark",
  "gpt-5.2", "gpt-5.2-chat-latest", "gpt-5.2-codex", "gpt-5.2-pro", "gpt-5.1", "gpt-5.1-chat-latest",
  "gpt-5.1-codex", "gpt-5.1-codex-max", "gpt-5", "gpt-5-chat-latest", "gpt-5-codex", "gpt-5-pro",
  "gpt-5-mini", "gpt-5-nano", "gpt-4.1", "gemini-2.5-pro", "gemini-3-flash", "gemini-3.1-pro",
  "gemini-3.5-flash", "raptor-mini", "oswe-vscode-prime", "lark", "goldeneye", "mai-code-1-flash",
  "kimi-k2.7-code", "claude-fable-5", "claude-mythos-5", "claude-opus-4-8", "claude-opus-4-8-fast-mode",
  "claude-opus-4-7", "claude-opus-4-6", "claude-opus-4-6-fast-mode", "claude-opus-4-5", "claude-opus-4-1",
  "claude-opus-4", "claude-sonnet-5", "claude-sonnet-4-6", "claude-sonnet-4-5", "claude-sonnet-4",
  "claude-haiku-4-5", "claude-3-5-haiku",
] as const;

export function pricingOverrides(pricing: PricingTable): PricingTable {
  return Object.fromEntries(
    // Dated bundled rows count as bundled: saving Settings after a scheduled change must not freeze it as a custom rate.
    Object.entries(pricing).filter(([model, modelPricing]) => !isBundledRow(model, modelPricing)),
  );
}

export function migrateLegacyBundledPricing(stored: PricingTable): PricingTable {
  const isLegacyFullTable = legacyFullTableModelIds.every((model) => Object.hasOwn(stored, model));
  if (!isLegacyFullTable) return stored;

  const migrated = { ...stored };
  for (const [model, legacyPricing] of Object.entries(legacyBundledPricing)) {
    if (pricingEntriesEqual(migrated[model], legacyPricing)) delete migrated[model];
  }
  return pricingOverrides(migrated);
}

function pricingEntriesEqual(left: ModelPricing | undefined, right: ModelPricing | undefined): boolean {
  if (!left || !right) return left === right;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => left[key as keyof ModelPricing] === right[key as keyof ModelPricing]);
}

type CostUsage = Pick<NormalizedUsage, "model" | "inputTokens" | "cachedInputTokens" | "cacheCreationInputTokens" | "cacheCreationInputTokens5m" | "cacheCreationInputTokens1h" | "cacheCreationInputTokens30m" | "cacheCreationInputTokens12h" | "outputTokens" | "reasoningTokens">;

export function calculateCostUsd(usage: CostUsage, pricing: PricingTable, requestInputTokens?: number): number | undefined {
  const cost = unroundedCostUsd(usage, pricing, requestInputTokens);
  return cost === undefined ? undefined : Number((cost + Number.EPSILON).toFixed(6));
}

type PricingRequestInput = CostUsage & { requestInputTokens?: number | undefined; timestamp?: string | undefined; sourceClient?: SourceClient | undefined; provider?: string | undefined; totalTokens?: number | undefined };

export interface RequestCostOptions {
  /** Reprice each request with the rates in effect on its own date. Requests without a timestamp use current rates. */
  historical?: boolean | undefined;
  /** The requests ran on another model: match cache lifetimes to the ones this rate card publishes and report each assumption. */
  replay?: boolean | undefined;
  /** Clock for current rates; defaults to the real one. */
  now?: Date | undefined;
}

export interface RequestCosts {
  /** Sum over priced requests; undefined when none could be priced. Incomplete whenever unpricedTokens is set. */
  costUsd: number | undefined;
  /** Tokens in requests left out of costUsd; undefined when every request with tokens is priced. */
  unpricedTokens: number | undefined;
  requestCosts: Array<number | undefined>;
  requestCoverage: PricingCoverageStatus[];
  warnings: string[];
  assumptions: string[];
}

export function calculateRequestCostsUsd(requests: PricingRequestInput[], pricing: PricingTable, options?: RequestCostOptions): number | undefined {
  return calculateRequestCosts(requests, pricing, options).costUsd;
}

// GitHub Copilot publishes its own card for these models; direct API rows stay untouched.
const COPILOT_CARDS: Record<string, string> = { "gpt-5.6": "gpt-5.6-sol-copilot", "gpt-5.6-sol": "gpt-5.6-sol-copilot" };

function resolveForSource(model: string, pricing: PricingTable, sourceClient: SourceClient | undefined): PricingResolution {
  const resolution = resolvePricingForModel(model, pricing);
  const card = sourceClient === "copilot" && resolution.sourceModel ? COPILOT_CARDS[resolution.sourceModel] : undefined;
  const copilotRow = card ? pricing[card] : undefined;
  return card && isUsableModelPricing(copilotRow) ? { pricing: copilotRow, sourceModel: card, inherited: resolution.inherited } : resolution;
}

function inheritedAcrossModels(model: string, resolution: PricingResolution): boolean {
  if (!resolution.inherited || !resolution.sourceModel) return false;
  const withoutSnapshot = normalizePricingModelId(model).replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");
  return withoutSnapshot !== normalizePricingModelId(resolution.sourceModel);
}

/** Model-level coverage for a pricing table, before any usage: exact, inherited, override or unknown (never partial). */
export function pricingCoverageForModel(model: string, pricing: PricingTable, sourceClient?: SourceClient): PricingCoverageStatus {
  const resolution = resolveForSource(model, pricing, sourceClient);
  if (!isUsableModelPricing(resolution.pricing) || !resolution.sourceModel) return "unknown";
  if (!isBundledRow(resolution.sourceModel, pricing[resolution.sourceModel])) return "override";
  return inheritedAcrossModels(model, resolution) ? "inherited" : "exact";
}

export function calculateRequestCosts(requests: PricingRequestInput[], pricing: PricingTable, options: RequestCostOptions = {}): RequestCosts {
  const tables = new Map<string, PricingTable>();
  const resolutions = new Map<string, PricingResolution>();
  const warnings = new Set<string>();
  const assumptions = new Set<string>();
  const requestCoverage: PricingCoverageStatus[] = [];
  let total = 0;
  const requestCosts = requests.map((request) => {
    // A total without a split has no billable buckets; $0 would be invented.
    if (!hasTokenSplit(request) && requestTokens(request) > 0) {
      warnings.add("partial_token_breakdown");
      requestCoverage.push("unknown");
      return undefined;
    }
    // Provider-listed free models cost $0, unless the user priced this exact ID. Cache writes have no listed rate.
    if (isOpenCodeFreeRequest(request) && !isUsableModelPricing(pricing[request.model!] ?? pricing[normalizePricingModelId(request.model!)])) {
      const writes = (request.cacheCreationInputTokens ?? 0) + (request.cacheCreationInputTokens5m ?? 0) + (request.cacheCreationInputTokens1h ?? 0) + (request.cacheCreationInputTokens30m ?? 0) + (request.cacheCreationInputTokens12h ?? 0);
      if (writes > 0) {
        warnings.add(`unknown_pricing_model:${normalizePricingModelId(request.model!)}`);
        requestCoverage.push("unknown");
        return undefined;
      }
      assumptions.add(`free_model:opencode:${request.model}`);
      requestCoverage.push("free");
      return 0;
    }
    // A row for this exact provider and model wins over the bare model. $0 needs the user's explicit choice.
    const providerKey = providerPricingKey(request.provider, request.model);
    if (providerKey && isLocalZeroPricing(providerKey, pricing[providerKey])) {
      assumptions.add(`local_zero:${providerKey}`);
      requestCoverage.push("free");
      return 0;
    }
    const providerRow = providerKey ? pricing[providerKey] : undefined;
    const copilot = request.sourceClient === "copilot";
    const day = options.historical ? request.timestamp?.slice(0, 10) : undefined;
    if (options.historical && !day) assumptions.add("historical_pricing_untimed");
    const tableKey = `${day ?? "current"}|${copilot}`;
    let table = tables.get(tableKey);
    if (!table) {
      table = day ? pricingAtDate(pricing, day, request.sourceClient) : currentPricing(pricing, options.now, request.sourceClient);
      tables.set(tableKey, table);
    }
    const ownRow = providerKey && isUsableModelPricing(providerRow) ? { pricing: providerRow, sourceModel: providerKey, inherited: false } : undefined;
    const resolutionKey = `${tableKey}|${ownRow ? providerKey : request.model}`;
    let resolution = request.model ? resolutions.get(resolutionKey) : undefined;
    if (request.model && !resolution) {
      resolution = ownRow ?? resolveForSource(request.model, table, request.sourceClient);
      resolutions.set(resolutionKey, resolution);
    }
    const inherited = request.model !== undefined && resolution !== undefined && inheritedAcrossModels(request.model, resolution);
    if (inherited && request.model && resolution?.sourceModel) assumptions.add(`inherited_pricing:${normalizePricingModelId(request.model)}:${normalizePricingModelId(resolution.sourceModel)}`);
    const context = requestContextPricing(request, table, resolution);
    if (context.assumption) assumptions.add(context.assumption);
    const cost = context.pricing === undefined ? undefined : costFromModelPricing(request, context.pricing, options.replay ? assumptions : undefined);
    if (cost !== undefined) total += cost;
    else if (request.model && resolution) {
      warnings.add(context.unknownContext ? "unknown_request_context" : `unknown_pricing_model:${normalizePricingModelId(request.model)}`);
    } else warnings.add("unknown_pricing");
    requestCoverage.push(cost === undefined ? "unknown" : context.assumption ? "partial" : context.card && !isBundledRow(context.card, table[context.card]) ? "override" : inherited ? "inherited" : "exact");
    return cost;
  });
  const unpricedTokens = requests.reduce((sum, request, index) => sum + (requestCosts[index] === undefined ? requestTokens(request) : 0), 0);
  return {
    costUsd: requestCosts.some((cost) => cost !== undefined) ? Number((total + Number.EPSILON).toFixed(6)) : undefined,
    unpricedTokens: unpricedTokens || undefined,
    requestCosts,
    requestCoverage,
    warnings: [...warnings],
    assumptions: [...assumptions],
  };
}

interface RequestContextRule {
  /** Resolved pricing card id the rule applies to (sourceModel). */
  baseModel: string;
  /** Request input above this size reprices the whole request at the long-context card. */
  thresholdInputTokens: number;
  longContextModel: string;
  /** unknown-size requests: "unpriced" flags unknown_request_context; "short-context" prices base rates with an assumption note. */
  unknownRequestSize: "unpriced" | "short-context";
  /** missing long-context card in a saved table: "unpriced" leaves the request unpriced; "base" prices base rates with an assumption note. */
  missingLongContextCard: "unpriced" | "base";
  /** Models matching this pattern that inherited an older card also follow the rule (e.g. haiku 5.5 snapshots on saved tables missing the 5.5 card). */
  inheritedModelPattern?: RegExp;
  /** When true, a canonical card the user intentionally re-priced stays flat above the threshold instead of silently swapping to the bundled long-context card. */
  canonicalFlatOverride?: boolean;
  /** Source-specific rule, checked before rules without a source. */
  sourceClient?: SourceClient;
  /** Source whose own published card has no such tier. */
  exceptSourceClient?: SourceClient;
  /** Normalized IDs the tier was published for. Another version that only borrows the base card stays flat. */
  modelPattern?: RegExp;
}

const REQUEST_CONTEXT_RULES: RequestContextRule[] = [
  // GitHub Copilot publishes a 200K threshold for GPT-5.6 Luna (direct API: 272K).
  { baseModel: "gpt-5.6-luna", sourceClient: "copilot", thresholdInputTokens: 200_000, longContextModel: "gpt-5.6-luna-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.6-sol-copilot", thresholdInputTokens: 272_000, longContextModel: "gpt-5.6-sol-copilot-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6.3-astra", thresholdInputTokens: 272_000, longContextModel: "gpt-6.3-astra-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6.2-astra", thresholdInputTokens: 272_000, longContextModel: "gpt-6.2-astra-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6.2-sol", thresholdInputTokens: 272_000, longContextModel: "gpt-6.2-sol-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "claude-haiku-5-5", thresholdInputTokens: 100_000, longContextModel: "claude-haiku-5-5-long-context", unknownRequestSize: "unpriced", missingLongContextCard: "unpriced", inheritedModelPattern: /^claude-haiku-5-5(?:$|[-.@[])/ },
  // Legacy tier of Sonnet 4.5 and Sonnet 4 only, at the same rates. Sonnet 4.6 and later cost the same at every size.
  { baseModel: "claude-sonnet-4", modelPattern: /^claude-sonnet-4(?!-[1-9]\d?(?!\d))/, exceptSourceClient: "copilot", thresholdInputTokens: 200_000, longContextModel: "claude-sonnet-4-5-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "claude-sonnet-4-5", modelPattern: /^claude-sonnet-4-5(?!\d)/, exceptSourceClient: "copilot", thresholdInputTokens: 200_000, longContextModel: "claude-sonnet-4-5-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6-astra", thresholdInputTokens: 272_000, longContextModel: "gpt-6-astra-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6-sol", thresholdInputTokens: 272_000, longContextModel: "gpt-6-sol-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6-luna", thresholdInputTokens: 272_000, longContextModel: "gpt-6-luna-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6.1-sol", thresholdInputTokens: 272_000, longContextModel: "gpt-6.1-sol-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-6.1-terra", thresholdInputTokens: 272_000, longContextModel: "gpt-6.1-terra-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  // GPT-5.x Standard cards carry the same >272K tiers; mini/nano have no published tier.
  { baseModel: "gpt-5.6", thresholdInputTokens: 272_000, longContextModel: "gpt-5.6-sol-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.6-sol", thresholdInputTokens: 272_000, longContextModel: "gpt-5.6-sol-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.6-terra", thresholdInputTokens: 272_000, longContextModel: "gpt-5.6-terra-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.6-luna", thresholdInputTokens: 272_000, longContextModel: "gpt-5.6-luna-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.5", thresholdInputTokens: 272_000, longContextModel: "gpt-5.5-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.5-pro", thresholdInputTokens: 272_000, longContextModel: "gpt-5.5-pro-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.4", thresholdInputTokens: 272_000, longContextModel: "gpt-5.4-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "gpt-5.4-pro", thresholdInputTokens: 272_000, longContextModel: "gpt-5.4-pro-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "grok-4.5", thresholdInputTokens: 200_000, longContextModel: "grok-4.5-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "grok-4.6", thresholdInputTokens: 200_000, longContextModel: "grok-4.6-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
  { baseModel: "grok-4.7", thresholdInputTokens: 200_000, longContextModel: "grok-4.7-long-context", unknownRequestSize: "short-context", missingLongContextCard: "base", canonicalFlatOverride: true },
];

/** Serialized copy of the request-context registry for API consumers (Settings labels). */
export function pricingContextRules(): PricingContextRule[] {
  // Source-scoped rules last, so consumers that take the first match per base model show the direct API threshold.
  return [...REQUEST_CONTEXT_RULES].sort((left, right) => Number(Boolean(left.sourceClient)) - Number(Boolean(right.sourceClient))).map(({ baseModel, longContextModel, thresholdInputTokens, sourceClient }) => (sourceClient ? { baseModel, longContextModel, thresholdInputTokens, sourceClient } : { baseModel, longContextModel, thresholdInputTokens }));
}

interface RequestContextOutcome {
  pricing: ModelPricing | undefined;
  /** True when a tiered model needed the request size and it was missing. */
  unknownContext: boolean;
  /** Informational assumption worth surfacing without blocking the price. */
  assumption?: string;
  /** Rate card id actually used (base or long-context). */
  card?: string | undefined;
}

function requestContextPricing(request: PricingRequestInput, pricing: PricingTable, resolution: PricingResolution | undefined): RequestContextOutcome {
  if (!request.model || !resolution) return { pricing: undefined, unknownContext: false };
  const normalizedModel = normalizePricingModelId(request.model);
  const rule = REQUEST_CONTEXT_RULES.find((candidate) => (!candidate.sourceClient || candidate.sourceClient === request.sourceClient)
    && (!candidate.exceptSourceClient || candidate.exceptSourceClient !== request.sourceClient)
    && (!candidate.modelPattern || candidate.modelPattern.test(normalizedModel))
    && (candidate.baseModel === resolution.sourceModel || (resolution.inherited && candidate.inheritedModelPattern?.test(normalizedModel))));
  if (!rule) return { pricing: resolution.pricing, unknownContext: false, card: resolution.sourceModel };
  // When the rule matched through the inherited-model pattern the model resolved to an
  // older-generation card; use the rule's own base row (no inheritance) so an invalid
  // or absent base card stays unpriced rather than silently billing a different generation.
  const baseRow = pricing[rule.baseModel];
  const basePricing = resolution.sourceModel === rule.baseModel
    ? resolution.pricing
    : isUsableModelPricing(baseRow) ? baseRow : undefined;
  const requestInputTokens = request.requestInputTokens;
  if (requestInputTokens === undefined || !Number.isFinite(requestInputTokens) || requestInputTokens < 0) {
    return rule.unknownRequestSize === "unpriced"
      ? { pricing: undefined, unknownContext: true }
      : { pricing: basePricing, unknownContext: false, assumption: `assumed_short_context_rates:${rule.baseModel}`, card: rule.baseModel };
  }
  if (requestInputTokens <= rule.thresholdInputTokens) return { pricing: basePricing, unknownContext: false, card: rule.baseModel };
  // A canonical card the user intentionally re-priced is a flat override: keep it at
  // long-context sizes instead of silently swapping in the bundled tier card. This is a
  // policy of the rules that ask for it. Haiku's base/long cards stay separately editable at every size.
  // Alias forms (dated snapshots, compact dates, provider prefixes) resolve to the same
  // canonical row, so the policy follows resolution.sourceModel rather than the literal
  // request id. A custom `-long-context` row of their own still opts back into tiered pricing.
  // Dated bundled rows (pricingAtDate) are not user overrides.
  if (
    rule.canonicalFlatOverride &&
    resolution.sourceModel === rule.baseModel &&
    defaultPricing[rule.baseModel] &&
    basePricing &&
    !isBundledRow(rule.baseModel, basePricing) &&
    isBundledRow(rule.longContextModel, pricing[rule.longContextModel])
  ) {
    return { pricing: basePricing, unknownContext: false, card: rule.baseModel };
  }
  const longContext = resolvePricingForModel(rule.longContextModel, pricing);
  if (isUsableModelPricing(longContext.pricing)) return { pricing: longContext.pricing, unknownContext: false, card: rule.longContextModel };
  return rule.missingLongContextCard === "unpriced"
    ? { pricing: undefined, unknownContext: false }
    : { pricing: basePricing, unknownContext: false, assumption: `missing_long_context_pricing:${rule.baseModel}`, card: rule.baseModel };
}

function unroundedCostUsd(usage: CostUsage, pricing: PricingTable, requestInputTokens?: number): number | undefined {
  if (!usage.model) {
    return undefined;
  }
  const resolution = resolvePricingForModel(usage.model, pricing);
  const modelPricing = requestContextPricing({ ...usage, requestInputTokens }, pricing, resolution).pricing;
  return costFromModelPricing(usage, modelPricing);
}

const CACHE_LIFETIMES = [
  { ttl: "5m", rate: "cacheCreationInput5mPerMillion" },
  { ttl: "30m", rate: "cacheCreationInput30mPerMillion" },
  { ttl: "1h", rate: "cacheCreationInput1hPerMillion" },
  { ttl: "12h", rate: "cacheCreationInput12hPerMillion" },
] as const;

/**
 * Write rate for a request replayed on another provider's card: the same lifetime, else the shortest published one that lasts at
 * least as long, else the longest there is. Cards without a write rate bill writes as plain input. Every substitution is recorded.
 */
function replayWriteRate(ttl: (typeof CACHE_LIFETIMES)[number]["ttl"], pricing: ModelPricing, assumptions: Set<string>): number {
  const published = CACHE_LIFETIMES.filter(({ rate }) => (pricing[rate] ?? 0) > 0);
  const recorded = CACHE_LIFETIMES.findIndex((lifetime) => lifetime.ttl === ttl);
  const match = published.find((lifetime) => CACHE_LIFETIMES.indexOf(lifetime) >= recorded) ?? published.at(-1);
  if (match) {
    if (match.ttl !== ttl) assumptions.add(`cache_ttl:${ttl}:${match.ttl}`);
    return pricing[match.rate]!;
  }
  const generic = firstPositiveRate(pricing.cacheCreationInputPerMillion);
  assumptions.add(generic ? `cache_ttl:${ttl}:unspecified` : "cache_writes_at_input_rate");
  return generic || pricing.inputPerMillion;
}

/** `replay` collects cache assumptions when the usage was recorded on another model. */
function costFromModelPricing(usage: CostUsage, modelPricing: ModelPricing | undefined, replay?: Set<string>): number | undefined {
  if (!usage.model || !isUsableModelPricing(modelPricing)) {
    return undefined;
  }
  const cacheCreationInput5m = usage.cacheCreationInputTokens5m ?? 0;
  const cacheCreationInput1h = usage.cacheCreationInputTokens1h ?? 0;
  const cacheCreationInput30m = usage.cacheCreationInputTokens30m ?? 0;
  const cacheCreationInput12h = usage.cacheCreationInputTokens12h ?? 0;
  const splitCacheCreationInput = cacheCreationInput5m + cacheCreationInput1h + cacheCreationInput30m + cacheCreationInput12h;
  const cacheCreationInput = usage.cacheCreationInputTokens ?? splitCacheCreationInput;
  const unclassifiedCacheCreationInput = Math.max(cacheCreationInput - splitCacheCreationInput, 0);
  // Normalized inputTokens are total input tokens; cache reads/writes are split out so each can use its own rate.
  const billableInput = Math.max(usage.inputTokens - usage.cachedInputTokens - cacheCreationInput, 0);
  const cachedRate = modelPricing.cachedInputPerMillion ?? modelPricing.inputPerMillion;
  // Writes without a TTL split use the provider's default lifetime (Claude/Gemini 5m, OpenAI 30m), not the longer TTL.
  const cacheCreationRate = firstPositiveRate(modelPricing.cacheCreationInput5mPerMillion, modelPricing.cacheCreationInput30mPerMillion, modelPricing.cacheCreationInputPerMillion, modelPricing.cacheCreationInput1hPerMillion, modelPricing.inputPerMillion);
  const cacheCreation5mRate = firstPositiveRate(modelPricing.cacheCreationInput5mPerMillion, modelPricing.cacheCreationInputPerMillion, modelPricing.inputPerMillion);
  const cacheCreation1hRate = firstPositiveRate(modelPricing.cacheCreationInput1hPerMillion, modelPricing.cacheCreationInputPerMillion, modelPricing.inputPerMillion);
  const cacheCreation30mRate = firstPositiveRate(modelPricing.cacheCreationInput30mPerMillion, modelPricing.cacheCreationInputPerMillion, modelPricing.inputPerMillion);
  const cacheCreation12hRate = firstPositiveRate(modelPricing.cacheCreationInput12hPerMillion, modelPricing.cacheCreationInputPerMillion, modelPricing.inputPerMillion);
  const reasoningRate = modelPricing.reasoningOutputPerMillion ?? modelPricing.outputPerMillion;
  if (replay) {
    if (usage.cachedInputTokens > 0 && modelPricing.cachedInputPerMillion === undefined) replay.add("cache_reads_at_input_rate");
    if (unclassifiedCacheCreationInput > 0) replay.add(CACHE_LIFETIMES.some(({ rate }) => modelPricing[rate]) || modelPricing.cacheCreationInputPerMillion ? "cache_ttl:unrecorded:default" : "cache_writes_at_input_rate");
  }
  const writeRate = (tokens: number, ttl: (typeof CACHE_LIFETIMES)[number]["ttl"], rate: number) => (replay && tokens > 0 ? replayWriteRate(ttl, modelPricing, replay) : rate);
  const cost =
    (billableInput / 1_000_000) * modelPricing.inputPerMillion +
    (usage.cachedInputTokens / 1_000_000) * cachedRate +
    (cacheCreationInput5m / 1_000_000) * writeRate(cacheCreationInput5m, "5m", cacheCreation5mRate) +
    (cacheCreationInput1h / 1_000_000) * writeRate(cacheCreationInput1h, "1h", cacheCreation1hRate) +
    (cacheCreationInput30m / 1_000_000) * writeRate(cacheCreationInput30m, "30m", cacheCreation30mRate) +
    (cacheCreationInput12h / 1_000_000) * writeRate(cacheCreationInput12h, "12h", cacheCreation12hRate) +
    (unclassifiedCacheCreationInput / 1_000_000) * cacheCreationRate +
    (usage.outputTokens / 1_000_000) * modelPricing.outputPerMillion +
    (usage.reasoningTokens / 1_000_000) * reasoningRate;
  return cost;
}

function firstPositiveRate(...rates: Array<number | undefined>): number {
  return rates.find((rate) => typeof rate === "number" && Number.isFinite(rate) && rate > 0) ?? 0;
}
