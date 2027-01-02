import assert from "node:assert/strict";
import test from "node:test";

import { buildLeaderboardDisplayRows } from "./display.ts";
import { computeRankingMovement } from "./movement.ts";

test("movement compares against the previous saved rank", () => {
  assert.deepEqual(computeRankingMovement(undefined, 5), { kind: "new" });
  assert.deepEqual(computeRankingMovement(5, 5), { kind: "unchanged" });
  assert.deepEqual(computeRankingMovement(5, 3), { kind: "up", delta: 2 });
  assert.deepEqual(computeRankingMovement(3, 4), { kind: "down", delta: 1 });
});

test("examination rankings keep the server's ranks and hide a redacted nickname", () => {
  const row = (entryId: string, rank: number, nickname: string, nicknameRedacted = false) => ({ entryId, nickname, nicknameRedacted, rank, score: 100 - rank, isYou: false });
  const rows = buildLeaderboardDisplayRows({
    realRows: [row("b", 4, "Ada"), row("a", 1, "Hidden", true)],
    previousRanks: { b: 6 },
    nicknameFallback: "Participant",
  });
  assert.deepEqual(rows.map((item) => [item.key, item.rank, item.displayName]), [["a", 1, "Participant"], ["b", 4, "Ada"]]);
  assert.deepEqual(rows[1]?.movement, { kind: "up", delta: 2 });
});
