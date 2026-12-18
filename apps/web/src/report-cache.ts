// In-memory only: a page reload starts clean, and nothing is written to browser storage.
type Entry<T> = { data?: T; at: number; inflight?: Promise<T> };

/**
 * Small LRU for compact report responses. Entries are exact-scope only (the full query string),
 * and a new generation (rescan, settings save, cache clear) drops everything, including
 * late responses from the previous generation.
 */
export const REPORT_FRESH_MS = 60_000;

/** The newer of two timestamped snapshots for the same scope, and whether it has outlived the report's fresh window. */
export function newestSnapshot<A, B>(a: { data: A; at: number } | null | undefined, b: { data: B; at: number } | null | undefined, now = Date.now()) {
  const newest: { data: A | B; at: number } | null | undefined = b && (!a || b.at > a.at) ? b : a;
  return { data: newest?.data ?? null, stale: !newest || now - newest.at >= REPORT_FRESH_MS };
}

export function createReportCache<T>(fetcher: (key: string) => Promise<T>, limit = 6, freshMs = REPORT_FRESH_MS) {
  let generation: unknown;
  const entries = new Map<string, Entry<T>>();
  function sync(next: unknown) {
    if (next !== generation) {
      entries.clear();
      generation = next;
    }
  }
  return {
    /** Last good result for exactly this scope, and whether it is old enough to revalidate. */
    read(key: string, gen: unknown, now = Date.now()): { data: T; at: number; stale: boolean } | undefined {
      sync(gen);
      const entry = entries.get(key);
      return entry?.data === undefined ? undefined : { data: entry.data, at: entry.at, stale: now - entry.at >= freshMs };
    },
    /** One request per scope at a time; concurrent callers share it. */
    load(key: string, gen: unknown): Promise<T> {
      sync(gen);
      const existing = entries.get(key);
      if (existing?.inflight) return existing.inflight;
      const inflight = fetcher(key).then(
        (data) => {
          if (generation === gen) {
            entries.delete(key);
            entries.set(key, { data, at: Date.now() });
            while (entries.size > limit) entries.delete(entries.keys().next().value as string);
          }
          return data;
        },
        (error: unknown) => {
          const entry = entries.get(key);
          if (generation === gen && entry?.inflight === inflight) {
            if (entry.data === undefined) entries.delete(key);
            else delete entry.inflight;
          }
          throw error;
        },
      );
      entries.set(key, { ...(existing ?? { at: 0 }), inflight });
      return inflight;
    },
  };
}
