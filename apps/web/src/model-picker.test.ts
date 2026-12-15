import { expect, it } from "vitest";
import { matchesModel } from "./model-picker";
import { modelProviderLabel } from "./selectors";

it("matches punctuation, versions, and provider names in any order",()=>{
  expect(matchesModel("gpt-6.3-astra","Astra 6.3 openai")).toBe(true);
  expect(matchesModel("claude-opus-5-5","Anthropic 5.5")).toBe(true);
  expect(matchesModel("gemini-4-neon","Google neon")).toBe(true);
  expect(matchesModel("gpt-6.2-astra","6.3")).toBe(false);
  expect(modelProviderLabel("gemini-4-neon")).toBe("Google");
});
