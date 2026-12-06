import type { RankingMovement } from "./types";

export function computeRankingMovement(
  previousRank: number | undefined,
  currentRank: number | null,
): RankingMovement {
  if (currentRank === null || currentRank < 1) return { kind: "unchanged" };
  if (previousRank === undefined) return { kind: "new" };
  if (currentRank < previousRank) return { kind: "up", delta: previousRank - currentRank };
  if (currentRank > previousRank) return { kind: "down", delta: currentRank - previousRank };
  return { kind: "unchanged" };
}

export function standingsStorageKey(groupKey: string) {
  return `eps-ranking-standings:${groupKey}`;
}

export function buildStandingsGroupKey(cohortId: string | null | undefined, period: string) {
  return `${cohortId ?? "none"}:${period}`;
}

export function readPreviousStandings(storageKey: string): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
        out[key] = Math.trunc(value);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writePreviousStandings(storageKey: string, snapshot: Record<string, number>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(snapshot));
  } catch {
    // localStorage may be unavailable in restricted contexts
  }
}

export function mergeStandingsSnapshot(
  previous: Record<string, number>,
  rows: readonly { entryId: string; rank: number }[],
  you: { entryId: string; rank: number | null } | null,
) {
  const next = { ...previous };
  for (const row of rows) {
    if (row.rank >= 1) next[row.entryId] = row.rank;
  }
  if (you?.rank !== null && you?.rank !== undefined && you.rank >= 1) {
    next[you.entryId] = you.rank;
  }
  return next;
}