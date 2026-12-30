import * as React from "react";
import { validDemoFilters } from "./demo";

export const demoOrigin = "https://demo.repospend.com";
const reports = [
  {
    path: "/", label: "Overview", heading: "AI coding usage by repository",
    description: "Explore a fictional week of AI coding in RepoSpend. Compare token counts and estimated API-equivalent cost across Git repositories, agents and sessions.",
    example: "In the full sample week, one session accounts for $47.17 of the $75.15 estimated API-equivalent cost for one-ring-infra. Open the session to see which model and tools it used.",
  },
  {
    path: "/agents", label: "Agents", heading: "Compare AI coding agents",
    description: "Compare Codex, Claude Code and other coding agents in a sample workspace. Follow each agent’s token usage from the weekly total to individual sessions.",
    example: "Pick a coding agent and open its sessions. Compare the busiest session with the rest of the week. A single task can span multiple sessions when an agent delegates work.",
  },
  {
    path: "/cost-lab", label: "Cost lab", heading: "AI model cost simulator",
    description: "Replay fictional coding requests with different model prices. Compare estimated API-equivalent costs for the same workload in RepoSpend’s Cost lab.",
    example: "Choose another model in the simulator. The replay keeps each request’s token counts fixed, so the difference reflects pricing alone. A real run could use a different number of tokens.",
  },
  {
    path: "/capacity", label: "Capacity", heading: "AI coding limits and reset times",
    description: "Compare simulated Codex, Claude Code and Antigravity limits. See how short sessions and weekly quotas reset on different schedules without connecting an account.",
    example: "Codex has 14% left in its five-hour window and 38% left for the week. The short window resets first. Check both reset times before planning a long task.",
  },
  {
    path: "/repos", label: "Repositories", heading: "Compare Git repository usage",
    description: "Rank fictional Git repositories by AI coding tokens and estimated API-equivalent cost. Open a repository to see the sessions behind its total.",
  },
  {
    path: "/sessions", label: "Sessions", heading: "AI coding session explorer",
    description: "Search sample coding sessions and compare their models, outcomes and token counts. Open a session to inspect its commands and context.",
  },
  {
    path: "/models", label: "Models", heading: "AI model token breakdown",
    description: "Compare input, cached input and output across models in a fictional coding week. See which repositories account for each model’s usage.",
  },
  {
    path: "/efficiency", label: "Efficiency", heading: "AI coding efficiency and cache reuse",
    description: "Find repeated reads, large tool results and possible cache gaps in sample sessions. Follow the evidence before deciding what to change.",
  },
  {
    path: "/agent-friction", label: "Command failures", heading: "Coding agent command failures",
    description: "Investigate failed commands in fictional repositories. See how repeated test failures differ from harmless non-zero exits.",
  },
  {
    path: "/rtk", label: "RTK", heading: "RTK command output reductions",
    description: "Explore simulated RTK command history. Compare input and output tokens and see how recalled results affect the estimated reduction.",
  },
  {
    path: "/insights", label: "Data quality", heading: "AI usage data quality checks",
    description: "Review sample usage warnings, pricing gaps and session coverage. See which records need attention before comparing cost estimates.",
  },
  {
    path: "/settings", label: "Settings", heading: "Dashboard settings and privacy",
    description: "Explore read-only demo settings for data sources, privacy, token counting and model pricing. The browser demo uses fictional data throughout.",
  },
];

type Sample = {
  id: string; repo: string; title: string; model: string; sourceApp: string; dayOffset?: number;
  inputTokens: number; outputTokens: number; reasoningTokens: number;
};
type Page = { path: string; label: string; heading: string; description: string; example?: string; search?: string; repo?: string };
const agentFilters = [
  { path: "/agents?source=claude", label: "Claude Code" },
  { path: "/agents?source=codex", label: "Codex" },
];

const repoPath = (repo: string) => "/repos/demo/middle-earth/" + repo;

export function demoPages(inputs: readonly Sample[]): Page[] {
  const repos = [...new Set(inputs.map(row => row.repo))].map(repo => {
    const first = inputs.find(row => row.repo === repo)!;
    return {
      path: repoPath(repo), label: repo, heading: repo + " repository usage",
      description: `Inspect AI coding activity in the fictional ${repo} repository. Compare sessions, token counts and estimated API-equivalent cost.`,
      example: `Open “${first.title}” to see how ${first.sourceApp} used ${first.model}.`,
    };
  });
  const sessions = inputs.map(row => ({
    path: "/sessions/" + row.id, repo: row.repo, label: row.title, heading: row.title,
    description: `Explore “${row.title}”, a fictional ${row.sourceApp} session in ${row.repo} using ${row.model}.`,
    example: `This session used ${row.inputTokens.toLocaleString("en-US")} input tokens, ${row.outputTokens.toLocaleString("en-US")} output tokens and ${row.reasoningTokens.toLocaleString("en-US")} reasoning tokens.`,
    search: (row.dayOffset ?? 0) < -6 ? "?range=last14" : "",
  }));
  return [...reports, ...repos, ...sessions];
}

