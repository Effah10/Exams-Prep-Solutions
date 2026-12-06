import { computeRankingMovement } from "./movement.ts";
import type { RankingDemoEntry, RankingDisplayRow, RankingMovement, RankingPeriod, RankingRow } from "./types.ts";

export function filterDemoEntriesForPeriod(
  entries: readonly RankingDemoEntry[],
  period: RankingPeriod,
) {
  return entries.filter((entry) => entry.periodKey === period || entry.periodKey === "all");
}

export function demoEntryToRow(
  entry: RankingDemoEntry,
  previousRanks: Record<string, number>,
): RankingDisplayRow {
  const key = `demo:${entry.id}`;
  const displayRank = Math.max(1, entry.sortOrder);
  const movement = computeRankingMovement(previousRanks[key], displayRank);
  return {
    key,
    rank: null,
    displayName: entry.displayName,
    points: entry.score,
    isYou: false,
    isDemo: true,
    movement,
  };
}

export function realRowToDisplay(
  row: RankingRow,
  nicknameFallback: string,
  previousRanks: Record<string, number>,
): RankingDisplayRow {
  return {
    key: row.entryId,
    rank: row.rank,
    displayName: row.nicknameRedacted || !row.nickname ? nicknameFallback : row.nickname,
    points: row.score,
    isYou: row.isYou,
    isDemo: false,
    movement: computeRankingMovement(previousRanks[row.entryId], row.rank),
  };
}

/** Interleave demo samples by score for display. Real competition ranks stay on real rows. */
export function buildLeaderboardDisplayRows(input: {
  realRows: readonly RankingRow[];
  demos: readonly RankingDemoEntry[];
  period: RankingPeriod;
  demoEnabled: boolean;
  previousRanks: Record<string, number>;
  nicknameFallback: string;
}): RankingDisplayRow[] {
  const reals = input.realRows.map((row) =>
    realRowToDisplay(row, input.nicknameFallback, input.previousRanks),
  );
  if (!input.demoEnabled || input.demos.length === 0) {
    return reals.sort((left, right) => (left.rank ?? 999) - (right.rank ?? 999));
  }

  const demos = filterDemoEntriesForPeriod(input.demos, input.period).map((entry) =>
    demoEntryToRow(entry, input.previousRanks),
  );
  const merged = [...reals, ...demos].sort((left, right) => {
    if (right.points !== left.points) return right.points - left.points;
    if (left.isDemo !== right.isDemo) return left.isDemo ? 1 : -1;
    return left.key.localeCompare(right.key);
  });
  return merged;
}

export function movementLabel(
  movement: RankingMovement,
  labels: {
    new: string;
    unchanged: string;
    up: (delta: number) => string;
    down: (delta: number) => string;
  },
) {
  if (movement.kind === "new") return labels.new;
  if (movement.kind === "unchanged") return labels.unchanged;
  if (movement.kind === "up") return labels.up(movement.delta);
  return labels.down(movement.delta);
}