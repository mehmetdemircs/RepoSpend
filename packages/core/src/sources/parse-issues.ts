import type { NormalizedUsage } from "@repospend/types";

type ParsedSession = Pick<NormalizedUsage, "parseStatus" | "parseErrors">;

/** Transcript lines longer than this are skipped and reported. Node cannot hold a string much over 512 MB. */
export const maxLineBytes = 256 * 1024 * 1024;

const hasError = (session: ParsedSession, ...prefixes: string[]) => Boolean(session.parseErrors?.some((error) => prefixes.some((prefix) => error.startsWith(prefix))));

export function isUnreadable(session: ParsedSession): boolean {
  return hasError(session, "unable_to_read_");
}

/** Parse counts for the sources that keep every failure on a session, so a narrower window can count its own. Undefined for the others. */
export function countParseIssues(sourceId: string, sessions: ParsedSession[]): { parseFailureCount: number; unreadableFileCount: number; malformedFileCount?: number } | undefined {
  const unreadableFileCount = sessions.filter(isUnreadable).length;
  // Codex counts whole files only; a damaged line stays on its session.
  if (sourceId === "codex") return { parseFailureCount: sessions.filter((session) => session.parseStatus === "failed" || isUnreadable(session)).length, unreadableFileCount };
  if (sourceId !== "claude" && sourceId !== "cursor") return undefined;
  return {
    parseFailureCount: sessions.filter((session) => session.parseStatus === "failed" || (session.parseErrors?.length ?? 0) > 0).length,
    unreadableFileCount,
    malformedFileCount: sessions.filter((session) => hasError(session, "jsonl_line_", "sqlite_json_parse:")).length,
  };
}
