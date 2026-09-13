export const USER_ROLES = ["student", "admin"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export type ExamMode = "practice" | "mock";

export type QuestionType = "objective" | "theory";
