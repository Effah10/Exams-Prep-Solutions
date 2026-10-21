import assert from "node:assert/strict";
import test from "node:test";

import { computeStreaks, weekStartMonday, weeklyDaysMet, weeklyGoalProgress } from "./math.ts";
import { parseMotivationSummary } from "./parse.ts";

test("current streak stays valid for today or yesterday only", () => {
  assert.deepEqual(computeStreaks(["2026-10-14", "2026-10-15", "2026-10-16"], "2026-10-17"), {
    currentStreak: 3,
    bestStreak: 3,
  });
  assert.deepEqual(computeStreaks(["2026-10-14", "2026-10-15", "2026-10-16"], "2026-10-16"), {
    currentStreak: 3,
    bestStreak: 3,
  });
  assert.deepEqual(computeStreaks(["2026-10-14", "2026-10-15"], "2026-10-17"), {
    currentStreak: 0,
    bestStreak: 2,
  });
});

test("best streak survives a missed day that zeroes current", () => {
  assert.deepEqual(
    computeStreaks(["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-05", "2026-10-06"], "2026-10-06"),
    { currentStreak: 2, bestStreak: 3 },
  );
});

test("weekly goal counts distinct days and caps progress", () => {
  const week = weekStartMonday("2026-10-15"); // Thursday → Monday 12 Oct
  assert.equal(week, "2026-10-12");
  assert.equal(weeklyDaysMet(["2026-10-12", "2026-10-12", "2026-10-14", "2026-10-15"], week), 3);
  assert.equal(weeklyGoalProgress(3, 5), 0.6);
  assert.equal(weeklyGoalProgress(8, 5), 1);
});

test("motivation summary parser rejects incomplete payloads", () => {
  assert.equal(parseMotivationSummary(null), null);
  assert.equal(parseMotivationSummary({ available: false }), null);
  const parsed = parseMotivationSummary({
    available: true,
    ruleVersion: "motivation-v1",
    timezone: "Africa/Accra",
    timezoneIsDefault: true,
    currentStreak: 2,
    bestStreak: 7,
    weeklyGoal: { targetDays: 5, daysMet: 3, progress: 0.6, weekStart: "2026-10-13", labelKind: "days" },
    nextBadge: { key: "hundred_questions", state: "in_progress", have: 40, need: 100, progress: 0.4 },
    badges: [{ key: "first_session", state: "earned", have: 1, need: 1 }],
    earned: [{ key: "first_session", earnedAt: "2026-10-01T00:00:00Z", ruleVersion: "motivation-v1" }],
    stats: { qualifyingSessions: 4, distinctQuestions: 40 },
  });
  assert.equal(parsed?.currentStreak, 2);
  assert.equal(parsed?.nextBadge.key, "hundred_questions");
  assert.equal(parsed?.weeklyGoal.daysMet, 3);
});
