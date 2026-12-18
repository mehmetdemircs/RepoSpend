import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { CapacityWindow } from "@repospend/types";
import { Balance, capacityHeadline, providerFailed, resetLabel } from "./diagnostics";

it("rounds quota countdowns up and never promises capacity after a reset", () => {
  expect(resetLabel(null, 0)).toBe("Time unknown");
  expect(resetLabel(100, 100)).toBe("Refresh required");
  expect(resetLabel(101, 100)).toBe("1m");
  expect(resetLabel(61 * 60000, 0)).toBe("1h 1m");
  expect(resetLabel(25 * 3600000, 0)).toBe("1d 1h");
});

it("treats a failed Codex check as failed in the strip, summary and balances, like other providers", () => {
  const base = { copilotDetected: false, cursorEnabled: false, refreshAvailableAt: 0, failed: [], windows: [], unavailable: [] };
  expect(providerFailed({ ...base, codexFailure: "auth", codexSource: "log" }, "Codex")).toBe(true);
  expect(providerFailed({ ...base, codexFailure: "timeout", codexSource: "app-server" }, "Codex")).toBe(true);
  expect(providerFailed({ ...base, codexSource: "app-server" }, "Codex")).toBe(false);
  expect(providerFailed({ ...base, codexFailure: "auth" }, "Claude Code")).toBe(false);
  expect(providerFailed({ ...base, failed: ["Claude Code"] }, "Claude Code")).toBe(true);
  expect(providerFailed(undefined, "Codex")).toBe(false);
});

const now = Date.parse("2026-12-18T12:00:00Z");
const win = (provider: string, pool: string, window: string, remaining: number, resetMins: number, ageMins = 1): CapacityWindow =>
  ({ provider, pool, window, remaining, observed: now - ageMins * 60000, reset: now + resetMins * 60000 });
const report = { copilotDetected: false, cursorEnabled: false, refreshAvailableAt: 0, failed: [], unavailable: [] };

it("leads Capacity with the tightest current pool and names the pool when a provider has several", () => {
  const data = {
    ...report,
    codexFailure: "timeout" as const,
    codexSource: "log" as const,
    windows: [
      // A failed live check stays out of the headline even when its fallback log is recent and tighter.
      win("Codex", "Account", "Weekly", 1, 10),
      win("Claude Code", "All models", "Weekly", 60, 300),
      win("Claude Code", "Opus", "Weekly", 0, 200),
      win("Antigravity", "Gemini models", "Weekly", 70, 100),
    ],
  };
  const headline = capacityHeadline(data, now);
  expect(headline.tightest).toEqual({ label: "Claude Code Opus weekly", remaining: 0 });
  expect(headline.next).toEqual({ label: "Antigravity weekly", reset: now + 100 * 60000 });
  expect(headline.readCount).toBe(2);
});

it("labels a Codex session-log fallback with its logged percent and time and keeps the failure", () => {
  const recent = win("Codex", "Account", "Weekly", 40, 600, 5);
  const failed = renderToStaticMarkup(React.createElement(Balance, { w: recent, now, failed: true, logged: true }));
  expect(failed).toContain("Last logged 40% · ");
  expect(failed).toContain("Refresh failed");
  expect(failed).not.toContain("Over 30 min old");
  expect(failed).not.toContain("% left");
  const old = renderToStaticMarkup(React.createElement(Balance, { w: win("Codex", "Account", "Weekly", 40, 600, 45), now, failed: false, logged: true }));
  expect(old).toContain("Last logged 40% · ");
  expect(old).not.toContain("Over 30 min old");
});
