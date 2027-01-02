import { computeRankingMovement } from "./movement.ts";
import type { RankingDisplayRow, RankingMovement, RankingRow } from "./types.ts";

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
    movement: computeRankingMovement(previousRanks[row.entryId], row.rank),
  };
}

/** Examination rankings show real eligible attempts only, in the order the server gave them. */
export function buildLeaderboardDisplayRows(input: {
  realRows: readonly RankingRow[];
  previousRanks: Record<string, number>;
  nicknameFallback: string;
}): RankingDisplayRow[] {
  return input.realRows
    .map((row) => realRowToDisplay(row, input.nicknameFallback, input.previousRanks))
    .sort((left, right) => (left.rank ?? 999) - (right.rank ?? 999));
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
