import { progressResultsHref } from "./links.ts";

export type ProgressSubject = {
  id: string;
  name: string;
  slug: string;
  scored: number;
  correct: number;
  unanswered: number;
  accuracy: number | null;
  assessmentScored: number;
  assessmentCorrect: number;
  assessmentAccuracy: number | null;
  theoryAssessed: number;
  theoryAwaiting: number;
  theoryAwarded: number;
  theoryMaximum: number;
  theoryPercentage: number | null;
};

export type ProgressAssessment = {
  scored: number;
  correct: number;
  accuracy: number | null;
};

/** Finalised theory marks only; submissions awaiting assessment are counted but never scored. */
export type ProgressTheory = {
  assessed: number;
  awaiting: number;
  awarded: number;
  maximum: number;
  percentage: number | null;
};

export type ProgressTopic = {
  subjectId: string;
  subjectSlug: string;
  topicId: string;
  topicName: string | null;
  scored: number;
  correct: number;
  accuracy: number;
  practiseAvailable?: boolean;
};

export type ProgressSummary = {
  minimumEvidence: number;
  weakAccuracyBelow: number;
  completed: { learn: number; pastPaper: number; mockInstant: number; mockEnd: number; theoryAssessed: number };
  scoredAnswers: number;
  correctAnswers: number;
  unanswered: number;
  accuracy: number | null;
  assessment: ProgressAssessment;
  theory: ProgressTheory;
  subjects: ProgressSubject[];
  weakTopics: ProgressTopic[];
  limitedTopics: ProgressTopic[];
};

export type ProgressHistoryItem = {
  id: string;
  subjectId: string;
  subjectName: string;
  subjectSlug: string;
  learningMode: string;
  feedbackMode: "instant" | "end" | null;
  submittedAt: string;
  percentage: number | null;
  theory: boolean;
  awaitingAssessment: boolean;
  /** A full paper's theory part, beside its objective percentage. */
  theoryPart?: { percentage: number | null } | null;
  /** Removed from the normal list by the student. */
  hidden?: boolean;
  /** Released past-paper result detail not yet opened. */
  resultUnread: boolean;
  /** Server sort key (release/submit). Prefer this over submittedAt for display order. */
  sortAt?: string;
  href: string;
};

export type ProgressHistory = {
  total: number;
  limit: number;
  offset: number;
  items: ProgressHistoryItem[];
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function integer(value: unknown) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0;
}

