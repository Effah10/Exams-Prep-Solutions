import type { PracticeFeedback, PracticeSelectionSnapshot, PracticeSessionPayload } from "./types.ts";

export function mapRpcError(message: string): string {
  if (message.includes("THEORY_SELECTION_INCOMPLETE")) return "selection_incomplete";
  if (message.includes("THEORY_SELECTION_LIMIT")) return "selection_limit";
  if (message.includes("THEORY_SELECTION_REQUIRED")) return "selection_required";
  if (message.includes("THEORY_SELECTION_LOCKED")) return "selection_locked";
  if (message.includes("THEORY_RESPONSE_NODE")) return "invalid_question";
  if (message.includes("THEORY_RESPONSE_IMMUTABLE")) return "readonly";
  if (message.includes("PRACTICE_NOT_ENTITLED")) return "not_entitled";
  if (message.includes("PRACTICE_FORBIDDEN")) return "forbidden";
  if (message.includes("PRACTICE_NOT_FOUND")) return "not_found";
  if (message.includes("PRACTICE_NO_QUESTIONS")) return "no_questions";
  if (message.includes("PRACTICE_READONLY")) return "readonly";
  if (message.includes("PRACTICE_ANSWER_LOCKED")) return "selection_locked";
  if (message.includes("PRACTICE_INVALID_OPTION")) return "invalid_option";
  if (message.includes("PRACTICE_QUESTION_NOT_IN_ATTEMPT")) return "invalid_question";
  if (message.includes("PRACTICE_BAD_REQUEST")) return "bad_request";
  if (message.includes("PRACTICE_BAD_REVISION")) return "bad_revision";
  if (message.includes("PRACTICE_INCOMPATIBLE_ATTEMPT")) return "incompatible_attempt";
  if (message.includes("PRACTICE_ATTEMPT_INCONSISTENT")) return "attempt_inconsistent";
  if (message.includes("PRACTICE_CAPTURE_MISMATCH")) return "capture_mismatch";
  if (message.includes("PRACTICE_QUESTION_INVALID")) return "question_invalid";
  if (message.includes("PRACTICE_SUBJECT_UNAVAILABLE")) return "subject_unavailable";
  if (message.includes("PRACTICE_TOPIC_UNAVAILABLE")) return "topic_unavailable";
  if (message.includes("LEARNING_POOL_CHANGED")) return "pool_changed";
  if (message.includes("LEARNING_USE_CHECK")) return "use_check";
  if (message.includes("EXAM_START_LIMIT")) return "start_limit";
  if (message.includes("EXAM_SUBMIT_LIMIT")) return "submit_limit";
  return "rpc_failed";
}

export function parseSelection(raw: unknown): PracticeSelectionSnapshot {
  if (!raw || typeof raw !== "object") return null;
  const selection = raw as Record<string, unknown>;
  return {
    optionId: String(selection.optionId ?? ""),
    label: String(selection.label ?? ""),
    text: String(selection.text ?? ""),
  };
}

export function parseFeedback(raw: unknown): PracticeFeedback | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  return {
    isCorrect: row.isCorrect === true,
    correctOptionId: row.correctOptionId ? String(row.correctOptionId) : null,
    correctLabel: row.correctLabel ? String(row.correctLabel) : null,
    explanation: row.explanation === null || row.explanation === undefined ? null : String(row.explanation),
  };
}

export function parseCheckResult(raw: unknown) {
  const row = (raw ?? {}) as Record<string, unknown>;
  return {
    attemptQuestionId: String(row.attemptQuestionId ?? ""),
    selection: parseSelection(row.selection),
    feedback: parseFeedback(row.feedback),
    checkedAt: row.checkedAt ? String(row.checkedAt) : null,
    alreadyChecked: row.alreadyChecked === true,
  };
}

