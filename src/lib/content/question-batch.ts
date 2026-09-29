import {
  emptyQuestionDraft,
  validateQuestion,
  type QuestionDraft,
  type QuestionError,
  type QuestionFieldErrors,
  type QuestionIntent,
  type QuestionKind,
  type QuestionTopicOption,
} from "./question-rules.ts";

/** Details chosen once for every entry in the batch. */
export type BatchShared = Pick<QuestionDraft, "questionType" | "subjectId" | "topicId" | "difficulty" | "year" | "source">;

export type BatchEntry = {
  key: string;
  /** Content fields; the shared fields are applied by `entryDraft`. */
  draft: QuestionDraft;
  /** Set once the server has stored the entry, so later saves update it instead of creating another. */
  id?: string;
  savedAs?: "draft" | "published";
  /** Content changed after the last successful save. */
  changed: boolean;
  run: "idle" | "saving" | "saved" | "failed" | "skipped";
  error?: QuestionError;
  fieldErrors?: QuestionFieldErrors;
  selected: boolean;
};

/** Empty: nothing typed yet. Incomplete: cannot be saved even as a draft. */
export type BatchReadiness = "empty" | "incomplete" | "draftOnly" | "publishReady";

export const BATCH_MAX_ENTRIES = 30;

export function sharedFrom(draft: QuestionDraft): BatchShared {
  const { questionType, subjectId, topicId, difficulty, year, source } = draft;
  return { questionType, subjectId, topicId, difficulty, year, source };
}

export function newBatchEntry(key: string, type: QuestionKind): BatchEntry {
  return { key, draft: emptyQuestionDraft(type), changed: false, run: "idle", selected: false };
}

export function entryDraft(entry: BatchEntry, shared: BatchShared): QuestionDraft {
  return { ...entry.draft, ...shared, id: entry.id };
}

export function isEntryEmpty(entry: BatchEntry, type: QuestionKind): boolean {
  const d = entry.draft;
  if (d.questionText.trim()) return false;
  if (type === "objective") return !d.options.some((option) => option.trim()) && d.correctIndex < 0 && !d.explanation.trim();
  return !d.modelAnswer.trim() && !d.points.some((point) => point.text.trim());
}

/** Field errors for saving `entry` with `intent`, including a topic that does not belong to the subject. */
export function entryErrors(entry: BatchEntry, shared: BatchShared, topics: QuestionTopicOption[], intent: QuestionIntent): QuestionFieldErrors {
  const checked = validateQuestion(entryDraft(entry, shared), intent);
  const errors: QuestionFieldErrors = checked.ok ? {} : { ...checked.fieldErrors };
  if (shared.topicId && !errors.topicId && !errors.subjectId && !topics.some((topic) => topic.id === shared.topicId && topic.subjectId === shared.subjectId)) {
    errors.topicId = "topicMismatch";
  }
  return errors;
}

export function entryReadiness(entry: BatchEntry, shared: BatchShared, topics: QuestionTopicOption[]): BatchReadiness {
  if (isEntryEmpty(entry, shared.questionType)) return "empty";
  if (Object.keys(entryErrors(entry, shared, topics, "draft")).length) return "incomplete";
  return Object.keys(entryErrors(entry, shared, topics, "publish")).length ? "draftOnly" : "publishReady";
}

/** Whether a stored entry still needs sending: never saved, changed since, or not yet published when publishing. */
function needsSave(entry: BatchEntry, intent: QuestionIntent): boolean {
  if (entry.savedAs === "published") return false;
  if (!entry.id) return true;
  return entry.changed || intent === "publish";
}

export type BatchPlan = { save: string[]; skipped: { key: string; reason: "incomplete" | "notReady" }[] };

/**
 * Drafts: every non-empty entry that still needs saving; incomplete ones are reported, not sent.
 * Publish: only the selected entries, and only when each passes the publishing checks.
 */
export function planBatch(entries: BatchEntry[], shared: BatchShared, topics: QuestionTopicOption[], intent: QuestionIntent): BatchPlan {
  const plan: BatchPlan = { save: [], skipped: [] };
  for (const entry of entries) {
    if (intent === "publish" && !entry.selected) continue;
    if (!needsSave(entry, intent)) continue;
    const readiness = entryReadiness(entry, shared, topics);
    if (readiness === "empty") continue;
    if (readiness === "incomplete") plan.skipped.push({ key: entry.key, reason: "incomplete" });
    else if (intent === "publish" && readiness !== "publishReady") plan.skipped.push({ key: entry.key, reason: "notReady" });
    else plan.save.push(entry.key);
  }
  return plan;
}

/** Shared details can no longer change once any entry exists on the server. */
export function sharedLocked(entries: BatchEntry[]): boolean {
  return entries.some((entry) => Boolean(entry.id));
}
