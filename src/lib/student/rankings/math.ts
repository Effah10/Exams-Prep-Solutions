/** Display helpers. The database competition rank and top percent are authoritative. */

export const RANKING_MINIMUM_PARTICIPANTS = 5;
export const RANKING_PAGE_SIZE = 20;

export function competitionRank(higherCount: number) {
  return 1 + Math.max(0, higherCount);
}

/** Upper edge of the tied group: ceil(100 × participants at or above this score / participant count). */
export function topPercent(atLeast: number, participants: number) {
  if (participants < 1 || atLeast < 1) return null;
  return Math.ceil((100 * atLeast) / participants);
}

export function rankingReady(participants: number) {
  return participants >= RANKING_MINIMUM_PARTICIPANTS;
}

export type PodiumEntry = {
  entryId: string;
  nickname: string | null;
  nicknameRedacted: boolean;
  rank: number;
  score: number;
  isYou: boolean;
};

export function groupPodium(rows: readonly PodiumEntry[]) {
  const groups = new Map<number, PodiumEntry[]>();
  for (const row of rows) {
    if (row.rank < 1 || row.rank > 3) continue;
    const list = groups.get(row.rank) ?? [];
    list.push(row);
    groups.set(row.rank, list);
  }
  return [...groups.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([rank, entries]) => ({
      rank,
      entries: [...entries].sort((left, right) => left.entryId.localeCompare(right.entryId)),
    }));
}