function accuracy(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function subject(value: unknown): ProgressSubject | null {
  const row = record(value);
  if (!row || typeof row.id !== "string" || typeof row.slug !== "string") return null;
  return {
    id: row.id,
    name: typeof row.name === "string" && row.name ? row.name : "Subject",
    slug: row.slug,
    scored: integer(row.scored),
    correct: integer(row.correct),
    unanswered: integer(row.unanswered),
    accuracy: accuracy(row.accuracy),
    assessmentScored: integer(row.assessmentScored),
    assessmentCorrect: integer(row.assessmentCorrect),
    assessmentAccuracy: accuracy(row.assessmentAccuracy),
    theoryAssessed: integer(row.theoryAssessed),
    theoryAwaiting: integer(row.theoryAwaiting),
    theoryAwarded: marks(row.theoryAwarded),
    theoryMaximum: marks(row.theoryMaximum),
    theoryPercentage: accuracy(row.theoryPercentage),
  };
}

function marks(value: unknown) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

function assessment(value: unknown): ProgressAssessment {
  const row = record(value);
  return {
    scored: integer(row?.scored),
    correct: integer(row?.correct),
    accuracy: accuracy(row?.accuracy),
  };
}

function theory(value: unknown): ProgressTheory {
  const row = record(value);
  return {
    assessed: integer(row?.assessed),
    awaiting: integer(row?.awaiting),
    awarded: marks(row?.awarded),
    maximum: marks(row?.maximum),
    percentage: accuracy(row?.percentage),
  };
}

function topic(value: unknown, practise: boolean): ProgressTopic | null {
  const row = record(value);
  if (!row || typeof row.subjectId !== "string" || typeof row.topicId !== "string" || typeof row.subjectSlug !== "string") return null;
  const accuracyValue = accuracy(row.accuracy);
  return {
    subjectId: row.subjectId,
    subjectSlug: row.subjectSlug,
    topicId: row.topicId,
    topicName: typeof row.topicName === "string" && row.topicName ? row.topicName : null,
    scored: integer(row.scored),
    correct: integer(row.correct),
    accuracy: accuracyValue ?? 0,
    practiseAvailable: practise ? row.practiseAvailable === true : undefined,
  };
}

export function parseProgressSummary(data: unknown): ProgressSummary | null {
  const row = record(data);
  const completed = record(row?.completed);
  if (!row || !completed) return null;
  return {
    minimumEvidence: integer(row.minimumEvidence) || 5,
    weakAccuracyBelow: integer(row.weakAccuracyBelow) || 60,
    completed: {
      learn: integer(completed.learn),
      pastPaper: integer(completed.pastPaper),
      mockInstant: integer(completed.mockInstant),
      mockEnd: integer(completed.mockEnd),
      theoryAssessed: integer(completed.theoryAssessed),
    },
    scoredAnswers: integer(row.scoredAnswers),
    correctAnswers: integer(row.correctAnswers),
    unanswered: integer(row.unanswered),
    accuracy: accuracy(row.accuracy),
    assessment: assessment(row.assessment),
    theory: theory(row.theory),
    subjects: Array.isArray(row.subjects) ? row.subjects.flatMap((item) => {
      const parsed = subject(item);
      return parsed ? [parsed] : [];
    }) : [],
    weakTopics: Array.isArray(row.weakTopics) ? row.weakTopics.flatMap((item) => {
      const parsed = topic(item, true);
      return parsed ? [parsed] : [];
    }) : [],
    limitedTopics: Array.isArray(row.limitedTopics) ? row.limitedTopics.flatMap((item) => {
      const parsed = topic(item, false);
      return parsed ? [parsed] : [];
    }) : [],
  };
}

export function parseProgressHistory(data: unknown): ProgressHistory | null {
  const row = record(data);
  if (!row || !Array.isArray(row.items)) return null;
  const items = row.items.flatMap((value) => {
    const item = record(value);
    if (!item || typeof item.id !== "string" || typeof item.learningMode !== "string") return [];
    const part = record(item.theoryPart);
    const feedback: "instant" | "end" | null = item.feedbackMode === "instant" || item.feedbackMode === "end" ? item.feedbackMode : null;
    return [{
      id: item.id,
      subjectId: typeof item.subjectId === "string" ? item.subjectId : "",
      subjectName: typeof item.subjectName === "string" && item.subjectName ? item.subjectName : "Subject",
      subjectSlug: typeof item.subjectSlug === "string" ? item.subjectSlug : "",
      learningMode: item.learningMode,
      feedbackMode: feedback,
      submittedAt: typeof item.submittedAt === "string" ? item.submittedAt : "",
      sortAt: typeof item.sortAt === "string" ? item.sortAt : undefined,
      percentage: accuracy(item.percentage),
      theory: item.questionType === "theory",
      awaitingAssessment: item.questionType === "theory" && item.assessmentStatus !== "marked",
      theoryPart: part ? { percentage: part.status === "marked" ? accuracy(part.percentage) : null } : null,
      hidden: item.hidden === true,
      resultUnread: item.resultUnread === true,
      href: progressResultsHref(item.learningMode, item.id),
    }];
  });
  // Keep RPC page order. Re-sorting by submittedAt would diverge from sort_at and break pagination.
  return { total: integer(row.total), limit: integer(row.limit) || 10, offset: integer(row.offset), items };
}