export function DemoGuide({ page, pages, initial = false, rangeSearch = "", inRange }: {
  page: Page; pages: Page[]; initial?: boolean; rangeSearch?: string; inRange?: (sessionId: string) => boolean;
}): React.ReactElement {
  const Heading = initial ? "h1" : "h2";
  const repoDetail = page.path.startsWith("/repos/");
  const activeRange = repoDetail || page.repo ? rangeSearch : "";
  const records = pages.filter(item => repoDetail ? item.repo === page.label : item.path.startsWith(page.path + "/"));
  return <section className="mx-auto my-8 max-w-3xl space-y-3 px-4 text-sm leading-relaxed text-slate-300">
    <Heading className="text-xl font-semibold text-white">{page.heading}</Heading>
    <p>{page.description}</p>
    {page.example && <p>{page.example}</p>}
    {page.repo && <p>
      <a className="text-[#78f3dd] hover:underline focus-visible:underline" href={repoPath(page.repo) + activeRange}>View {page.repo} repository</a>
    </p>}
    {initial && <noscript>Enable JavaScript to explore the fictional workspace. No sign-in or local files required.</noscript>}
    <nav aria-label="Explore the demo" className="flex flex-wrap gap-x-5 gap-y-3 text-[#78f3dd]">
      {reports.map(item => <a key={item.path} href={item.path} className="py-1 hover:underline focus-visible:underline">{item.label}</a>)}
      {page.path === "/agents" && agentFilters.map(item => <a key={item.path} href={item.path} className="py-1 hover:underline focus-visible:underline">{item.label}</a>)}
    </nav>
    {records.length > 0 && <details open={repoDetail}>
      <summary className="cursor-pointer">{repoDetail ? `All sample sessions in ${page.label}` : `All sample ${page.label.toLowerCase()}`}</summary>
      <ul>{records.map(item => {
        // The directory includes every sample. Fall back to its known working
        // window when the current date filter would hide the session.
        const keepRange = repoDetail && inRange?.(item.path.slice("/sessions/".length));
        const search = keepRange ? activeRange : item.search || "";
        return <li key={item.path} className="mt-2">
          <a className="text-[#78f3dd] hover:underline focus-visible:underline" href={item.path + search}>{item.label}</a>
          {repoDetail && !initial && !keepRange && search !== activeRange &&
            <span> (opens last {item.search ? 14 : 7} days)</span>}
        </li>;
      })}</ul>
    </details>}
  </section>;
}

const searchTitles: Record<string, string> = {
  "/sessions/lotr-session-003": "Opus 5.5 token spike after second breakfast",
  "/sessions/lotr-session-009": "Tighten city-gate roles with Mythos 5.2",
  "/sessions/lotr-session-014": "Offline pantry sync in Bag End with Sonnet 5.5",
  "/sessions/lotr-session-016": "Trace Copilot summaries of seeing-stone alerts",
};
const searchDescriptions: Record<string, string> = {
  "/capacity": "Compare simulated Codex, Claude Code and Antigravity limits. See how much quota remains and when each usage window resets.",
  "/sessions/lotr-review-13": "See how many input and output tokens Codex used to test the retry budget in a fictional gondor-api session with GPT-6.2 Sol.",
  "/sessions/lotr-review-16": "Inspect token usage and commands from a fictional Codex session checking endpoint examples in gondor-api with GPT-6.1 Terra.",
};

export function demoMeta(page: Page, search = page.search ?? "") {
  const agent = agentFilters.find(item => item.path === page.path + search);
  const title = (agent ? agent.label + " usage" : searchTitles[page.path] ?? page.heading) + ": RepoSpend demo";
  const description = agent ? `Explore ${agent.label} sessions, tokens and estimated API-equivalent cost in a fictional week of coding.`
    : searchDescriptions[page.path] ?? page.description;
  const canonical = demoOrigin + page.path + (agent ? "" : search);
  const image = "https://repospend.com/og-image.png";
  const alt = "RepoSpend dashboard showing AI coding usage by repository";
  const tags = Object.entries({
    description,
    "og:type": "website", "og:site_name": "RepoSpend", "og:url": canonical,
    "og:title": title, "og:description": description, "og:image": image,
    "og:image:width": "1200", "og:image:height": "588", "og:image:alt": alt,
    "twitter:card": "summary_large_image", "twitter:title": title,
    "twitter:description": description, "twitter:image": image, "twitter:image:alt": alt,
  }).map(([key, content]) => ({ attribute: key.startsWith("og:") ? "property" : "name", key, content }));
  return { title, canonical, tags };
}

export function syncDemoHead(page: Page | undefined) {
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]') ?? document.createElement("link");
  const valid = page && validDemoFilters(new URLSearchParams(location.search));
  document.querySelector<HTMLMetaElement>('meta[name="robots"]')!.content = valid ? "index,follow" : "noindex,follow";
  if (!page) {
    document.title = "Page not found: RepoSpend demo";
    canonical.remove();
    document.head.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]').forEach(tag => tag.remove());
    document.querySelector<HTMLMetaElement>('meta[name="description"]')!.content = "This demo page could not be found.";
    return;
  }
  const meta = demoMeta(page, valid ? location.search : undefined);
  document.title = meta.title;
  for (const { attribute, key, content } of meta.tags) {
    const tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`) ?? document.createElement("meta");
    tag.setAttribute(attribute, key);
    tag.content = content;
    if (!tag.isConnected) document.head.append(tag);
  }
  canonical.rel = "canonical";
  canonical.href = meta.canonical;
  if (!canonical.isConnected) document.head.append(canonical);
}
