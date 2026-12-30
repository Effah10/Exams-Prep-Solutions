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

/** Repeats a failed save with a growing delay until stopped. The browser "online"
 * event does not fire when only the server or gateway was unavailable. */
export function startSaveRetry(retry: () => void, first = 3000, longest = 60000) {
  let delay = first;
  let timer: ReturnType<typeof setTimeout>;
  const next = () => {
    timer = setTimeout(() => {
      delay = Math.min(delay * 2, longest);
      next();
      retry();
    }, delay);
  };
  next();
  return () => clearTimeout(timer);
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
