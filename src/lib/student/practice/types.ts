export type PracticeOption = {
  id: string;
  label: string;
  text: string;
  displayOrder: number;
};

export type PracticeQuestionSnapshot = {
  questionId: string;
  version: number;
  questionType: "objective";
  questionText: string;
  /** Null for questions without a topic. */
  topicId: string | null;
  topicName: string | null;
  sourceNumber?: number | null;
  options: PracticeOption[];
};

export type PracticeSelectionSnapshot = {
  optionId: string;
  label: string;
  text: string;
} | null;

/** Returned by the server only after the student has checked this question. */
export type PracticeFeedback = {
  isCorrect: boolean;
  correctOptionId: string | null;
  correctLabel: string | null;
  explanation: string | null;
};

export type PracticeQuestionItem = {
  attemptQuestionId: string;
  displayOrder: number;
  question: PracticeQuestionSnapshot;
  selection: PracticeSelectionSnapshot;
  /** Monotonic server/client revision for conflict detection. */
  selectionRevision?: number;
  answeredAt?: string | null;
  checkedAt?: string | null;
  /** The live question was edited or withdrawn after this attempt started (snapshot still used). */
  contentChanged?: boolean;
  feedback?: PracticeFeedback | null;
};

export type PracticeSetupSnapshot = {
  topicId?: string | null;
  requestedCount: number;
  actualCount: number;
  availableCount: number;
  untimed: boolean;
  questionType: "objective";
  feedbackMode?: "check" | "instant" | "end";
  difficulty?: "mixed" | "easy" | "standard" | "challenging";
  durationMinutes?: number | null;
  sourceYearCount?: number;
};

export type PracticeSessionPayload = {
  attemptId: string;
  subjectId: string;
  mode: "practice" | "mock";
  status: "in_progress" | "submitted" | "auto_submitted" | "abandoned";
  startedAt: string;
  expiresAt?: string | null;
  serverNow?: string | null;
  submittedAt: string | null;
  practiceSetup: PracticeSetupSnapshot | null;
  objectiveScore: number | null;
  maximumScore: number | null;
  percentage: number | null;
  questions: PracticeQuestionItem[];
  review?: PracticeReviewItem[];
  /** Signed import-bucket URLs for eps-asset figures in stems/explanations. */
  assetUrls?: Record<string, string>;
  counts?: {
    correct: number;
    incorrect: number;
    unanswered: number;
  };
};

export type PracticeReviewItem = {
  attemptQuestionId: string;
  displayOrder: number;
  question: PracticeQuestionSnapshot;
  selection: PracticeSelectionSnapshot;
  isCorrect: boolean | null;
  marksAwarded: number | null;
  correctOptionId: string | null;
  correctLabel: string | null;
  explanation: string | null;
  contentChanged?: boolean;
};

export type PracticeAvailability = {
  subjectId: string;
  topicId: string | null;
  availableCount: number;
  entitled: boolean;
  untimed: boolean;
};

export const PRACTICE_COUNT_OPTIONS = [5, 10, 15, 20] as const;

export function practiceCountChoices(availableCount: number): number[] {
  if (availableCount <= 0) {
    return [];
  }

  const standard = PRACTICE_COUNT_OPTIONS.filter((count) => count <= availableCount);
  if (standard.length > 0) {
    return [...standard];
  }

  return [availableCount];
}

/** Progress through a check-as-you-go session: only checked answers count. */
export function tallyCheckedAnswers(questions: PracticeQuestionItem[]) {
  let checked = 0;
  let correct = 0;
  for (const item of questions) {
    if (!item.feedback) continue;
    checked += 1;
    if (item.feedback.isCorrect) correct += 1;
  }
  return { checked, correct, incorrect: checked - correct, unchecked: questions.length - checked, total: questions.length };
}

/** Where to resume: the first question not yet checked, else the last question. */
export function resumeIndex(questions: PracticeQuestionItem[]) {
  const next = questions.findIndex((item) => !item.feedback);
  return next >= 0 ? next : Math.max(0, questions.length - 1);
}

export function tallyPracticeAnswers(questions: PracticeQuestionItem[]) {
  let answered = 0;
  let unanswered = 0;
  for (const item of questions) {
    if (item.selection?.optionId) {
      answered += 1;
    } else {
      unanswered += 1;
    }
  }
  return { answered, unanswered, total: questions.length };
}

/** One mark per correct objective answer; zero for incorrect/unanswered; no negatives. */
export function scoreObjectivePractice(
  items: Array<{ selectedOptionId: string | null; correctOptionId: string }>,
) {
  let correct = 0;
  let incorrect = 0;
  let unanswered = 0;
  for (const item of items) {
    if (!item.selectedOptionId) {
      unanswered += 1;
    } else if (item.selectedOptionId === item.correctOptionId) {
      correct += 1;
    } else {
      incorrect += 1;
    }
  }
  const maximum = items.length;
  const score = correct;
  const percentage = maximum > 0 ? Math.round((score / maximum) * 10000) / 100 : 0;
  return { correct, incorrect, unanswered, score, maximum, percentage };
}