export function parsePracticeSession(raw: unknown): PracticeSessionPayload {
  const data = raw as Record<string, unknown>;
  const setup = data.practiceSetup as Record<string, unknown> | null;
  return {
    attemptId: String(data.attemptId),
    subjectId: String(data.subjectId),
    mode: data.mode === "mock" ? "mock" : "practice",
    status: data.status as PracticeSessionPayload["status"],
    startedAt: String(data.startedAt),
    expiresAt: data.expiresAt ? String(data.expiresAt) : null,
    serverNow: data.serverNow ? String(data.serverNow) : null,
    submittedAt: data.submittedAt ? String(data.submittedAt) : null,
    practiceSetup: setup
      ? {
          topicId: setup.topicId ? String(setup.topicId) : null,
          requestedCount: Number(setup.requestedCount) || 0,
          actualCount: Number(setup.actualCount) || 0,
          availableCount: Number(setup.availableCount) || 0,
          untimed: Boolean(setup.untimed),
          questionType: "objective",
          feedbackMode: setup.feedbackMode === "instant" ? "instant" : setup.feedbackMode === "end" ? "end" : "check",
          difficulty: (["mixed", "easy", "standard", "challenging"] as const).find((value) => value === setup.difficulty),
          durationMinutes: setup.durationMinutes == null ? null : Number(setup.durationMinutes),
          sourceYearCount: Number(setup.sourceYearCount) || 0,
        }
      : null,
    objectiveScore: typeof data.objectiveScore === "number" ? data.objectiveScore : null,
    maximumScore: typeof data.maximumScore === "number" ? data.maximumScore : null,
    percentage: typeof data.percentage === "number" ? data.percentage : null,
    questions: Array.isArray(data.questions)
      ? data.questions.map((item) => {
          const row = item as Record<string, unknown>;
          const question = row.question as Record<string, unknown>;
          const options = Array.isArray(question.options) ? question.options : [];
          const selection = row.selection as Record<string, unknown> | null;
          return {
            attemptQuestionId: String(row.attemptQuestionId),
            displayOrder: Number(row.displayOrder) || 0,
            question: {
              questionId: String(question.questionId),
              version: Number(question.version) || 1,
              questionType: "objective" as const,
              questionText: String(question.questionText ?? ""),
              topicId: question.topicId ? String(question.topicId) : null,
              topicName: question.topicId && question.topicName ? String(question.topicName) : null,
              sourceNumber: question.sourceNumber == null ? null : Number(question.sourceNumber),
              options: options.map((opt) => {
                const o = opt as Record<string, unknown>;
                return {
                  id: String(o.id),
                  label: String(o.label ?? ""),
                  text: String(o.text ?? ""),
                  displayOrder: Number(o.displayOrder) || 0,
                };
              }),
            },
            selection: selection
              ? {
                  optionId: String(selection.optionId ?? ""),
                  label: String(selection.label ?? ""),
                  text: String(selection.text ?? ""),
                }
              : null,
            selectionRevision: Number(row.selectionRevision) || 0,
            answeredAt: row.answeredAt ? String(row.answeredAt) : null,
            checkedAt: row.checkedAt ? String(row.checkedAt) : null,
            contentChanged: row.contentChanged === true,
            feedback: parseFeedback(row.feedback),
          };
        })
      : [],
    review: Array.isArray(data.review)
      ? data.review.map((item) => {
          const row = item as Record<string, unknown>;
          const question = row.question as Record<string, unknown>;
          const options = Array.isArray(question.options) ? question.options : [];
          const selection = row.selection as Record<string, unknown> | null;
          const explanation = row.explanation;
          return {
            attemptQuestionId: String(row.attemptQuestionId),
            displayOrder: Number(row.displayOrder) || 0,
            question: {
              questionId: String(question.questionId),
              version: Number(question.version) || 1,
              questionType: "objective" as const,
              questionText: String(question.questionText ?? ""),
              topicId: question.topicId ? String(question.topicId) : null,
              topicName: question.topicId && question.topicName ? String(question.topicName) : null,
              sourceNumber: question.sourceNumber == null ? null : Number(question.sourceNumber),
              options: options.map((opt) => {
                const o = opt as Record<string, unknown>;
                return {
                  id: String(o.id),
                  label: String(o.label ?? ""),
                  text: String(o.text ?? ""),
                  displayOrder: Number(o.displayOrder) || 0,
                };
              }),
            },
            selection: selection
              ? {
                  optionId: String(selection.optionId ?? ""),
                  label: String(selection.label ?? ""),
                  text: String(selection.text ?? ""),
                }
              : null,
            isCorrect: typeof row.isCorrect === "boolean" ? row.isCorrect : null,
            marksAwarded: typeof row.marksAwarded === "number" ? row.marksAwarded : null,
            correctOptionId: row.correctOptionId ? String(row.correctOptionId) : null,
            correctLabel: row.correctLabel ? String(row.correctLabel) : null,
            explanation:
              explanation === null || explanation === undefined ? null : String(explanation),
            contentChanged: row.contentChanged === true,
          };
        })
      : undefined,
    counts: data.counts
      ? {
          correct: Number((data.counts as Record<string, unknown>).correct) || 0,
          incorrect: Number((data.counts as Record<string, unknown>).incorrect) || 0,
          unanswered: Number((data.counts as Record<string, unknown>).unanswered) || 0,
        }
      : undefined,
  };
}
