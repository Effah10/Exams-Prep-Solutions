import type { StoreWrite } from "./manage-flows.ts";
import {
  isUuid,
  questionPayload,
  readQuestionForm,
  validateQuestion,
  type QuestionDraft,
  type QuestionError,
  type QuestionFormState,
  type QuestionIntent,
  type QuestionKind,
  type QuestionNotice,
  type QuestionPayload,
  type QuestionState,
} from "./question-rules.ts";

export type QuestionRef = { id: string; status: QuestionState; questionType: QuestionKind };

export type QuestionAuditEntry = {
  action: "create_question" | "update_question" | "publish_question" | "archive_question" | "draft_question";
  entityType: "questions";
  entityId: string;
  metadata: Record<string, unknown>;
};

/**
 * Persistence for the question flows. Runs as the signed-in admin, so the database's policies and
 * the `admin_save_question` permission checks apply to every call. Reads throw when they fail.
 */
export interface QuestionStore {
  questionRef(id: string): Promise<QuestionRef | null>;
  /** The subject a topic belongs to, or null when the topic does not exist or is not visible. */
  topicSubject(topicId: string): Promise<string | null>;
  /** Atomic save of the question and its options or marking points. */
  save(payload: QuestionPayload): Promise<StoreWrite>;
  /**
   * A question with the same topic, type and text created in the last few minutes, if any. Lets a
   * retried "save entry" request (whose first response was lost) return the question it already
   * created instead of creating a second copy.
   */
  recentDuplicate(payload: QuestionPayload): Promise<{ id: string; status: QuestionState } | null>;
  /** Changes status only while the question is still in `from`, so a stale page cannot overwrite a newer change. */
  setStatus(id: string, from: QuestionState, to: QuestionState): Promise<StoreWrite>;
  audit(entry: QuestionAuditEntry): Promise<void>;
}

export type QuestionPermissions = { edit: boolean; publish: boolean };

export type SaveQuestionResult =
  | { ok: true; id: string; notice: QuestionNotice; status: "draft" | "published"; alreadySaved?: boolean }
  | { ok: false; state: QuestionFormState };

export type QuestionStatusResult = { ok: true; id: string; notice: QuestionNotice } | { ok: false; error: QuestionError };

async function safeAudit(store: QuestionStore, entry: QuestionAuditEntry) {
  try {
    await store.audit(entry);
  } catch {
    console.error("question audit entry could not be written", { action: entry.action, entityId: entry.entityId });
  }
}

function writeError(reason: Exclude<StoreWrite, { ok: true }>["reason"], publishing: boolean): QuestionError {
  if (reason === "permission") return publishing ? "publishPermission" : "permission";
  if (reason === "notFound") return "notFound";
  return "saveFailed";
}

export async function saveQuestionFlow(store: QuestionStore, formData: FormData, permissions: QuestionPermissions): Promise<SaveQuestionResult> {
  const { draft, intent } = readQuestionForm(formData);
  return saveQuestionDraftFlow(store, draft, intent, permissions);
}

/**
 * Same checks as the editor form, for drafts sent as data ("Save and add another", batch entries).
 * With `retrySafe`, a new question that matches one created moments ago returns that question
 * (`alreadySaved`) instead of creating a copy.
 */
export async function saveQuestionDraftFlow(
  store: QuestionStore,
  draft: QuestionDraft,
  intent: QuestionIntent,
  permissions: QuestionPermissions,
  options: { retrySafe?: boolean } = {},
): Promise<SaveQuestionResult> {
  const fail = (error: QuestionError, fieldErrors?: QuestionFormState["fieldErrors"]): SaveQuestionResult => ({
    ok: false,
    state: { error, fieldErrors, intent },
  });

  if (!permissions.edit) return fail("permission");

  let existing: QuestionRef | null = null;
  if (draft.id !== undefined) {
    if (!isUuid(draft.id)) return fail("notFound");
    existing = await store.questionRef(draft.id);
    if (!existing) return fail("notFound");
    if (existing.status === "archived") return fail("archived");
    if (existing.questionType !== draft.questionType) return fail("typeLocked");
  }

  const publishing = intent === "publish";
  if ((publishing || existing?.status === "published") && !permissions.publish) return fail("publishPermission");

  const checked = validateQuestion(draft, intent);
  const fieldErrors = checked.ok ? {} : { ...checked.fieldErrors };
  if (isUuid(draft.topicId) && isUuid(draft.subjectId) && !fieldErrors.topicId) {
    const topicSubject = await store.topicSubject(draft.topicId);
    if (topicSubject !== draft.subjectId) fieldErrors.topicId = topicSubject ? "topicMismatch" : "topicRequired";
  }
  if (!checked.ok || Object.keys(fieldErrors).length) return fail("invalid", fieldErrors);

  const status = publishing ? "published" : "draft";
  const payload = questionPayload(existing?.id ?? null, checked.question, status);
  if (!existing && options.retrySafe) {
    const duplicate = await store.recentDuplicate(payload);
    if (duplicate) {
      const savedStatus = duplicate.status === "published" ? "published" : "draft";
      return { ok: true, id: duplicate.id, status: savedStatus, notice: savedStatus === "published" ? "questionPublished" : "questionCreated", alreadySaved: true };
    }
  }
  const written = await store.save(payload);
  if (!written.ok) return fail(writeError(written.reason, publishing || existing?.status === "published"));

  const previous = existing?.status ?? null;
  await safeAudit(store, {
    action: existing ? "update_question" : "create_question",
    entityType: "questions",
    entityId: written.id,
    metadata: { status, previous_status: previous, question_type: draft.questionType },
  });
  if (status === "published" && previous !== "published") {
    await safeAudit(store, {
      action: "publish_question",
      entityType: "questions",
      entityId: written.id,
      metadata: { status, previous_status: previous },
    });
  }

  const notice: QuestionNotice =
    status === "published" ? (previous === "published" ? "questionUpdatedLive" : "questionPublished") : existing ? "questionSaved" : "questionCreated";
  return { ok: true, id: written.id, notice, status };
}

/**
 * Archive, restore to draft, or unpublish. Publishing always goes through the editor so the full
 * content is validated first. Changing a published question needs the publishing permission.
 */
export async function questionStatusFlow(store: QuestionStore, formData: FormData, permissions: QuestionPermissions): Promise<QuestionStatusResult> {
  const id = formData.get("id");
  const target = formData.get("status");
  if (!isUuid(id) || (target !== "draft" && target !== "archived")) return { ok: false, error: "invalid" };
  if (!permissions.edit) return { ok: false, error: "permission" };

  const existing = await store.questionRef(id);
  if (!existing) return { ok: false, error: "notFound" };
  if (existing.status === target) return { ok: false, error: "statusFailed" };
  if (existing.status === "published" && !permissions.publish) return { ok: false, error: "publishPermission" };

  const written = await store.setStatus(id, existing.status, target);
  if (!written.ok) return { ok: false, error: written.reason === "permission" ? "permission" : "statusFailed" };

  await safeAudit(store, {
    action: target === "archived" ? "archive_question" : "draft_question",
    entityType: "questions",
    entityId: id,
    metadata: { status: target, previous_status: existing.status },
  });

  const notice: QuestionNotice = target === "archived" ? "questionArchived" : existing.status === "published" ? "questionUnpublished" : "questionRestored";
  return { ok: true, id, notice };
}
