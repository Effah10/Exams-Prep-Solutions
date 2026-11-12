import type { PracticeSessionPayload } from "../practice/types";

export type MockDifficulty = "mixed" | "easy" | "standard" | "challenging";
export type MockFeedbackMode = "instant" | "end";
export type MockQuestionType = "objective" | "theory";
export type MockTimingMode = "recommended" | "custom" | "untimed";

export type MockPools = {
  mixed: number;
  easy: number;
  standard: number;
  challenging: number;
  sourceYearCount: number;
  averageMarks: number | null;
};

export type MockSubject = {
  id: string;
  name: string;
  slug: string;
  pools: MockPools;
  theoryPools: MockPools;
  resumeAttemptId: string | null;
  resumeQuestionType: MockQuestionType | null;
};

export type MockCatalogue = {
  entitled: boolean;
  minimumDurationMinutes: number;
  maximumDurationMinutes: number;
  maximumQuestionCount: number;
  objectiveMinutesPerQuestion: number;
  theoryMinutesPerMark: number;
  subjects: MockSubject[];
};

export type MockSession = PracticeSessionPayload & {
  mode: "mock";
  delivery: "objective";
  expiresAt: string | null;
  serverNow: string | null;
};

/** Preset counts for Mock setup. Smaller pools fall back to the exact available size. */
export const MOCK_COUNT_OPTIONS = [5, 10, 20, 30, 50, 100] as const;

export function mockCountChoices(availableCount: number, maximumQuestionCount: number): number[] {
  if (availableCount <= 0 || maximumQuestionCount <= 0) return [];
  const cap = Math.min(availableCount, maximumQuestionCount);
  const standard = MOCK_COUNT_OPTIONS.filter((count) => count <= cap);
  return standard.length > 0 ? [...standard] : [cap];
}

const EMPTY_POOLS: MockPools = {
  mixed: 0,
  easy: 0,
  standard: 0,
  challenging: 0,
  sourceYearCount: 0,
  averageMarks: null,
};

export function mockPoolsForSubject(subject: MockSubject, questionType: MockQuestionType): MockPools {
  return questionType === "theory" ? (subject.theoryPools ?? EMPTY_POOLS) : subject.pools;
}

export function recommendedMockMinutes(input: {
  questionType: MockQuestionType;
  questionCount: number;
  averageMarks: number | null;
  minutesPerQuestion: number;
  minutesPerMark: number;
  min: number;
  max: number;
}): number {
  const count = Math.max(1, input.questionCount);
  const raw =
    input.questionType === "theory"
      ? Math.max((input.averageMarks ?? 1) * count, 1) * input.minutesPerMark
      : count * input.minutesPerQuestion;
  const rounded = Math.ceil(raw / 5) * 5;
  return Math.max(input.min, Math.min(input.max, rounded));
}

export function parseMockDurationInput(
  raw: string,
  min: number,
  max: number,
): { ok: true; minutes: number } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return { ok: false };
  const minutes = Number(trimmed);
  if (minutes <= 0 || minutes < min || minutes > max) return { ok: false };
  return { ok: true, minutes };
}
