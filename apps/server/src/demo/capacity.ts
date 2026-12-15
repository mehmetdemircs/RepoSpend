import type { CapacityReport, CapacityWindow } from "@repospend/types";
import { baseDate } from "./fixtures.js";

// Keep short and weekly windows anchored to the same fictional snapshot on every visit.
export const demoNow = Date.parse(baseDate + "T23:59:59.999Z");

export function demoCapacity(): CapacityReport {
  const window = (provider: string, pool: string, window: string, remaining: number, minutes: number): CapacityWindow =>
    ({ provider, pool, window, remaining, observed: demoNow - 120000, reset: demoNow + minutes * 60000 });
  return {
    copilotDetected: true, cursorEnabled: false, failed: [], unavailable: [], refreshAvailableAt: 0,
    windows: [
      window("Codex", "Account", "5 hours", 14, 42),
      window("Codex", "Account", "Weekly", 38, 3480),
      window("Claude Code", "All models", "Session", 68, 198),
      window("Claude Code", "All models", "Weekly", 56, 4980),
      window("Claude Code", "Sonnet", "Weekly", 81, 4980),
      window("Antigravity", "Gemini models", "5 hours", 91, 262),
      window("Antigravity", "Gemini models", "Weekly", 74, 7560),
      window("Antigravity", "Claude models", "Weekly", 63, 7560),
    ],
  };
}
