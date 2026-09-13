export const USER_ROLES = ["student", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const CANDIDATE_TYPES = ["school", "private"] as const;
export type CandidateType = (typeof CANDIDATE_TYPES)[number];

export const QUESTION_TYPES = ["objective", "theory"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_STATUSES = ["draft", "published", "archived"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const DIFFICULTY_LEVELS = ["easy", "medium", "hard"] as const;
export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

export const EXAM_MODES = ["practice", "mock"] as const;
export type ExamMode = (typeof EXAM_MODES)[number];

export const ATTEMPT_STATUSES = [
  "in_progress",
  "submitted",
  "auto_submitted",
  "abandoned",
] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const BILLING_INTERVALS = ["trial", "weekly", "monthly", "yearly"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const SUBSCRIPTION_STATUSES = [
  "trial",
  "active",
  "expired",
  "cancelled",
  "past_due",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const PAYMENT_STATUSES = ["pending", "success", "failed", "abandoned"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
