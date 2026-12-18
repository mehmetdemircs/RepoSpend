import { preferenceKey } from "./demo";
import React from "react";
import { Search } from "lucide-react";
import { sessionDisplayTitle, sessionFullTitle, sessionTitleSource } from "./selectors";
import { formatDateTime } from "./format";
import type { ApiData, Session } from "./app-types";

/** A search entry that shows the capped title but matches the full cleaned and original titles. */
export function sessionSearchItem(s: Session) {
  // Repo and start time keep retried prompts with the same wording apart.
  const label = `${sessionDisplayTitle(s)} · ${s.repoName} · ${formatDateTime(s.startedAt)}`;
  return { label, id: s.id, search: [label, sessionFullTitle(s), sessionTitleSource(s) ?? ""].join("\n") };
}

type Saved = { name: string; path: string };
const key = preferenceKey("repospend.savedViews.v1");

function readSaved(): Saved[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? "[]") as Saved[];
    return list.filter(
      (v) =>
        typeof v.name === "string" &&
        typeof v.path === "string" &&
        /^\/(?:agents|repos|models|sessions|cost-lab|efficiency|insights|agent-friction)?(?:\?|$)/.test(
          v.path,
        ),
    );
  } catch {
    return [];
  }
}

export function ViewTools({
  data,
  compact,
  toggle,
  onRepo,
  onSession,
  onModel,
  canSave,
  onRestore,
  sessionsStatus,
  onNeedSessions,
}: {
  data: Pick<ApiData, "repos" | "models" | "sessions">;
  compact: boolean;
  toggle: () => void;
  onRepo: (id: string) => void;
  onSession: (id: string) => void;
  onModel: (id: string) => void;
  canSave: boolean;
  onRestore: (path: string) => void;
  /** Light pages load sessions only when search is used, so the first report is never delayed. */
  sessionsStatus?: "loading" | "error" | undefined;
  onNeedSessions?: (() => void) | undefined;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [query, setQuery] = React.useState("");
  const [saved, setSaved] = React.useState(readSaved);
  const [name, setName] = React.useState("");
  const [error, setError] = React.useState("");
  const term = query.trim().toLowerCase();
  const results = React.useMemo(() => {
    if (!term) return [];
    const group = (
      kind: string,
      items: { label: string; id: string; search?: string }[],
      open: (id: string) => void,
    ) =>
      items
        .filter((i) => (i.search ?? i.label).toLowerCase().includes(term))
        .slice(0, 5)
        .map((i) => ({ ...i, kind, open }));
    return [
      ...group("Repo", data.repos, onRepo),
      ...group("Model", data.models, onModel),
      ...group(
        "Session",
        data.sessions.map(sessionSearchItem),
        onSession,
      ),
    ];
  }, [term, data, onRepo, onSession, onModel]);
  React.useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) setSaved(readSaved());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function save(update: (current: Saved[]) => Saved[]) {
    try {
      const list = update(readSaved());
      localStorage.setItem(key, JSON.stringify(list));
      setSaved(list);
      setName("");
      setError("");
    } catch {
      setError("Browser storage is unavailable.");
    }
  }
  React.useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.key !== "/" ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        dialog.current?.open ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,select,[contenteditable]"))
      )
        return;
      e.preventDefault();
      dialog.current?.showModal();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  return (
    <>
      <button
        className="icon-button"
        title="Search and saved views (/)"
        aria-label="Search and saved views"
        onClick={() => dialog.current?.showModal()}
      >
        <Search size={16} />
      </button>
      <dialog
        ref={dialog}
        className="view-tools"
        aria-label="Search and saved views"
        onClose={() => setQuery("")}
      >
        <div className="agent-head">
          <h2>Search this view</h2>
          <button
            className="text-button"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
        <input
          aria-label="Search current results"
          placeholder="Find a repository, model or session"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            onNeedSessions?.();
          }}
        />
        {term && sessionsStatus ? (
          <p className="text-xs text-slate-400" role="status">
            {sessionsStatus === "loading" ? "Loading results for these filters…" : "Results for these filters could not be loaded. Edit the search to try again."}
          </p>
        ) : null}
        {term ? (
          <div className="found">
            {results.length === 0
              ? sessionsStatus ? null : "No matches within these filters."
              : results.map((r) => (
                  <button
                    key={r.kind + r.id}
                    onClick={() => {
                      dialog.current?.close();
                      r.open(r.id);
                    }}
                  >
                    <small>{r.kind}</small>
                    {r.label}
                  </button>
                ))}
          </div>
        ) : (
          <>
            <label className="my-4 flex items-center gap-2">
              <input type="checkbox" checked={compact} onChange={toggle} />
              Compact tables
            </label>
            <h3>Saved views</h3>
            {saved.map((v) => (
              <div key={v.name} className="saved-view">
                <button
                  className="text-button"
                  onClick={() => {
                    dialog.current?.close();
                    onRestore(v.path);
                  }}
                >
                  {v.name}
                </button>
                <button
                  aria-label={"Remove " + v.name}
                  onClick={() =>
                    save((current) => current.filter((s) => s.name !== v.name))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            {canSave && (
              <form
                className="my-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim())
                    save((current) =>
                      current.some((s) => s.name === name.trim())
                        ? current
                        : [
                            ...current,
                            {
                              name: name.trim(),
                              path: location.pathname + location.search,
                            },
                          ],
                    );
                }}
              >
                <input
                  placeholder="Name this view"
                  aria-label="Name this view"
                  maxLength={48}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <button
                  className="button"
                  disabled={
                    !name.trim() || saved.some((s) => s.name === name.trim())
                  }
                >
                  Save
                </button>
              </form>
            )}
            <p className="scope-note">
              Saved filters, including selected repository paths, stay in this
              browser. Relative dates update when reopened.
            </p>
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </dialog>
    </>
  );
}
