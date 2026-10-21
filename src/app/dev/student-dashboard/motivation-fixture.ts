import type { MotivationSummary } from "@/lib/student/motivation/types";

/** Visual sample only. Not read from a database. */
export const FIXTURE_MOTIVATION: MotivationSummary = {
  available: true,
  ruleVersion: "motivation-v1",
  timezone: "Africa/Accra",
  timezoneIsDefault: true,
  currentStreak: 7,
  bestStreak: 14,
  weeklyGoal: {
    targetDays: 5,
    daysMet: 4,
    progress: 0.8,
    weekStart: "2026-10-13",
    labelKind: "days",
  },
  nextBadge: {
    key: "consistency_bronze",
    state: "in_progress",
    have: 1,
    need: 2,
    progress: 0.5,
  },
  badges: [
    { key: "first_session", state: "earned", have: 1, need: 1 },
    { key: "seven_day_streak", state: "earned", have: 7, need: 7 },
    { key: "hundred_questions", state: "earned", have: 100, need: 100 },
    { key: "consistency_bronze", state: "in_progress", have: 1, need: 2 },
  ],
  earned: [
    { key: "first_session", earnedAt: "2026-09-01T10:00:00.000Z", ruleVersion: "motivation-v1" },
    { key: "seven_day_streak", earnedAt: "2026-10-10T10:00:00.000Z", ruleVersion: "motivation-v1" },
    { key: "hundred_questions", earnedAt: "2026-10-12T10:00:00.000Z", ruleVersion: "motivation-v1" },
  ],
  stats: { qualifyingSessions: 18, distinctQuestions: 126 },
};

export const FIXTURE_MOTIVATION_EMPTY: MotivationSummary = {
  available: true,
  ruleVersion: "motivation-v1",
  timezone: "Africa/Accra",
  timezoneIsDefault: true,
  currentStreak: 0,
  bestStreak: 0,
  weeklyGoal: {
    targetDays: 5,
    daysMet: 0,
    progress: 0,
    weekStart: "2026-10-13",
    labelKind: "days",
  },
  nextBadge: {
    key: "first_session",
    state: "locked",
    have: 0,
    need: 1,
    progress: 0,
  },
  badges: [
    { key: "first_session", state: "locked", have: 0, need: 1 },
    { key: "seven_day_streak", state: "locked", have: 0, need: 7 },
    { key: "hundred_questions", state: "locked", have: 0, need: 100 },
    { key: "consistency_bronze", state: "locked", have: 0, need: 2 },
  ],
  earned: [],
  stats: { qualifyingSessions: 0, distinctQuestions: 0 },
};
