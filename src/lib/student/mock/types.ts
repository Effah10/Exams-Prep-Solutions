import type { PracticeSessionPayload } from "../practice/types";

export type MockDifficulty = "mixed" | "easy" | "standard" | "challenging";
export type MockFeedbackMode = "instant" | "end";
export type MockPools = { mixed: number; easy: number; standard: number; challenging: number; sourceYearCount: number };
export type MockSubject = { id: string; name: string; slug: string; pools: MockPools; resumeAttemptId: string | null };
export type MockCatalogue = { entitled: boolean; minimumDurationMinutes: number; maximumDurationMinutes: number; maximumQuestionCount: number; subjects: MockSubject[] };
export type MockSession = PracticeSessionPayload & { mode: "mock"; expiresAt: string | null; serverNow: string | null };
