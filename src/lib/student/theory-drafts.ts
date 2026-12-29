export type TheoryDraft = { questionId: string; nodeKey: string; text: string; revision: number };

const key = (attemptId: string) => "eps:theory-drafts:" + attemptId;

export function readTheoryDrafts(attemptId: string): TheoryDraft[] {
  try {
    const drafts: unknown = JSON.parse(sessionStorage.getItem(key(attemptId)) ?? "[]");
    if (!Array.isArray(drafts)) return [];
    return drafts.filter((d): d is TheoryDraft =>
      d && typeof d.questionId === "string" && typeof d.nodeKey === "string" &&
      typeof d.text === "string" && d.text.length <= 20000 &&
      Number.isSafeInteger(d.revision) && d.revision > 0);
  } catch {
    return [];
  }
}

export function writeTheoryDrafts(attemptId: string, drafts: Iterable<TheoryDraft>) {
  try {
    const rows = Array.from(drafts);
    if (rows.length) sessionStorage.setItem(key(attemptId), JSON.stringify(rows));
    else sessionStorage.removeItem(key(attemptId));
  } catch {
    // Autosave still works if browser storage is unavailable.
  }
}

export function restoreTheoryDrafts<T extends { attemptQuestionId: string; responses?: Record<string, { text: string; revision: number }> }>(
  questions: T[], drafts: TheoryDraft[], accept: (question: T, key: string) => boolean,
) {
  const pending = new Map<string, TheoryDraft>();
  const restored = questions.map(question => {
    const responses = {...question.responses};
    for (const draft of drafts) {
      if (draft.questionId !== question.attemptQuestionId || !accept(question, draft.nodeKey)) continue;
      if ((responses[draft.nodeKey]?.revision ?? 0) >= draft.revision) continue;
      pending.set(draft.questionId + ":" + draft.nodeKey, draft);
      responses[draft.nodeKey] = {text:draft.text,revision:draft.revision};
    }
    return {...question,responses};
  });
  return {questions:restored,pending};
}
