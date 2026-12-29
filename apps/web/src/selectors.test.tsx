import { describe, expect, it } from "vitest";
import type { Session } from "./app-types";
import { savedSessionColumns, sessionFullTitle, sessionModelSummary, sessionShortId, sessionTitleSource, sortSessionRows } from "./selectors";
import { costLabel, currencyCompact } from "./format";
import { agentRows } from "./agents";
import { agentFrictionRepos, repoReviewCost, sessionBadges, sessionConcernSignals, sessionCostOutlierThreshold, sessionCostTotal } from "./selectors";
import { sessionSearchItem } from "./view-tools";
import { longContextCardLabel, isLocalProvider, pricingRowUsage, localZeroKeysFromWarnings, zeroRateProviders, changedPricingModels, fillDayGaps, nextPricingDraft, freeModelsFromWarnings, pricingFree, pricingMissing } from "./selectors";
import { compactModelLabel, modelProviderLabel, modelUsageRows, objectsToCsv, pricingEditModel, pricingGapReason, pricingRows, pricingRowNote, readableWarning, repoDailyBreakdown, repoModelBreakdown, sessionDisplayTitle, sessionMatchesSearch, unpricedModelsFromWarnings, usedPricingModels } from "./selectors";

describe("web selectors", () => {
  it("plots repo days from the server's request-time split, not the session start", () => {
    const session = usage({ startedAt: "2026-12-08T10:00:00.000Z", totalTokens: 311_000, estimatedCostUsd: 2.88 });
    const day = (id: string, totalTokens: number, estimatedCostUsd: number) => ({ id, label: id, totalTokens, estimatedCostUsd, knownCostSessions: 1, unknownCostSessions: 0, inputTokens: totalTokens, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, sessionCount: 1, messageCount: 0, warnings: [] });
    // Days without activity are filled as true zeros so the chart spaces dates honestly.
    expect(repoDailyBreakdown([session], [day("2026-12-11", 211_000, 2.08), day("2026-12-08", 100_000, 0.8)]).map((row) => [row.id, row.estimatedCostUsd])).toEqual([["2026-12-08", 0.8], ["2026-12-09", 0], ["2026-12-10", 0], ["2026-12-11", 2.08]]);
    expect(repoDailyBreakdown([session]).map((row) => row.id)).toEqual(["2026-12-08"]);
  });

  it("keeps unpriced days unknown and marks partially priced days", () => {
    const base = { label: "", inputTokens: 1, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 1, messageCount: 0, warnings: [] };
    const rows = repoDailyBreakdown([], [
      { ...base, id: "2026-12-01", estimatedCostUsd: undefined, knownCostSessions: 0, unknownCostSessions: 2, sessionCount: 2 },
      { ...base, id: "2026-12-02", estimatedCostUsd: 1.5, knownCostSessions: 1, unknownCostSessions: 1, sessionCount: 2 },
      { ...base, id: "2026-12-04", estimatedCostUsd: 0, knownCostSessions: 1, unknownCostSessions: 0, sessionCount: 1 },
    ]);
    expect(rows.map((row) => [row.id, row.estimatedCostUsd, row.unknownCostSessions])).toEqual([
      ["2026-12-01", null, 2], ["2026-12-02", 1.5, 1], ["2026-12-03", 0, 0], ["2026-12-04", 0, 0],
    ]);
    // Session fallback: a day whose only session is unpriced stays null, never $0.
    const fallback = repoDailyBreakdown([
      usage({ startedAt: "2026-12-05T10:00:00.000Z", estimatedCostUsd: undefined }),
      usage({ startedAt: "2026-12-06T10:00:00.000Z", estimatedCostUsd: 0.4 }),
      usage({ startedAt: "2026-12-06T12:00:00.000Z", estimatedCostUsd: undefined }),
    ]);
    expect(fallback.map((row) => [row.id, row.estimatedCostUsd, row.unknownCostSessions])).toEqual([["2026-12-05", null, 1], ["2026-12-06", 0.4, 1]]);
    expect(fillDayGaps([{ id: "2026-02-27" }, { id: "2026-03-02" }, { id: "Unknown" }], (id) => ({ id })).map((row) => row.id)).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02", "Unknown"]);
    // Over 800 days the whole axis keeps active-day spacing, never a half-filled hybrid.
    const long = [{ id: "2024-01-01" }, { id: "2026-10-01" }, { id: "2026-12-18" }];
    expect(fillDayGaps(long, (id) => ({ id }))).toEqual(long);
  });

  it("keeps the known subtotal beside the missing tokens in drilldowns", () => {
    const slice = (model: string, totalTokens: number, estimatedCostUsd: number | undefined) => ({ model, requestCount: 1, inputTokens: totalTokens, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens, estimatedCostUsd });
    const partial = usage({ id: "partial", totalTokens: 100, estimatedCostUsd: 2, unpricedTokens: 40, importantCommandFailures: 1, modelUsage: [slice("gpt-5", 60, 2), slice("mystery", 40, undefined)] });
    const full = usage({ id: "full", totalTokens: 10, estimatedCostUsd: 6 });
    const unknown = usage({ id: "unknown", totalTokens: 5, estimatedCostUsd: undefined });

    expect([partial, full, unknown].map(costLabel)).toEqual(["Known $2.00 USD", "$6.00 USD", "Not priced"]);
    expect(sessionCostTotal([partial, full, unknown])).toEqual({ estimatedCostUsd: 8, knownCostSessions: 2, unknownCostSessions: 1, partialCostSessions: 1, unpricedTokens: 45 });
    expect(sessionBadges(partial)).toContain("Partial pricing");
    expect(sessionConcernSignals(partial).join(" ")).toContain("known subtotal: 40 tokens");
    expect(sessionMatchesSearch(partial, "cannot be priced")).toBe(true);
    expect(agentFrictionRepos([partial])[0]).toMatchObject({ estimatedCostUsd: 2, unpricedTokens: 40 });
    const repo = { id: "/tmp/repo", estimatedCostUsd: 2 } as Parameters<typeof repoModelBreakdown>[1];
    expect(repoModelBreakdown([partial], repo).map((row) => [row.id, costLabel(row)])).toEqual([["gpt-5", "$2.00 USD"], ["mystery", "Not priced"]]);
    expect(repoDailyBreakdown([partial])[0]).toMatchObject({ estimatedCostUsd: 2, unpricedTokens: 40 });
    // The subtotal counts toward the agent's cost but not toward its median.
    expect(agentRows([partial, full])[0]).toMatchObject({ cost: 8, gap: true, priced: 1, median: 6 });
  });

  it("prices a review recommendation from the named repo only", () => {
    const review = (repoRoot: string, estimatedCostUsd: number, importantCommandFailures = 1) =>
      ({ repoRoot, repoName: repoRoot, importantCommandFailures, harmlessNonZeroEvents: 1, totalTokens: 10, estimatedCostUsd }) as unknown as Session;
    const sessions = [review("a", 1), review("a", 2), review("a", 50, 0), review("b", 10), review("c", 100)];
    expect(repoReviewCost(sessions, "a").estimatedCostUsd).toBe(3);
    expect(agentFrictionRepos(sessions)[0]).toMatchObject({ repoRoot: "a", sessionsNeedingReview: 2 });
  });

  it("sets the cost outlier threshold from fully priced sessions only", () => {
    const full = [4, 5, 6].map((estimatedCostUsd) => usage({ estimatedCostUsd }));
    const partial = [0.01, 0.01, 0.01, 0.01].map((estimatedCostUsd) => usage({ estimatedCostUsd, unpricedTokens: 40 }));
    expect(sessionCostOutlierThreshold([...full, ...partial])).toBe(10);
    expect(sessionCostOutlierThreshold([...full.slice(1), ...partial])).toBeUndefined();
  });

  it("lists only models whose draft rates differ from the saved table", () => {
    const saved = { a: { inputPerMillion: 1, outputPerMillion: 2 }, b: { inputPerMillion: 3, outputPerMillion: 4 } };
    expect(changedPricingModels(saved, saved)).toEqual([]);
    expect(changedPricingModels({ ...saved, a: { outputPerMillion: 2, inputPerMillion: 1, cachedInputPerMillion: undefined } as typeof saved.a }, saved)).toEqual([]);
    expect(changedPricingModels({ a: { inputPerMillion: 5, outputPerMillion: 2 }, c: { inputPerMillion: 0, outputPerMillion: 0 } }, saved)).toEqual(["a", "b", "c"]);
  });

  it("drops a pricing draft reverted to the saved table unless a save is in flight", () => {
    const saved = { a: { inputPerMillion: 1, outputPerMillion: 2 } };
    const edited = { a: { inputPerMillion: 9, outputPerMillion: 2 } };
    expect(nextPricingDraft({ ...saved }, saved, false)).toBeNull();
    expect(nextPricingDraft({ ...saved }, saved, true)).toEqual(saved);
    expect(nextPricingDraft(edited, saved, false)).toBe(edited);
  });

  it("formats small money axis ticks without merging neighbours", () => {
    expect([0, 0.15, 0.3, 0.45, 0.6].map(currencyCompact)).toEqual(["$0", "$0.15", "$0.3", "$0.45", "$0.6"]);
    expect([2.5, 12.5, 1500].map(currencyCompact)).toEqual(["$2.5", "$12.5", "$1.5K"]);
  });

  it("edits inherited Haiku snapshots through their base card and keeps explicit overrides", () => {
    const snapshot = "claude-haiku-5-5-20261007";
    const base = { inputPerMillion: 0.1, outputPerMillion: 0.5 };
    const draft = { "claude-haiku-5-5": base, "claude-haiku-5-5-long-context": { inputPerMillion: 0.5, outputPerMillion: 2.5 } };
    expect(pricingEditModel(snapshot, draft)).toBe("claude-haiku-5-5");
    expect(pricingEditModel(snapshot, { ...draft, [snapshot]: base })).toBe(snapshot);
    const custom = { ...draft, [snapshot]: base };
    expect(pricingRowNote(pricingRows(custom, []).find((row) => row.model === snapshot)!, custom)).toBe("Explicit custom card · flat rates");
    const alias = { "gpt-5-mini": { inputPerMillion: 1, outputPerMillion: 2 } };
    expect(pricingRowNote(pricingRows(alias, [], ["copilot/gpt-5-mini"])[0]!, alias)).toBe("Edits shared gpt-5-mini card");
    expect(pricingEditModel(snapshot, { ...draft, [snapshot]: { inputPerMillion: 0, outputPerMillion: 0 } })).toBe(snapshot);
    expect(usedPricingModels(draft, [snapshot]).has("claude-haiku-5-5-long-context")).toBe(true);
  });

  it("keeps Haiku edit identity and draft fields while a number is cleared or starts at zero", () => {
    const base = "claude-haiku-5-5";
    const high = `${base}-long-context`;
    const snapshot = `${base}-20261007`;
    for (const value of [undefined, 0, 0.12]) {
      const draft = {
        [base]: { inputPerMillion: value, outputPerMillion: 0.5, cachedInputPerMillion: 0.01 },
        [high]: { inputPerMillion: value, outputPerMillion: 2.5, cachedInputPerMillion: 0.05 },
        "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 },
      } as Parameters<typeof pricingRows>[0];
      expect(pricingEditModel(snapshot, draft)).toBe(base);
      expect(usedPricingModels(draft, [snapshot]).has(high)).toBe(true);
      for (const model of [snapshot, base, high]) {
        const row = pricingRows(draft, [], [snapshot]).find((item) => item.model === model)!;
        expect(row.pricing.inputPerMillion).toBe(value);
        expect(row.pricing.outputPerMillion).toBe(model === high ? 2.5 : 0.5);
        expect(row.pricing.cachedInputPerMillion).toBe(model === high ? 0.05 : 0.01);
        expect(row.sourceModel).toBe(model === high ? high : base);
      }
    }
    expect(pricingEditModel(`${snapshot}-fast-mode`, {})).toBe(`${snapshot}-fast-mode`);
  });

  it("keeps newer inherited Haiku versions tiered through incomplete edits", () => {
    const base = "claude-haiku-5-5";
    const draft = { [base]: { inputPerMillion: 0, outputPerMillion: 0.5 } };
    for (const model of ["claude-haiku-5-6", "claude-haiku-6", "copilot/claude-haiku-5.6"]) {
      expect(pricingEditModel(model, draft)).toBe(base);
      expect(pricingRowNote(pricingRows(draft, [], [model]).find((row) => row.model === model)!, draft)).toContain("Tiered by request length");
      expect(usedPricingModels(draft, [model]).has(`${base}-long-context`)).toBe(true);
      expect(pricingEditModel(model, { ...draft, [model]: { inputPerMillion: 0, outputPerMillion: 0 } })).toBe(model);
    }
  });

  it("makes request-context gaps and unpriced per-event models actionable", () => {
    const draft = { "claude-haiku-5-5": { inputPerMillion: 0.1, outputPerMillion: 0.5 } };
    expect(pricingGapReason(usage({ model: "claude-haiku-5-5", inputTokens: 300000, warnings: ["unknown_request_context"] }), draft)).toBe("missingTokenDetail");
    const warnings = ["unknown_pricing_model:aux-model"];
    expect(pricingGapReason(usage({ model: "claude-haiku-5-5", warnings }), draft)).toBe("missingPrice");
    expect(unpricedModelsFromWarnings(warnings)).toEqual(["aux-model"]);
    expect(readableWarning("unknown_request_context")).toContain("request");
    expect(readableWarning(warnings[0]!)).toContain("aux-model");
    expect(usedPricingModels(draft, ["claude-haiku-5-5"], ["aux-model"]).has("aux-model")).toBe(true);
  });

  it("escapes downloaded CSV cells", () => {
    expect(objectsToCsv([{ repo: "Repo, Spend", warning: "quote \"here\"", tokens: 42 }])).toBe([
      "repo,warning,tokens",
      "\"Repo, Spend\",\"quote \"\"here\"\"\",42",
    ].join("\n"));
  });

  it("searches sessions by repo, model, app, title, and readable warnings", () => {
    const session = usage({
      title: "Fix local dashboard export filters",
      repoName: "RepoSpend",
      sourceApp: "VS Code",
      model: "gpt-5-codex",
      warnings: ["unknown_pricing"],
    });

    expect(sessionMatchesSearch(session, "dashboard export")).toBe(true);
    expect(sessionMatchesSearch(session, "RepoSpend")).toBe(true);
    expect(sessionMatchesSearch(session, "gpt-5-codex")).toBe(true);
    expect(sessionMatchesSearch(session, "cannot be priced")).toBe(true);
    expect(sessionMatchesSearch(session, "definitely absent")).toBe(false);
  });

  it("finds unpriced sessions even when the source warning is a missing token split", () => {
    const session = usage({
      estimatedCostUsd: undefined,
      warnings: ["missing_token_breakdown"],
    });

    expect(sessionMatchesSearch(session, "cannot be priced")).toBe(true);
  });

  it("finds the sessions behind Data quality parse and unverified-repo actions", () => {
    expect(sessionMatchesSearch(usage({ parseStatus: "failed" }), "parsed partially")).toBe(true);
    expect(sessionMatchesSearch(usage({ warnings: ["repo_unverified_no_git_root"] }), "repo unverified")).toBe(true);
    expect(sessionMatchesSearch(usage({}), "parsed partially")).toBe(false);
    expect(sessionMatchesSearch(usage({}), "repo unverified")).toBe(false);
  });

  it("keeps chart model labels canonical", () => {
    expect(compactModelLabel("claude-opus-4-7")).toBe("claude-opus-4-7");
    expect(compactModelLabel("very-long-custom-model-name-that-needs-truncation")).toBe("very-long-custom-model-na...");
  });

  it("strips markdown link scaffolding from session titles", () => {
    const session = usage({
      promptTimeline: [
        {
          role: "user",
          text: "Use [$ui-ux-pro-max](/Users/mmd/.codex/skills/ui-ux-pro-max/SKILL.md) on this screen",
        },
      ],
    });

    expect(sessionDisplayTitle(session)).toBe("Use $ui-ux-pro-max on this screen");
  });

  it("keeps extreme real-world titles to a clean preview and the original on detail", () => {
    const essay = "<environment_context>\n  <cwd>/Users/me/app</cwd>\n</environment_context>\n# Fix the **checkout** flow\n\n- check `cart.ts`\n" + "lorem ipsum ".repeat(420) + "unbroken_" + "x".repeat(400);
    const session = usage({ title: essay });
    expect(essay.length).toBeGreaterThan(5000);
    expect(sessionDisplayTitle(session).length).toBeLessThanOrEqual(160);
    expect(sessionDisplayTitle(session).startsWith("Fix the checkout flow check cart.ts lorem")).toBe(true);
    expect(sessionFullTitle(session)).not.toMatch(/environment_context|\*\*|`/);
    expect(sessionTitleSource(session)).toBe(essay.trim());
    expect(sessionDisplayTitle(usage({ title: "Fix Array<T> typing" }))).toBe("Fix Array<T> typing");
  });

  it("gives untitled sessions distinct labels instead of a shared source prefix", () => {
    const ids = ["gemini-cli:e2e-gemini-json", "gemini-cli:e2e-gemini-historical", "copilot:3f1c2b7a-0000-4000-8000-1234567890ab", "copilot:3f1c2b7a-0000-4000-8000-ba0987654321"];
    const titles = ids.map((id) => sessionDisplayTitle(usage({ id, title: undefined, promptTimeline: [] })));
    expect(new Set(titles).size).toBe(ids.length);
    expect(titles[0]).toBe("Untitled session · e2e-gemini-json");
    expect(titles[1]).toBe("Untitled session · e2e-gemini-historical");
    expect(sessionShortId("codex:019b2c3d-aaaa-7bbb-8ccc-0123456789ef")).toBe("456789ef");
  });

  it("keeps split Claude rows apart by day and model instead of a cut-off model tail", () => {
    const base = "claude:6f1d2c3b-4a5e-4f60-9a1b-2c3d4e5f6a7b";
    const day1 = sessionShortId(`${base}#2026-12-14#claude-sonnet-5-5`);
    const day2 = sessionShortId(`${base}#2026-12-15#claude-sonnet-5-5`);
    expect(day1).toBe("4e5f6a7b · Dec 14 · claude-sonnet-5-5");
    expect(day2).toBe("4e5f6a7b · Dec 15 · claude-sonnet-5-5");
    expect(sessionShortId("claude:e2e-claude-long-title#2026-12-15")).toBe("e2e-claude-long-title · Dec 15");
  });

  it("keeps code in titles and still finds sessions by their raw text", () => {
    for (const title of ["Fix Promise<void> return type", "Use Vec<u8> for the buffer", "wrap the <button> in a form"]) {
      expect(sessionFullTitle(usage({ title }))).toBe(title);
    }
    expect(sessionFullTitle(usage({ title: "<command-name>/review</command-name> the **auth** flow" }))).toBe("/review the auth flow");
    expect(sessionFullTitle(usage({ title: 'Open <a href="https://x.invalid">docs</a> page' }))).toBe("Open docs page");
    const markdown = usage({ title: "Make the **bold** header sticky" });
    expect(sessionMatchesSearch(markdown, "**bold**")).toBe(true);
    expect(sessionMatchesSearch(usage({ title: "Fix Promise<void> return type" }), "promise<void>")).toBe(true);
  });

  it("finds mixed-model sessions by the main model the row shows", () => {
    const part = (model: string, totalTokens: number) => ({ model, totalTokens, requestCount: 1, inputTokens: 0, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 0, reasoningTokens: 0 });
    const mixed = usage({ model: "gpt-6.2-sol", modelUsage: [part("gpt-6.2-sol", 100), part("gpt-6.3-astra", 200)] } as Partial<Session>);
    expect(sessionModelSummary(mixed).model).toBe("gpt-6.3-astra");
    expect(sessionMatchesSearch(mixed, "gpt-6.3-astra")).toBe(true);
    expect(sessionMatchesSearch(mixed, "gpt-6.2-sol")).toBe(true);
    expect(sessionMatchesSearch(usage({ model: "gpt-6.2-sol" }), "gpt-6.3-astra")).toBe(false);
  });

  it("sorts sessions by the model and title each row shows", () => {
    const part = (model: string, totalTokens: number) => ({ model, totalTokens, requestCount: 1, inputTokens: 0, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 0, reasoningTokens: 0 });
    const mixed = usage({ id: "mixed", model: "gpt-6.2-sol", modelUsage: [part("gpt-6.2-sol", 100), part("gpt-6.3-astra", 200)] } as Partial<Session>);
    const plain = usage({ id: "plain", model: "gpt-6.3-alpha" });
    expect(sortSessionRows([mixed, plain], { key: "model", direction: "asc" }).map((s) => s.id)).toEqual(["plain", "mixed"]);
    const cleaned = usage({ id: "cleaned", title: "**Zeta** task" });
    const other = usage({ id: "other", title: "Alpha task" });
    expect(sortSessionRows([cleaned, other], { key: "session", direction: "desc" }).map((s) => s.id)).toEqual(["cleaned", "other"]);
  });

  it("carries customised session columns over from the old storage key", () => {
    const oldDefault = JSON.stringify(["input", "cached", "output", "reasoning", "messages", "prompts", "commands", "commandIssues", "edits"]);
    expect(savedSessionColumns(null, oldDefault)).toEqual([]);
    expect(savedSessionColumns(null, JSON.stringify(["edits", "input", "not-a-column"]))).toEqual(["input", "edits"]);
    expect(savedSessionColumns(JSON.stringify(["duration"]), JSON.stringify(["edits"]))).toEqual(["duration"]);
    expect(savedSessionColumns(JSON.stringify([]), JSON.stringify(["edits"]))).toEqual([]);
    expect(savedSessionColumns("{broken", null)).toEqual([]);
  });

  it("leads mixed-model sessions with the model that used the most tokens", () => {
    const part = (model: string, totalTokens: number) => ({ model, totalTokens, requestCount: 1, inputTokens: 0, cachedInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 0, reasoningTokens: 0 });
    const session = usage({ model: "gpt-6.2-sol", modelUsage: [part("gpt-6.2-sol", 100), part("gpt-6.3-astra", 200)] } as Partial<Session>);
    const summary = sessionModelSummary(session);
    expect(summary.model).toBe("gpt-6.3-astra");
    expect(summary.others).toBe(1);
    expect(summary.mixed).toContain("gpt-6.3-astra 66.7%");
    expect(sessionModelSummary(usage({ model: "gpt-6.2-sol" })).others).toBe(0);
  });

  it("labels a custom GPT base as a flat card only while its long-context card is untouched", () => {
    const defaults = {
      "gpt-6.1-terra": { inputPerMillion: 1, outputPerMillion: 5 },
      "gpt-6.1-terra-long-context": { inputPerMillion: 2, outputPerMillion: 7.5 },
      "claude-haiku-5-5": { inputPerMillion: 0.1, outputPerMillion: 0.5 },
      "claude-haiku-5-5-long-context": { inputPerMillion: 0.5, outputPerMillion: 2.5 },
    };
    const row = (model: string, pricing: { inputPerMillion: number; outputPerMillion: number }) => ({ model, pricing, sourceModel: model, inherited: false });

    // Unedited draft: base still tiers through the bundled long-context card.
    expect(pricingRowNote(row("gpt-6.1-terra", defaults["gpt-6.1-terra"]), { ...defaults }, defaults)).toBe("Tiered by request length · edits shared base card");

    // Custom base + untouched bundled long card: the engine prices flat — the note must say so.
    const flatDraft = { ...defaults, "gpt-6.1-terra": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(pricingRowNote(row("gpt-6.1-terra", flatDraft["gpt-6.1-terra"]), flatDraft, defaults)).toBe("Custom flat card · long-context card not applied");
    expect(pricingRowNote(row("gpt-6.1-terra-long-context", defaults["gpt-6.1-terra-long-context"]), flatDraft, defaults)).toBe("Not applied while the base card is a custom flat card");

    // A user-saved long-context card re-enables tiering, so the note stays tiered.
    const tieredDraft = { ...flatDraft, "gpt-6.1-terra-long-context": { inputPerMillion: 4, outputPerMillion: 16 } };
    expect(pricingRowNote(row("gpt-6.1-terra", flatDraft["gpt-6.1-terra"]), tieredDraft, defaults)).toBe("Tiered by request length · edits shared base card");
    expect(pricingRowNote(row("gpt-6.1-terra-long-context", tieredDraft["gpt-6.1-terra-long-context"]), tieredDraft, defaults)).toBeUndefined();

    // Haiku keeps its separately editable tier contract — a custom base still reprices long requests.
    const haikuDraft = { ...defaults, "claude-haiku-5-5": { inputPerMillion: 0.2, outputPerMillion: 0.5 } };
    expect(pricingRowNote(row("claude-haiku-5-5", haikuDraft["claude-haiku-5-5"]), haikuDraft, defaults)).toBe("Tiered by request length · edits shared base card");
    expect(pricingRowNote(row("claude-haiku-5-5-long-context", defaults["claude-haiku-5-5-long-context"]), haikuDraft, defaults)).toBeUndefined();

    // Without bundled defaults supplied the note falls back to the prior label.
    expect(pricingRowNote(row("gpt-6.1-terra", flatDraft["gpt-6.1-terra"]), flatDraft)).toBe("Tiered by request length · edits shared base card");
  });

  it("maps alias bases to their engine long-context card across all mapped bases", () => {
    const defaults = {
      "gpt-5.6": { inputPerMillion: 4, outputPerMillion: 20 },
      "gpt-5.6-sol": { inputPerMillion: 4, outputPerMillion: 20 },
      "gpt-5.6-sol-long-context": { inputPerMillion: 8, outputPerMillion: 30 },
      "claude-haiku-5-5": { inputPerMillion: 0.1, outputPerMillion: 0.5 },
      "claude-haiku-5-5-long-context": { inputPerMillion: 0.5, outputPerMillion: 2.5 },
    };
    const rules = [
      { baseModel: "claude-haiku-5-5", longContextModel: "claude-haiku-5-5-long-context", thresholdInputTokens: 100_000 },
      { baseModel: "gpt-5.6", longContextModel: "gpt-5.6-sol-long-context", thresholdInputTokens: 272_000 },
      { baseModel: "gpt-5.6-sol", longContextModel: "gpt-5.6-sol-long-context", thresholdInputTokens: 272_000 },
    ];
    const row = (model: string, pricing = defaults[model as keyof typeof defaults]) => ({ model, pricing, sourceModel: model, inherited: false });
    const draft = { ...defaults };

    // Raw gpt-5.6 alias row: engine prices it through the Sol long-context card.
    expect(pricingRowNote(row("gpt-5.6"), draft, defaults, rules)).toBe("Tiered by request length · edits shared base card");
    // Used raw alias and dated snapshots surface the actual card under Used models.
    expect(usedPricingModels(draft, ["gpt-5.6"], [], rules).has("gpt-5.6-sol-long-context")).toBe(true);
    expect(usedPricingModels(draft, ["gpt-5.6-sol-2026-10-26"], [], rules).has("gpt-5.6-sol-long-context")).toBe(true);

    // A customized alias base is a flat card for its own requests.
    const aliasFlat = { ...draft, "gpt-5.6": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(pricingRowNote(row("gpt-5.6", aliasFlat["gpt-5.6"]), aliasFlat, defaults, rules)).toBe("Custom flat card · long-context card not applied");

    // One mapped base flat does NOT make the shared card inactive: gpt-5.6-sol still tiers through it.
    const solFlat = { ...draft, "gpt-5.6-sol": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(pricingRowNote(row("gpt-5.6-sol-long-context"), solFlat, defaults, rules)).toBeUndefined();

    // Only when every mapped base is a custom flat card is the shared card not applied.
    const allFlat = { ...solFlat, "gpt-5.6": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(pricingRowNote(row("gpt-5.6-sol-long-context"), allFlat, defaults, rules)).toBe("Not applied while the base card is a custom flat card");

    // A custom long-context card re-enables tiering even while both bases are flat.
    const tiered = { ...allFlat, "gpt-5.6-sol-long-context": { inputPerMillion: 4, outputPerMillion: 16 } };
    expect(pricingRowNote(row("gpt-5.6-sol-long-context", tiered["gpt-5.6-sol-long-context"]), tiered, defaults, rules)).toBeUndefined();
    expect(pricingRowNote(row("gpt-5.6-sol", allFlat["gpt-5.6-sol"]), tiered, defaults, rules)).toBe("Tiered by request length · edits shared base card");

    // Haiku keeps its own tier contract through the same mapping.
    const haikuDraft = { ...draft, "claude-haiku-5-5": { inputPerMillion: 0.2, outputPerMillion: 0.5 } };
    expect(pricingRowNote(row("claude-haiku-5-5", haikuDraft["claude-haiku-5-5"]), haikuDraft, defaults, rules)).toBe("Tiered by request length · edits shared base card");
    expect(pricingRowNote(row("claude-haiku-5-5-long-context"), haikuDraft, defaults, rules)).toBeUndefined();
  });

  it("labels inherited GPT snapshot rows truthfully about exact-ID editing", () => {
    const defaults = {
      "gpt-5.6-sol": { inputPerMillion: 4, outputPerMillion: 20 },
      "gpt-5.6-sol-long-context": { inputPerMillion: 8, outputPerMillion: 30 },
      "gpt-5.6": { inputPerMillion: 4, outputPerMillion: 20 },
    };
    const rules = [
      { baseModel: "gpt-5.6", longContextModel: "gpt-5.6-sol-long-context", thresholdInputTokens: 272_000 },
      { baseModel: "gpt-5.6-sol", longContextModel: "gpt-5.6-sol-long-context", thresholdInputTokens: 272_000 },
    ];
    const draft = { ...defaults };
    const dated = "gpt-5.6-sol-2026-07-30";
    const row = (model: string, sourceModel = model, inherited = false, pricing = draft[model as keyof typeof draft]) => ({ model, pricing, sourceModel, inherited });

    // Editing a dated row writes an exact-ID card (pricingEditModel keeps the raw id),
    // so the note must not claim a shared tiered edit.
    expect(pricingEditModel(dated, draft)).toBe(dated);
    const datedDefault = pricingRows(draft, [{ id: dated } as never], []);
    expect(pricingRowNote(datedDefault.find((item) => item.model === dated)!, draft, defaults, rules))
      .toBe("Uses gpt-5.6-sol pricing · tiered · editing creates a flat exact-ID card");

    // A custom flat canonical base makes inherited dated rows flat too.
    const flatBase = { ...draft, "gpt-5.6-sol": { inputPerMillion: 0.5, outputPerMillion: 2 } };
    expect(pricingRowNote(pricingRows(flatBase, [{ id: dated } as never], []).find((item) => item.model === dated)!, flatBase, defaults, rules))
      .toBe("Uses gpt-5.6-sol pricing · custom flat · editing creates a flat exact-ID card");

    // Editing the long-context card re-enables tiering for inherited rows.
    const customLc = { ...flatBase, "gpt-5.6-sol-long-context": { inputPerMillion: 4, outputPerMillion: 16 } };
    expect(pricingRowNote(pricingRows(customLc, [{ id: dated } as never], []).find((item) => item.model === dated)!, customLc, defaults, rules))
      .toBe("Uses gpt-5.6-sol pricing · tiered · editing creates a flat exact-ID card");

    // Provider-prefixed used IDs resolve to the shared base and truly edit it.
    expect(pricingEditModel("copilot/gpt-5.6-sol", draft)).toBe("gpt-5.6-sol");
    const copilotRow = pricingRows(draft, [{ id: "copilot/gpt-5.6-sol" } as never], []).find((item) => item.model === "copilot/gpt-5.6-sol")!;
    expect(pricingRowNote(copilotRow, draft, defaults, rules)).toBe("Tiered by request length · edits shared base card");

    // Once edited, the exact card is clearly flat — no shared-tier claim.
    const exactDraft = { ...draft, [dated]: { inputPerMillion: 1, outputPerMillion: 3 } };
    expect(pricingEditModel(dated, exactDraft)).toBe(dated);
    expect(pricingRowNote(row(dated), exactDraft, defaults, rules)).toBe("Explicit custom card · flat rates");
  });

  it("breaks a mixed-model repo session into its model slices", () => {
    const slice = (model: string, inputTokens: number, outputTokens: number, estimatedCostUsd: number | undefined) => ({
      model,
      requestCount: 1,
      inputTokens,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens,
      reasoningTokens: 0,
      totalTokens: inputTokens + outputTokens,
      estimatedCostUsd,
    });
    const mixed = usage({
      id: "mixed",
      model: "gpt-6-astra",
      inputTokens: 200_000,
      outputTokens: 20_000,
      totalTokens: 220_000,
      estimatedCostUsd: 1.8,
      modelUsage: [slice("gpt-6-astra", 100_000, 10_000, 1.5), slice("gpt-6-sol", 100_000, 10_000, 0.3)],
    });
    const unpriced = usage({
      id: "unpriced",
      model: "custom-model",
      totalTokens: 50,
      estimatedCostUsd: undefined,
      modelUsage: [slice("custom-model", 40, 10, undefined)],
    });
    const legacy = usage({ id: "legacy", model: "gpt-5", totalTokens: 30, estimatedCostUsd: 0.01 });
    const repo = { id: "/tmp/repo", label: "repo", estimatedCostUsd: 2.1 } as Parameters<typeof repoModelBreakdown>[1];

    const rows = repoModelBreakdown([mixed, unpriced, legacy], repo);
    const astra = rows.find((entry) => entry.id === "gpt-6-astra");
    const sol = rows.find((entry) => entry.id === "gpt-6-sol");
    const custom = rows.find((entry) => entry.id === "custom-model");
    const gpt5 = rows.find((entry) => entry.id === "gpt-5");
    expect(astra?.estimatedCostUsd).toBe(1.5);
    expect(astra?.totalTokens).toBe(110_000);
    expect(astra?.sessionCount).toBe(1);
    expect(sol?.estimatedCostUsd).toBe(0.3);
    expect(sol?.totalTokens).toBe(110_000);
    expect(sol?.costShare).toBeCloseTo(0.3 / 2.1, 5);
    expect(custom?.estimatedCostUsd).toBeUndefined();
    expect(custom?.totalTokens).toBe(50);
    expect(gpt5?.estimatedCostUsd).toBe(0.01);
    expect(gpt5?.totalTokens).toBe(30);
  });

  it("ranks a model's top repo by that model's slices, not whole-session spend", () => {
    const slice = (model: string, inputTokens: number, outputTokens: number, estimatedCostUsd: number) => ({
      model,
      requestCount: 1,
      inputTokens,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens,
      reasoningTokens: 0,
      totalTokens: inputTokens + outputTokens,
      estimatedCostUsd,
    });
    // Repo A's session is mostly Sol spend; only $0.01 of Astra. Repo B is a small
    // session that is entirely Astra at $5. Whole-session ranking would wrongly crown A.
    const repoASession = usage({
      id: "repo-a-session",
      repoRoot: "/repos/a",
      repoName: "repo-a",
      model: "gpt-6-sol",
      inputTokens: 9_010,
      outputTokens: 1_000,
      totalTokens: 10_010,
      estimatedCostUsd: 90.01,
      modelUsage: [slice("gpt-6-sol", 9_000, 990, 90), slice("gpt-6-astra", 10, 10, 0.01)],
    });
    const repoBSession = usage({
      id: "repo-b-session",
      repoRoot: "/repos/b",
      repoName: "repo-b",
      model: "gpt-6-astra",
      inputTokens: 400,
      outputTokens: 100,
      totalTokens: 500,
      estimatedCostUsd: 5,
      modelUsage: [slice("gpt-6-astra", 400, 100, 5)],
    });
    const data = {
      repos: [
        { id: "/repos/a", label: "repo-a", sessionCount: 1, totalTokens: 10_010, estimatedCostUsd: 90.01 },
        { id: "/repos/b", label: "repo-b", sessionCount: 1, totalTokens: 500, estimatedCostUsd: 5 },
      ],
      models: [{ id: "gpt-6-astra", label: "gpt-6-astra", sessionCount: 2, inputTokens: 410, cachedInputTokens: 0, outputTokens: 110, totalTokens: 520, estimatedCostUsd: 5.01 }],
      sessions: [repoASession, repoBSession],
    } as unknown as Parameters<typeof modelUsageRows>[0];

    const astra = modelUsageRows(data).find((row) => row.id === "gpt-6-astra");
    expect(astra?.topRepo?.id).toBe("/repos/b");
  });
});

it("global search matches the full session title beyond the 160-character label", () => {
  const title = "Refactor the capacity probe " + "and keep its tests honest ".repeat(8) + "zebra-suffix";
  const item = sessionSearchItem(usage({ title }));
  expect(item.label).not.toContain("zebra-suffix");
  expect(item.search.toLowerCase()).toContain("zebra-suffix");
  expect(item.search).toContain(item.label);
});

function usage(overrides: Partial<Session> = {}): Session {
  return {
    id: "id",
    sourceClient: "codex",
    sourceApp: "Terminal",
    sourceAppRaw: "terminal",
    sourcePath: "/tmp/source",
    repoRoot: "/tmp/repo",
    repoName: "repo",
    cwd: "/tmp/repo",
    gitRemoteUrl: undefined,
    gitBranch: undefined,
    title: undefined,
    startedAt: "2026-05-18T10:00:00.000Z",
    endedAt: "2026-05-18T11:00:00.000Z",
    model: "gpt-5",
    provider: "openai",
    inputTokens: 100,
    cachedInputTokens: 10,
    outputTokens: 20,
    reasoningTokens: 5,
    reasoningOutputTokens: 5,
    totalTokens: 135,
    tokenAggregationMethod: "direct_usage",
    tokenConfidence: "high",
    tokenSnapshotCount: 1,
    estimatedCostUsd: 0.01,
    messageCount: 2,
    rawTokenTotal: 135,
    warnings: [],
    userPromptCount: 0,
    assistantMessageCount: 0,
    toolCallCount: 0,
    shellCommandCount: 0,
    failedToolCallCount: 0,
    nonZeroCommandEvents: 0,
    importantCommandFailures: 0,
    harmlessNonZeroEvents: 0,
    exploratoryMisses: 0,
    repeatedFailureClusters: 0,
    commandIssueSeverity: "none",
    commandIssueImpact: "none",
    topFailureType: undefined,
    commandIssueSamples: [],
    fileReadCount: 0,
    fileEditCount: 1,
    detectedSurface: "terminal_cli",
    ...overrides,
  };
}

it("shows exact OpenCode free models as free only with free-request evidence and no unpriced request", () => {
  const [pickle, near] = pricingRows({}, [{ id: "big-pickle" }, { id: "big-pickle-2" }] as never);
  const free = freeModelsFromWarnings(["free_model:opencode:big-pickle", "free_model:opencode:big-pickle", "inherited_pricing:a:b", "unknown_pricing_model:x"]);
  expect(free).toEqual(["big-pickle"]);
  expect(pricingFree(pickle!, [], free)).toBe(true);
  expect(pricingFree(pickle!, ["big-pickle"], free)).toBe(false);
  // No OpenCode free request in scope (an added row, or a Cursor session without a token split): not free.
  expect(pricingFree(pickle!, [], [])).toBe(false);
  expect(pricingFree(near!, [], ["big-pickle-2"])).toBe(false);
  expect(pricingMissing(near!)).toBe(true);
  expect(pricingFree(pricingRows({ "big-pickle": { inputPerMillion: 1, outputPerMillion: 2 } }, [{ id: "big-pickle" }] as never)[0]!, [], free)).toBe(false);
  expect(readableWarning("free_model:opencode:big-pickle")).toBe("big-pickle is a free OpenCode model, so its OpenCode requests cost $0.");
});

it("edits Gemini Helium aliases and effort variants on the canonical card", () => {
  const draft = { "gemini-helium": { inputPerMillion: 1.5, cachedInputPerMillion: 0.075, outputPerMillion: 7.5 } };
  for (const model of ["gemini-4-helium", "gemini-4-helium-high", "gemini-helium-xhigh"]) expect(pricingEditModel(model, draft), model).toBe("gemini-helium");
  const [row] = pricingRows(draft, [{ id: "gemini-4-helium-medium" }] as never);
  expect(row).toMatchObject({ sourceModel: "gemini-helium", pricing: { inputPerMillion: 1.5 } });
  expect(pricingMissing(row!)).toBe(false);
});

it("offers local $0 only for the provider that ran the unpriced requests", () => {
  const slice = { model: "Qwen3-Coder:30b", totalTokens: 10, inputTokens: 10 };
  const sessions = [{ modelUsage: [{ ...slice, unpricedProviders: ["ollama"] }, slice, { ...slice, provider: "lmstudio", estimatedCostUsd: 0 }] }, { modelUsage: [{ ...slice, unpricedProviders: ["ollama"] }] }] as never;
  expect([...zeroRateProviders(sessions)]).toEqual([["qwen3-coder:30b", ["ollama"]]]);
  // A paid rate inherited from the model name is offered too; a local row that already costs $0 is not.
  expect([...zeroRateProviders([{ modelUsage: [{ ...slice, pricedProviders: ["ollama"], estimatedCostUsd: 0.5 }, { ...slice, model: "b", provider: "ollama", estimatedCostUsd: 0 }, { ...slice, model: "c", estimatedCostUsd: 1 }] }] as never)]).toEqual([["qwen3-coder:30b", ["ollama"]]]);
  expect(localZeroKeysFromWarnings(["local_zero:ollama/qwen3-coder:30b", "local_zero:ollama/qwen3-coder:30b", "unknown_pricing"])).toEqual(["ollama/qwen3-coder:30b"]);
});

it("names each long-context card's own threshold", () => {
  const rules = [["gpt-5.6-luna-long-context", 272_000], ["claude-sonnet-4-5-long-context", 200_000], ["claude-haiku-5-5-long-context", 100_000], ["gpt-5.6-luna-long-context", 200_000]].map(([longContextModel, thresholdInputTokens]) => ({ baseModel: "x", longContextModel, thresholdInputTokens })) as never;
  expect(["gpt-5.6-luna", "claude-sonnet-4-5", "claude-haiku-5-5", "own"].map((model) => longContextCardLabel(`${model}-long-context`, rules).replace("Rate card for ", "")))
    .toEqual(["requests above 272K input tokens", "requests above 200K input tokens", "requests above 100K input tokens", "long requests"]);
});

it("suggests $0 only for servers people run themselves", () => {
  expect(["ollama", "lmstudio", "llama.cpp", "vllm"].every(isLocalProvider)).toBe(true);
  expect(["deepseek", "groq", "xai", "azure", "amazon-bedrock", "google-vertex", "ollama-cloud", "acme", "openai"].filter(isLocalProvider)).toEqual([]);
});

it("counts sessions for a local $0 row and never shows a made-up zero", () => {
  const key = "ollama/qwen3-coder:30b";
  const usage = (model: string, used: string[]) => pricingRowUsage(model, new Set(used), [{ id: "gpt-6-luna", sessionCount: 3 }], [{ warnings: [`local_zero:${key}`] }, { warnings: [`local_zero:${key}`, "x"] }, { warnings: [] }]);
  expect(usage(key, [key])).toBe("2 sessions in current scan");
  expect(usage("gpt-6-luna", ["gpt-6-luna"])).toBe("3 sessions in current scan");
  expect(usage("vllm/qwen", ["vllm/qwen"])).toBe("Used in current scan");
  expect(usage("deepseek/deepseek-chat", [])).toBe("Applies to deepseek requests only");
  expect(usage("gpt-5", [])).toBe("Unused in current scan");
});

it("labels sessions that only ran local commands without calling their tokens unknown", () => {
  const session = { warnings: ["claude_local_commands_only"], totalTokens: 0, estimatedCostUsd: 0 } as never;
  expect(sessionBadges(session)).toContain("Local commands only");
  expect(sessionBadges(session).join()).not.toMatch(/unknown tokens/i);
  expect(readableWarning("claude_local_commands_only")).toContain("no tokens and costs $0");
});

it("labels Copilot's own MAI Code models instead of calling them custom", () => {
  expect(["mai-code-2-flash", "claude-opus-5-6", "qwen3-coder:30b"].map(modelProviderLabel)).toEqual(["GitHub Copilot", "Claude", "Custom"]);
});
