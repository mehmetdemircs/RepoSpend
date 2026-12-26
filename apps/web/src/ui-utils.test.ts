import { afterEach, expect, it, vi } from "vitest";
import { presetRange } from "./ui-utils";

afterEach(() => vi.useRealTimers());

it("counts today as one of the days in a rolling range", () => {
  vi.useFakeTimers({ now: new Date("2026-12-25T12:00:00Z") });
  expect(presetRange("last7")).toEqual({ from: "2026-12-19", to: "2026-12-25" });
  expect(presetRange("last14").from).toBe("2026-12-12");
  expect(presetRange("last30").from).toBe("2026-11-26");
});
