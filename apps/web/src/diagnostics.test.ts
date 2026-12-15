import { expect, it } from "vitest";
import { resetLabel } from "./diagnostics";

it("rounds quota countdowns up and never promises capacity after a reset", () => {
  expect(resetLabel(null, 0)).toBe("Time unknown");
  expect(resetLabel(100, 100)).toBe("Refresh required");
  expect(resetLabel(101, 100)).toBe("1m");
  expect(resetLabel(61 * 60000, 0)).toBe("1h 1m");
  expect(resetLabel(25 * 3600000, 0)).toBe("1d 1h");
});
