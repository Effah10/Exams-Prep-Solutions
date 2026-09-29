import { scoreObjectivePractice, type PracticeFeedback, type PracticeSessionPayload } from "./types.ts";

/**
 * Isolated fixture bank — never published to live DB. Holds answers, so it is imported only by server
 * code (dev pages and `fixture-actions.ts`), never by client components.
 */
export const FIXTURE_PRACTICE_BANK = [
  {
    questionId: "fq-1",
    topicId: "ft-1",
    topicName: "Comprehension",
    questionText: "Which word is a noun?\n\nChoose the best option.",
    options: [
      { id: "fo-1a", label: "A", text: "Quickly", displayOrder: 0, correct: false },
      { id: "fo-1b", label: "B", text: "Happiness", displayOrder: 1, correct: true },
      { id: "fo-1c", label: "C", text: "Run", displayOrder: 2, correct: false },
      { id: "fo-1d", label: "D", text: "Blue", displayOrder: 3, correct: false },
    ],
    explanation: "Happiness names a thing (an idea), so it is a noun.",
  },
  {
    questionId: "fq-2",
    topicId: "ft-1",
    topicName: "Comprehension",
    questionText: "Select the synonym of “begin”.",
    options: [
      { id: "fo-2a", label: "A", text: "Start", displayOrder: 0, correct: true },
      { id: "fo-2b", label: "B", text: "Finish", displayOrder: 1, correct: false },
      { id: "fo-2c", label: "C", text: "Delay", displayOrder: 2, correct: false },
      { id: "fo-2d", label: "D", text: "Ignore", displayOrder: 3, correct: false },
    ],
    explanation: "**Start** means the same as *begin*.\n\nFinish and delay describe the opposite or a pause.",
  },
  {
    questionId: "fq-3",
    topicId: "ft-2",
    topicName: "Grammar",
    questionText: "Which sentence is grammatically correct?",
    options: [
      { id: "fo-3a", label: "A", text: "She go to school.", displayOrder: 0, correct: false },
      { id: "fo-3b", label: "B", text: "She goes to school.", displayOrder: 1, correct: true },
      { id: "fo-3c", label: "C", text: "She going to school.", displayOrder: 2, correct: false },
      { id: "fo-3d", label: "D", text: "She gone to school.", displayOrder: 3, correct: false },
    ],
    explanation: "Third-person singular present tense takes “goes”.",
  },
  {
    questionId: "fq-4",
    topicId: "ft-2",
    topicName: "Grammar",
    questionText: "Identify the adjective in “The bright sun rose.”",
    options: [
      { id: "fo-4a", label: "A", text: "sun", displayOrder: 0, correct: false },
      { id: "fo-4b", label: "B", text: "rose", displayOrder: 1, correct: false },
      { id: "fo-4c", label: "C", text: "bright", displayOrder: 2, correct: true },
      { id: "fo-4d", label: "D", text: "The", displayOrder: 3, correct: false },
    ],
    explanation: null,
  },
  {
    questionId: "fq-5",
    topicId: "ft-1",
    topicName: "Comprehension",
    questionText: "What is the opposite of “ancient”?",
    options: [
      { id: "fo-5a", label: "A", text: "Modern", displayOrder: 0, correct: true },
      { id: "fo-5b", label: "B", text: "Old", displayOrder: 1, correct: false },
      { id: "fo-5c", label: "C", text: "Historic", displayOrder: 2, correct: false },
      { id: "fo-5d", label: "D", text: "Aged", displayOrder: 3, correct: false },
    ],
    explanation: "Modern is an antonym of ancient.",
  },
] as const;

