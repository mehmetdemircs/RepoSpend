// In-memory only: a page reload starts clean, and nothing is written to browser storage.
type Entry<T> = { data?: T; at: number; inflight?: Promise<T>; stop?: AbortController; prepared?: PreparedRequest | undefined };

/** A request nobody is waiting for yet. The fetcher sets `opened` to hear when a page joins it. */
export type PreparedRequest = { opened?: () => void };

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

export function createReportCache<T>(fetcher: (key: string, signal: AbortSignal, prepared?: PreparedRequest) => Promise<T>, limit = 6, freshMs = REPORT_FRESH_MS) {
  let generation: unknown;
  const entries = new Map<string, Entry<T>>();
  function sync(next: unknown) {
    if (next !== generation) {
      abandon();
      entries.clear();
      generation = next;
    }
  }
  function abandon() {
    for (const [key, { stop, data, at }] of entries) {
      if (!stop) continue;
      if (data === undefined) entries.delete(key);
      else entries.set(key, { data, at });
      stop.abort();
    }
  }
  return {
    /** Stop every request for a scope the user left, so the local server can stop reading for it. Finished results stay. */
    abandon,
    /** Last good result for exactly this scope, and whether it is old enough to revalidate. */
    read(key: string, gen: unknown, now = Date.now()): { data: T; at: number; stale: boolean } | undefined {
      sync(gen);
      const entry = entries.get(key);
      return entry?.data === undefined ? undefined : { data: entry.data, at: entry.at, stale: now - entry.at >= freshMs };
    },
    /** One request per scope at a time; concurrent callers share it. A page that joins a prepared one says so once. */
    load(key: string, gen: unknown, prepare = false): Promise<T> {
      sync(gen);
      const existing = entries.get(key);
      if (existing?.inflight) {
        if (!prepare) {
          existing.prepared?.opened?.();
          existing.prepared = undefined;
        }
        return existing.inflight;
      }
      const stop = new AbortController();
      const prepared: PreparedRequest | undefined = prepare ? {} : undefined;
      const inflight = fetcher(key, stop.signal, prepared).then(
        (data) => {
          if (generation === gen && entries.get(key)?.inflight === inflight) {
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
            else entries.set(key, { data: entry.data, at: entry.at });
          }
          throw error;
        },
      );
      entries.set(key, { ...(existing ?? { at: 0 }), inflight, stop, prepared });
      return inflight;
    },
  };
}
