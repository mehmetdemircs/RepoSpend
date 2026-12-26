export interface ScanWindow {
  fromMs?: number;
  toMs?: number;
}

/** A started scan. `cancel` makes `done` settle early; its result is then ignored. */
export interface ScanRun<T> {
  done: Promise<T>;
  cancel: () => void;
}

interface Entry<T> {
  scope: string;
  window: ScanWindow;
  expiresAt: number;
  data: T;
}

/**
 * `background` prepares a report nobody is waiting for yet, until `promote` says a view opened it. `signal` drops either
 * kind when its browser request ends.
 */
export interface ScanPriority {
  background: boolean;
  signal?: AbortSignal;
}

interface Request<T> {
  window: ScanWindow;
  priority: ScanPriority;
  resolve: (data: T) => void;
  reject: (error: unknown) => void;
}

/** True when a scan of `wide` contains everything a scan of `narrow` would return. */
export function covers(wide: ScanWindow, narrow: ScanWindow): boolean {
  return (wide.fromMs === undefined || (narrow.fromMs !== undefined && wide.fromMs <= narrow.fromMs))
    && (wide.toMs === undefined || (narrow.toMs !== undefined && wide.toMs >= narrow.toMs));
}

/**
 * Runs one local scan at a time, visible views first. A fresh scan also answers any narrower window. A visible view
 * takes over a background scan that covers it and stops one that does not. A dated view always stops an all-history
 * scan. Stopped scans start again: finished files stay in the parse cache, so their work is not lost. A scan stops for
 * good shortly after every request it could answer is gone. `clear` drops results, including those of a scan still running.
 * `currentScope` names the settings a scan depends on. It is read when a scan starts, so a waiting view follows a change.
 */
export function createScanQueue<T>(run: (window: ScanWindow) => ScanRun<T>, currentScope: () => string, ttlMs: number, limit: number, abandonMs = 500) {
  let entries: Entry<T>[] = [];
  let generation = 0;
  let paused = 0;
  let running: { window: ScanWindow; background: boolean; cancelled: boolean; run: ScanRun<T> } | undefined;
  const waiting: Request<T>[] = [];

  function find(window: ScanWindow): Entry<T> | undefined {
    const scope = currentScope();
    const usable = entries.filter((entry) => entry.scope === scope && entry.expiresAt > Date.now() && covers(entry.window, window));
    return usable.sort((a, b) => b.expiresAt - a.expiresAt)[0];
  }

  function store(scope: string, window: ScanWindow, data: T): void {
    entries = [...entries.filter((entry) => entry.expiresAt > Date.now() && !(entry.scope === scope && covers(window, entry.window))), { scope, window, data, expiresAt: Date.now() + ttlMs }].slice(-limit);
  }

  function cancelRunning(): void {
    if (!running) return;
    running.cancelled = true;
    running.run.cancel();
  }

  async function start(window: ScanWindow, background: boolean): Promise<{ stored?: { data: T }; error?: unknown }> {
    const startedIn = generation;
    const scope = currentScope();
    let job: NonNullable<typeof running> | undefined;
    try {
      job = running = { window, background, cancelled: false, run: run(window) };
      const data = await job.run.done;
      if (job.cancelled || startedIn !== generation || scope !== currentScope()) return {};
      store(scope, window, data);
      return { stored: { data } };
    } catch (error) {
      return job?.cancelled || startedIn !== generation ? {} : { error };
    } finally {
      running = undefined;
    }
  }

  /** A view waits for this window now: use a running scan that covers it, or stop one that is in its way. */
  function makeWay(window: ScanWindow): void {
    if (!running) return;
    const unbounded = running.window.fromMs === undefined && window.fromMs !== undefined;
    if (unbounded || (running.background && !covers(running.window, window))) cancelRunning();
    else running.background = false; // Someone waits for it now, so dropping the prepared report must not stop it.
  }

  async function pump(): Promise<void> {
    while (!running && !paused) {
      const visible = waiting.filter((request) => !request.priority.background);
      const queue = visible.length ? visible : waiting;
      const next = queue.find((request) => request.window.fromMs !== undefined) ?? queue[0];
      if (!next) return;
      const result = await start(next.window, next.priority.background);
      for (const request of [...waiting]) {
        const ready = (request === next && result.stored) || find(request.window);
        if (!ready && !(request === next && "error" in result)) continue;
        waiting.splice(waiting.indexOf(request), 1);
        if (ready) request.resolve(ready.data);
        else request.reject(result.error);
      }
    }
  }

  return {
    find,
    latest: (): T | undefined => entries.at(-1)?.data,
    /** Resolves with the data of a fresh scan covering the window. A `clear` right after cannot take it away. */
    async read(window: ScanWindow, priority: ScanPriority = { background: false }): Promise<T> {
      const { signal } = priority;
      const fresh = find(window);
      if (fresh) return fresh.data;
      signal?.throwIfAborted();
      return new Promise<T>((resolve, reject) => {
        const request: Request<T> = { window, priority, resolve, reject };
        waiting.push(request);
        signal?.addEventListener("abort", () => {
          const index = waiting.indexOf(request);
          if (index < 0) return;
          waiting.splice(index, 1);
          reject(signal.reason);
          // A changed filter drops one request just before it sends the next, which can often use the same scan.
          const job = running;
          setTimeout(() => {
            if (job && running === job && !waiting.some((other) => covers(job.window, other.window))) cancelRunning();
          }, abandonMs);
        }, { once: true });
        if (!priority.background) makeWay(window);
        void pump();
      });
    },
    /** A view opened a report that was being prepared. Its read keeps its place and its scan, and now counts as visible. */
    promote(priority: ScanPriority): void {
      priority.background = false;
      const request = waiting.find((waiter) => waiter.priority === priority);
      if (request) makeWay(request.window);
    },
    clear(): void {
      entries = [];
      generation += 1;
    },
    /** Run a settings or cache change with no scan reading or writing local files. Waiting views resume after it. */
    async exclusive<R>(action: () => R | Promise<R>): Promise<R> {
      paused += 1;
      try {
        const stopped = running?.run.done;
        cancelRunning();
        await stopped?.catch(() => undefined);
        return await action();
      } finally {
        paused -= 1;
        void pump();
      }
    },
  };
}
