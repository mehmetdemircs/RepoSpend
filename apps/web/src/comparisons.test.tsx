import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DailyTrend } from "./comparisons";

it("scales daily trends to the visible days even after a historical spike", () => {
  const days = [
    { id: "old", totalTokens: 100000 },
    { id: "a", totalTokens: 100 },
    { id: "b", totalTokens: 50 },
  ];
  const html = renderToStaticMarkup(<DailyTrend days={days} axis={["a", "b"]} />);
  expect(html).toContain("height:100%");
  expect(html).toContain("height:50%");
});
