import type { PracticeSessionPayload } from "../practice/types";

export type MockDifficulty = "mixed" | "easy" | "standard" | "challenging";
export type MockFeedbackMode = "instant" | "end";
export type MockPools = { mixed: number; easy: number; standard: number; challenging: number; sourceYearCount: number };
export type MockSubject = { id: string; name: string; slug: string; pools: MockPools; resumeAttemptId: string | null };
export type MockCatalogue = { entitled: boolean; minimumDurationMinutes: number; maximumDurationMinutes: number; maximumQuestionCount: number; subjects: MockSubject[] };
export type MockSession = PracticeSessionPayload & { mode: "mock"; expiresAt: string | null; serverNow: string | null };

/** Preset counts for Mock setup. Smaller pools fall back to the exact available size. */
export const MOCK_COUNT_OPTIONS = [5, 10, 20, 30, 50, 100] as const;

export function mockCountChoices(availableCount: number, maximumQuestionCount: number): number[] {
  if (availableCount <= 0 || maximumQuestionCount <= 0) return [];
  const cap = Math.min(availableCount, maximumQuestionCount);
  const standard = MOCK_COUNT_OPTIONS.filter((count) => count <= cap);
  return standard.length > 0 ? [...standard] : [cap];
}
