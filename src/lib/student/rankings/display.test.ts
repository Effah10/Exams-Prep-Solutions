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

test("demo rows keep real ranks unchanged", () => {
  const rows = buildLeaderboardDisplayRows({
    realRows: [{
      entryId: "real-1",
      nickname: "Ada",
      nicknameRedacted: false,
      rank: 4,
      score: 70,
      isYou: true,
    }],
    demos: [{ id: "demo-1", displayName: "Ama Mensah", score: 92, periodKey: "all", sortOrder: 1 }],
    period: "all",
    demoEnabled: true,
    previousRanks: {},
    nicknameFallback: "Participant",
  });
  const real = rows.find((row) => !row.isDemo);
  const demo = rows.find((row) => row.isDemo);
  assert.ok(real);
  assert.equal(real.rank, 4);
  assert.ok(demo);
  assert.equal(demo.rank, null);
  assert.equal(demo.displayName, "Ama Mensah");
});

test("turning demo off removes sample rows", () => {
  const rows = buildLeaderboardDisplayRows({
    realRows: [{
      entryId: "real-1",
      nickname: "Ada",
      nicknameRedacted: false,
      rank: 1,
      score: 80,
      isYou: false,
    }],
    demos: [{ id: "demo-1", displayName: "Ama Mensah", score: 92, periodKey: "all", sortOrder: 1 }],
    period: "all",
    demoEnabled: false,
    previousRanks: {},
    nicknameFallback: "Participant",
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.isDemo, false);
});