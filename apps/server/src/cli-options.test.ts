import { describe, expect, it } from "vitest";
import { dashboardPort, parseCliOptions } from "./cli-options.js";

describe("CLI options", () => {
  it("parses dashboard filters used by summaries and exports", () => {
    expect(parseCliOptions([
      "--source", "codex,claude", "--source-app=VS Code", "--app", "Terminal", "--repo", "RepoSpend",
      "--model", "gpt-5-codex", "--from=2026-05-01", "--to", "2026-05-29", "--split-source-apps",
    ])).toEqual({
      filters: {
        source: ["codex", "claude"],
        sourceApp: ["VS Code", "Terminal"],
        repo: ["RepoSpend"],
        model: ["gpt-5-codex"],
        from: "2026-05-01",
        to: "2026-05-29",
      },
      dashboard: { splitSourceApps: true },
      format: "json",
    });
    expect(parseCliOptions(["--format=csv"], "export").format).toBe("csv");
  });

  it("treats source all as no source filter", () => {
    expect(parseCliOptions(["--source", "all"]).filters).toEqual({});
  });

  it("accepts one day and times in order within it", () => {
    expect(parseCliOptions(["--from", "2026-05-01", "--to", "2026-05-01"]).filters).toEqual({ from: "2026-05-01", to: "2026-05-01" });
    expect(parseCliOptions(["--from", "2026-05-01T09:00:00Z", "--to", "2026-05-01T18:00:00Z"]).filters.from).toBe("2026-05-01T09:00:00Z");
  });

  it.each([
    [["--form", "2026-05-01"]],
    [["2026-05-01"]],
    [["--from"]],
    [["--from", "--to", "2026-05-01"]],
    [["--from", "last week"]],
    [["--to", "2026-02-30"]],
    [["--from", "2026-05-02", "--to", "2026-05-01"]],
    [["--from", "2026-05-01T18:00:00Z", "--to", "2026-05-01T09:00:00Z"]],
    [["--source", "cluade"]],
    [["--source="]],
    [["--repo", ""]],
    [["--model", " , "]],
    [["--repo", "RepoSpend", "--app="]],
    [["--format", "csv"]],
  ])("rejects %j instead of ignoring it", (args) => {
    expect(() => parseCliOptions(args)).toThrow();
  });

  it("rejects an unknown export format", () => {
    expect(() => parseCliOptions(["--format", "xml"], "export")).toThrow(/json or csv/);
  });

  it("explains an unusable port", () => {
    expect(dashboardPort("")).toBe(2005);
    expect(dashboardPort("3100")).toBe(3100);
    for (const value of ["abc", "0", "70000", "20.5"]) expect(() => dashboardPort(value)).toThrow(/REPOSPEND_PORT/);
  });
});
