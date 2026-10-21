import type {
  MotivationBadgeKey,
  MotivationBadgeProgress,
  MotivationBadgeState,
  MotivationSummary,
} from "./types.ts";

const BADGE_KEYS = new Set<MotivationBadgeKey>([
  "first_session",
  "seven_day_streak",
  "hundred_questions",
  "consistency_bronze",
]);

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function asBadgeKey(value: unknown): MotivationBadgeKey | null {
  return typeof value === "string" && BADGE_KEYS.has(value as MotivationBadgeKey)
    ? (value as MotivationBadgeKey)
    : null;
}

function asState(value: unknown): MotivationBadgeState {
  if (value === "earned" || value === "in_progress" || value === "locked" || value === "complete") {
    return value;
  }
  return "locked";
}

function parseBadge(value: unknown): MotivationBadgeProgress | null {
  const row = asObject(value);
  if (!row) return null;
  const key = row.key === null ? null : asBadgeKey(row.key);
  if (row.key !== null && key === null && row.state !== "complete") return null;
  return {
    key,
    state: asState(row.state),
    have: asNumber(row.have),
    need: asNumber(row.need),
    progress: typeof row.progress === "number" ? row.progress : undefined,
  };
}

export function parseMotivationSummary(value: unknown): MotivationSummary | null {
  const root = asObject(value);
  if (!root || root.available !== true) return null;

  const weekly = asObject(root.weeklyGoal);
  const next = parseBadge(root.nextBadge);
  const stats = asObject(root.stats);
  if (!weekly || !next || !stats) return null;

  const badges = Array.isArray(root.badges)
    ? root.badges.map(parseBadge).filter((item): item is MotivationBadgeProgress => item !== null)
    : [];

  const earned = Array.isArray(root.earned)
    ? root.earned
        .map((item) => {
          const row = asObject(item);
          const key = row ? asBadgeKey(row.key) : null;
          if (!row || !key) return null;
          return {
            key,
            earnedAt: asString(row.earnedAt),
            ruleVersion: asString(row.ruleVersion),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : [];

  return {
    available: true,
    ruleVersion: asString(root.ruleVersion, "motivation-v1"),
    timezone: asString(root.timezone, "Africa/Accra"),
    timezoneIsDefault: root.timezoneIsDefault !== false,
    currentStreak: asNumber(root.currentStreak),
    bestStreak: asNumber(root.bestStreak),
    weeklyGoal: {
      targetDays: asNumber(weekly.targetDays, 5),
      daysMet: asNumber(weekly.daysMet),
      progress: Math.min(1, Math.max(0, asNumber(weekly.progress))),
      weekStart: asString(weekly.weekStart),
      labelKind: "days",
    },
    nextBadge: next,
    badges,
    earned,
    stats: {
      qualifyingSessions: asNumber(stats.qualifyingSessions),
      distinctQuestions: asNumber(stats.distinctQuestions),
    },
  };
}

export const STUDY_TIMEZONE_OPTIONS = [
  "Africa/Accra",
  "Africa/Lagos",
  "Africa/Abidjan",
  "Africa/Monrovia",
  "Africa/Johannesburg",
  "Europe/London",
  "UTC",
] as const;

export type StudyTimezoneOption = (typeof STUDY_TIMEZONE_OPTIONS)[number];

export function isStudyTimezoneOption(value: string): value is StudyTimezoneOption {
  return (STUDY_TIMEZONE_OPTIONS as readonly string[]).includes(value);
}
