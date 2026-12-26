import { hasTokenSplit, requestTokens, type EfficiencyReport, type NormalizedUsage, type PricingRequest } from "@repospend/types";

export function efficiency(
  sessions: NormalizedUsage[],
  items: { request: PricingRequest; session: NormalizedUsage }[],
  costs: (number | undefined)[],
): EfficiencyReport {
  const result: EfficiencyReport = {
    efforts: [],
    tracked: 0,
    toolErrors: 0,
    evidence: [],
    opaqueCalls: 0,
    readCount: 0,
    repeatedReads: 0,
    sharedReads: 0,
    duplicateCommands: 0,
    largeResults: 0,
    compactions: 0,
    comparisons: 0,
    reuseDrops: 0,
    maxGrowth: 0,
    retries: 0,
    unpricedRetries: 0,
    retryCost: 0,
    retryTokens: 0,
    failures: 0,
    clusters: 0,
    hotspots: [],
  };
  const groups = new Map<string, EfficiencyReport["efforts"][number]>();
  const repos = new Map<string, EfficiencyReport["hotspots"][number]>();
  const readOwners = new Map<string, Set<string>>();
  type Evidence = EfficiencyReport["evidence"][number];
  type First = { time: number; evidence: Evidence };
  const commands = new Map<string, First>();
  const reads = new Map<string, First>();
  // Source adapters and overlapping sessions can deliver requests out of order.
  // If an earlier request arrives later, the previous first becomes a repeat.
  function record(seen: Map<string, First>, id: string, time: number, evidence: Evidence) {
    const first = seen.get(id);
    if (!first || time < first.time) {
      seen.set(id, { time, evidence });
      if (first) first.evidence.repeats++;
    } else {
      evidence.repeats++;
    }
    return !!first;
  }
  for (const session of sessions) {
    const row = repos.get(session.repoRoot) ?? { repo: session.repoName, repeats: 0, large: 0, failures: 0 };
    repos.set(session.repoRoot, row);
    row.failures += session.importantCommandFailures ?? 0;
    result.failures += session.importantCommandFailures ?? 0;
    result.clusters += session.repeatedFailureClusters ?? 0;
    result.compactions += session.compaction?.count ?? 0;
    const evidence = {id:session.id,repo:session.repoName,client:session.sourceClient,large:0,errors:0,repeats:0,drops:0};
    let prev: PricingRequest | undefined;
    for (const request of session.pricingRequests ?? []) {
      if (request.aggregate) continue;
      const s = request.signals;
      const model = request.model ?? "Unknown";
      const effort = request.effort ?? s?.effort ?? "Unknown";
      const key = JSON.stringify([model, effort]);
      const group = groups.get(key) ?? { model, effort, requests: 0, tokens: 0 };
      group.requests++;
      group.tokens += requestTokens(request);
      groups.set(key, group);
      if (
        prev &&
        prev.model &&
        // Without a split there is no input to compare; growth from 0 would be invented.
        hasTokenSplit(prev) &&
        hasTokenSplit(request) &&
        prev.model === request.model &&
        (prev.ordinal === undefined || request.ordinal === prev.ordinal + 1) &&
        request.timestamp &&
        prev.timestamp &&
        Date.parse(request.timestamp) >= Date.parse(prev.timestamp) &&
        Date.parse(request.timestamp) - Date.parse(prev.timestamp) <= 300000
      ) {
        result.comparisons++;
        result.maxGrowth = Math.max(result.maxGrowth, request.inputTokens - prev.inputTokens);
        if (prev.cachedInputTokens >= 1024 && request.cachedInputTokens === 0 && request.inputTokens >= prev.inputTokens)
          {result.reuseDrops++; evidence.drops++;}
      }
      prev = request;
      if (!s) continue;
      result.tracked++;
      result.opaqueCalls += s.opaqueCalls;
      result.compactions += s.compactions;
      result.largeResults += s.large;
      row.large += s.large;
      result.toolErrors += s.errors;
      evidence.errors+=s.errors;
      evidence.large+=s.large;
      const at = Date.parse(request.timestamp ?? "");
      const time = Number.isFinite(at) ? at : Infinity;
      for (const fingerprint of s.reads) {
        result.readCount++;
        const id = session.repoRoot + "\0" + fingerprint;
        const owners = readOwners.get(id) ?? new Set<string>();
        owners.add(session.sourceClient);
        readOwners.set(id, owners);
        if (record(reads, id, time, evidence)) {
          result.repeatedReads++;
          row.repeats++;
        }
      }
      for (const fingerprint of s.commands) {
        const id = session.repoRoot + "\0" + fingerprint;
        if (record(commands, id, time, evidence)) {
          result.duplicateCommands++;
          row.repeats++;
        }
      }
    }
    result.evidence.push(evidence);
  }
  result.evidence = result.evidence.filter(e => e.large || e.errors || e.repeats || e.drops);
  items.forEach(({ request }, i) => {
    if (!request.retry) return;
    result.retries++;
    result.retryTokens += requestTokens(request);
    if (costs[i] === undefined) result.unpricedRetries++;
    else result.retryCost += costs[i];
  });
  result.sharedReads = [...readOwners.values()].filter((set) => set.size > 1).length;
  result.efforts = [...groups.values()].sort((a, b) => b.tokens - a.tokens);
  const score = (r: (typeof result.hotspots)[number]) => r.repeats + r.large + r.failures;
  result.hotspots = [...repos.values()]
    .filter((r) => score(r) > 0)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 5);
  return result;
}
