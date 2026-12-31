type MarkedQuestion = { attemptQuestionId: string };

/**
 * Questions from a progress reply that may replace what the marker sees.
 * A reply read before the latest save is stale, and an answer still being edited keeps the marker's text.
 */
export function progressQuestionsToApply<T extends MarkedQuestion>(input: {
  questions: T[];
  replyRevision: number | null;
  currentRevision: number;
  editing: ReadonlySet<string>;
}): T[] {
  if ((input.replyRevision ?? 0) < input.currentRevision) return [];
  return input.questions.filter((question) => !input.editing.has(question.attemptQuestionId));
}
