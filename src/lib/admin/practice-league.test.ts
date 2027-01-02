import assert from "node:assert/strict";
import test from "node:test";

import { leagueSettingsValid, parseAdminPracticeLeague } from "./practice-league.ts";

test("league settings stay within the limits the database enforces", () => {
  assert.equal(leagueSettingsValid(20, 19), true);
  for (const [target, competitors] of [[4, 19], [31, 19], [20, 30], [20, -1], [20.5, 1], [Number.NaN, 1]] as const) assert.equal(leagueSettingsValid(target, competitors), false);
});

test("an unusable overview is refused", () => {
  assert.equal(parseAdminPracticeLeague(null), null);
  assert.equal(parseAdminPracticeLeague({ enabled: true }), null);
  assert.equal(parseAdminPracticeLeague({ enabled: false, updatedAt: "x", competitors: [], members: [], maxCompetitors: 0 })?.maxCompetitors, 0);
});
