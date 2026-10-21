export type MotivationBadgeKey =
  | "first_session"
  | "seven_day_streak"
  | "hundred_questions"
  | "consistency_bronze";

export type MotivationBadgeState = "earned" | "in_progress" | "locked" | "complete";

export type MotivationBadgeProgress = {
  key: MotivationBadgeKey | null;
  state: MotivationBadgeState;
  have: number;
  need: number;
  progress?: number;
};

export type MotivationSummary = {
  available: boolean;
  ruleVersion: string;
  timezone: string;
  timezoneIsDefault: boolean;
  currentStreak: number;
  bestStreak: number;
  weeklyGoal: {
    targetDays: number;
    daysMet: number;
    progress: number;
    weekStart: string;
    labelKind: "days";
  };
  nextBadge: MotivationBadgeProgress;
  badges: MotivationBadgeProgress[];
  earned: Array<{ key: MotivationBadgeKey; earnedAt: string; ruleVersion: string }>;
  stats: {
    qualifyingSessions: number;
    distinctQuestions: number;
  };
};

export type MotivationSummaryResult =
  | { status: "ok"; data: MotivationSummary }
  | { status: "unavailable" }
  | { status: "error" }
  | { status: "forbidden" };