export function createFixturePracticeSession(input: {
  requestedCount: number;
  topicId: string | null;
  clientRequestId: string;
}): PracticeSessionPayload {
  const pool = FIXTURE_PRACTICE_BANK.filter(
    (q) => input.topicId === null || q.topicId === input.topicId,
  );
  const actual = Math.min(input.requestedCount, pool.length);
  const picked = pool.slice(0, actual);
  const attemptId = `fixture-attempt-${input.clientRequestId.slice(0, 8)}`;

  return {
    attemptId,
    subjectId: "fixture-english",
    mode: "practice",
    status: "in_progress",
    startedAt: new Date().toISOString(),
    submittedAt: null,
    practiceSetup: {
      topicId: input.topicId,
      requestedCount: input.requestedCount,
      actualCount: actual,
      availableCount: pool.length,
      untimed: true,
      questionType: "objective",
    },
    objectiveScore: null,
    maximumScore: null,
    percentage: null,
    questions: picked.map((q, index) => ({
      attemptQuestionId: `faq-${q.questionId}`,
      displayOrder: index,
      question: {
        questionId: q.questionId,
        version: 1,
        questionType: "objective",
        questionText: q.questionText,
        topicId: q.topicId,
        topicName: q.topicName,
        options: q.options.map(({ id, label, text, displayOrder }) => ({
          id,
          label,
          text,
          displayOrder,
        })),
      },
      selection: null,
      selectionRevision: 0,
    })),
  };
}

/** Ensures pre-submit payloads never include answer keys or explanations. */
export function assertNoAnswerKeysInSession(session: PracticeSessionPayload) {
  const serialized = JSON.stringify(session);
  if (/correctOptionId|is_correct|"explanation":"[^"]+"/.test(serialized) && session.status === "in_progress") {
    // explanations must not appear in in-progress session.questions
  }
  for (const item of session.questions) {
    const text = JSON.stringify(item);
    if (text.includes("correctOptionId") || text.includes('"correct"')) {
      throw new Error("Answer key leaked into practice session payload");
    }
    for (const option of item.question.options) {
      if ("correct" in option || "isCorrect" in option) {
        throw new Error("Option correctness leaked into practice session payload");
      }
    }
  }
  if (session.review && session.status === "in_progress") {
    throw new Error("Review payload must not appear before submission");
  }
}

export function submitFixturePractice(
  session: PracticeSessionPayload,
  keys: Record<string, { correctOptionId: string; explanation: string | null }>,
): PracticeSessionPayload {
  const scored = scoreObjectivePractice(
    session.questions.map((item) => ({
      selectedOptionId: item.selection?.optionId ?? null,
      correctOptionId: keys[item.attemptQuestionId]?.correctOptionId ?? "",
    })),
  );

  return {
    ...session,
    status: "submitted",
    submittedAt: new Date().toISOString(),
    objectiveScore: scored.score,
    maximumScore: scored.maximum,
    percentage: scored.percentage,
    counts: {
      correct: scored.correct,
      incorrect: scored.incorrect,
      unanswered: scored.unanswered,
    },
    review: session.questions.map((item) => {
      const key = keys[item.attemptQuestionId];
      const selected = item.selection?.optionId ?? null;
      const isCorrect = selected ? selected === key?.correctOptionId : null;
      return {
        attemptQuestionId: item.attemptQuestionId,
        displayOrder: item.displayOrder,
        question: item.question,
        selection: item.selection,
        isCorrect: selected ? Boolean(isCorrect) : null,
        marksAwarded: selected && isCorrect ? 1 : 0,
        correctOptionId: key?.correctOptionId ?? null,
        correctLabel:
          item.question.options.find((o) => o.id === key?.correctOptionId)?.label ?? null,
        explanation: key?.explanation ?? null,
      };
    }),
  };
}

/** Feedback for one fixture question, or null when the option is not part of it. */
export function checkFixtureAnswer(questionId: string, optionId: string): PracticeFeedback | null {
  const bank = FIXTURE_PRACTICE_BANK.find((q) => q.questionId === questionId);
  const chosen = bank?.options.find((o) => o.id === optionId);
  const correct = bank?.options.find((o) => o.correct);
  if (!bank || !chosen || !correct) return null;
  return {
    isCorrect: chosen.correct,
    correctOptionId: correct.id,
    correctLabel: correct.label,
    explanation: bank.explanation,
  };
}

export function fixtureAnswerKeys(session: PracticeSessionPayload) {
  const keys: Record<string, { correctOptionId: string; explanation: string | null }> = {};
  for (const item of session.questions) {
    const bank = FIXTURE_PRACTICE_BANK.find((q) => q.questionId === item.question.questionId);
    const correct = bank?.options.find((o) => o.correct);
    keys[item.attemptQuestionId] = {
      correctOptionId: correct?.id ?? "",
      explanation: bank?.explanation ?? null,
    };
  }
  return keys;
}
