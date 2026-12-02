"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  buildPaperStructureRecoveryPreview,
  type StructureRecoveryPreview,
} from "@/lib/content/exam-paper-structure-recovery";
import { extractPaperDocx, MAX_DOCX_BYTES } from "@/lib/import/docx";
import {
  examPaperPayload,
  readExamPaperForm,
  sanitizeExamPaperReturnQuery,
  validateExamPaper,
  type ExamPaperDeleteState,
  type ExamPaperFormState,
  type ExamPaperMembershipState,
  type ExamPaperStatusState,
} from "@/lib/content/exam-paper-rules";
import { isUuid } from "@/lib/content/question-rules";
import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function harness() {
  return isImportHarnessActive();
}

/** Where a paper lives. The isolated harness mounts the same views under /dev. */
function papersHome() {
  return harness() ? "/dev/import-save-harness/paper" : adminRoutes.examPapers;
}

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** The real client, or the isolated database the harness runs the same RPCs against. */
async function client(
  permission: "content.edit" | "content.publish" | "content.draftWrite",
): Promise<Client | null> {
  if (harness()) {
    const { harnessEditor } = await loadHarnessDb();
    return harnessEditor().supabase as unknown as Client;
  }
  const gate = await requireAdminPermission(permission);
  if (!gate.ok) return null;
  return createSupabaseServerClient();
}

function refresh(id?: string) {
  if (harness()) {
    revalidatePath("/dev/import-save-harness", "layout");
    if (id) revalidatePath(`${papersHome()}/${id}`);
    return;
  }
  revalidatePath(adminRoutes.examPapers, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.dashboard);
  if (id) revalidatePath(`${adminRoutes.examPapers}/${id}`);
}

function paperError(error: { code?: string; message?: string } | null): ExamPaperFormState["error"] {
  if (error?.code === "42501") return "permission";
  if (error?.message?.includes("PAPER_DUPLICATE") || error?.code === "23505") return "duplicate";
  if (error?.message?.includes("PAPER_NOT_FOUND") || error?.code === "P0002") return "notFound";
  if (error?.message?.includes("PAPER_ARCHIVED") || error?.code === "55000") return "archived";
  if (error?.message?.includes("INCOMPATIBLE") || error?.code === "23514") return "incompatible";
  if (error?.message?.includes("THEORY_SELECTION_INVALID") || error?.message?.includes("THEORY_SELECTION_RULE_UNSUPPORTED")) return "invalid";
  return "saveFailed";
}

export async function saveExamPaperAction(previous: ExamPaperFormState, formData: FormData): Promise<ExamPaperFormState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const draft = readExamPaperForm(formData);
  if (draft.id && !isUuid(draft.id)) return { error: "notFound", attempt };
  const checked = validateExamPaper(draft);
  if (!checked.ok) return { error: "invalid", fieldErrors: checked.errors, attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { data, error } = await supabase.rpc("admin_save_exam_paper", { payload: examPaperPayload(draft) });
  if (error?.message?.includes("THEORY_SELECTION_INVALID") || error?.message?.includes("THEORY_SELECTION_RULE_UNSUPPORTED")) {
    return { error: "invalid", fieldErrors: { questionSelectionRule: "selectionRuleInvalid" }, attempt };
  }
  if (error || typeof data !== "string") return { error: paperError(error), attempt };
  refresh(data);
  if (String(formData.get("intent") ?? "") === "import") {
    redirect(`${adminRoutes.questionImport}?paper=${encodeURIComponent(data)}`);
  }
  redirect(`${papersHome()}/${data}?${paperQuery(formData, draft.id ? "saved" : "created")}`);
}

function paperQuery(formData: FormData, notice: string) {
  const from = sanitizeExamPaperReturnQuery(typeof formData.get("from") === "string" ? String(formData.get("from")) : undefined);
  const params = new URLSearchParams({ notice });
  if (formData.get("tab") === "details") params.set("tab", "details");
  if (formData.get("editing") === "1") params.set("edit", "1");
  if (from) params.set("from", from);
  return params;
}

export async function setExamPaperStatusAction(previous: ExamPaperStatusState, formData: FormData): Promise<ExamPaperStatusState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const id = formData.get("id");
  const status = formData.get("status");
  if (!isUuid(id) || (status !== "draft" && status !== "published" && status !== "archived")) return { error: "invalid", attempt };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission", attempt };
  // Publishing goes through the shared service so Exam Papers and the Import Centre
  // apply one set of rules and promote the paper's eligible drafts in the same transaction.
  const { data, error } =
    status === "published"
      ? await supabase.rpc("admin_publish_exam_paper", {
          p_paper_id: id,
          p_confirm_questions: formData.get("confirmQuestions") === "true",
        })
      : await supabase.rpc("admin_set_exam_paper_status", {
          p_paper_id: id,
          p_status: status,
          p_confirm_questions: formData.get("confirmQuestions") === "true",
        });
  if (error) {
    if (error.code === "42501") return { error: "permission", attempt };
    if (error.message.includes("PAPER_NOT_READY") || error.code === "23514") return { error: "notReady", attempt };
    if (error.code === "P0002") return { error: "notFound", attempt };
    return { error: "statusFailed", attempt };
  }
  if (status === "published") {
    const result = (data ?? {}) as { ok?: boolean; reason?: string };
    if (!result.ok) {
      refresh(id);
      return { error: result.reason === "already_published" ? "statusFailed" : "notPublishable", attempt };
    }
  }
  refresh(id);
  const notice = status === "published" ? "published" : status === "archived" ? "archived" : String(formData.get("fromStatus")) === "published" ? "withdrawn" : "restored";
  redirect(`${papersHome()}/${id}?${paperQuery(formData, notice)}`);
}

export type BulkExamPaperStatusResult = {
  id: string;
  title: string;
  status: "draft" | "published" | "archived";
  outcome: "ok" | "skipped" | "failed";
  error?: "permission" | "notFound" | "notReady" | "statusFailed" | "invalid";
};

/** Bulk archive / restore using the same RPC, permissions and audit path as the single-paper action. */
export async function bulkSetExamPaperStatusAction(input: {
  paperIds: string[];
  status: "archived" | "draft";
  titles?: Record<string, string>;
  fromStatuses?: Record<string, "draft" | "published" | "archived">;
}): Promise<{ ok: true; results: BulkExamPaperStatusResult[] } | { ok: false; error: "permission" | "invalid" }> {
  if (!Array.isArray(input.paperIds) || input.paperIds.length === 0) return { ok: false, error: "invalid" };
  if (input.status !== "archived" && input.status !== "draft") return { ok: false, error: "invalid" };
  const ids = [...new Set(input.paperIds.filter((id) => isUuid(id)))];
  if (!ids.length) return { ok: false, error: "invalid" };

  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };

  const results: BulkExamPaperStatusResult[] = [];
  for (const id of ids) {
    const title = input.titles?.[id] ?? id;
    const fromStatus = input.fromStatuses?.[id] ?? "draft";
    if (input.status === "archived" && fromStatus === "archived") {
      results.push({ id, title, status: fromStatus, outcome: "skipped" });
      continue;
    }
    if (input.status === "draft" && fromStatus !== "archived") {
      results.push({ id, title, status: fromStatus, outcome: "skipped" });
      continue;
    }
    const { error } = await supabase.rpc("admin_set_exam_paper_status", {
      p_paper_id: id,
      p_status: input.status,
      p_confirm_questions: false,
    });
    if (error) {
      const mapped =
        error.code === "42501"
          ? "permission"
          : error.code === "P0002"
            ? "notFound"
            : error.message.includes("PAPER_NOT_READY") || error.code === "23514"
              ? "notReady"
              : "statusFailed";
      results.push({ id, title, status: fromStatus, outcome: "failed", error: mapped });
      continue;
    }
    results.push({ id, title, status: input.status, outcome: "ok" });
    refresh(id);
  }
  refresh();
  return { ok: true, results };
}

export async function saveExamPaperQuestionAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionId = formData.get("questionId");
  const sourceNumber = typeof formData.get("sourceNumber") === "string" ? String(formData.get("sourceNumber")).trim() : "";
  const displayOrder = typeof formData.get("displayOrder") === "string" ? String(formData.get("displayOrder")).trim() : "";
  const inRange = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 500;
  if (!isUuid(paperId) || !isUuid(questionId) || (sourceNumber !== "" && !inRange(sourceNumber)) || (displayOrder !== "" && !inRange(displayOrder))) {
    return { error: "invalid", attempt };
  }
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const payload: Record<string, unknown> = {
    paper_id: paperId,
    question_id: questionId,
    source_number: sourceNumber === "" ? null : Number(sourceNumber),
    source_label: formData.get("sourceLabel"),
  };
  if (displayOrder) payload.display_order = Number(displayOrder);
  const { error } = await supabase.rpc("admin_save_exam_paper_question", { payload });
  if (error) {
    if (error.code === "42501") return { error: "permission", attempt };
    if (error.message.includes("SUBJECT_MISMATCH")) return { error: "subjectMismatch", attempt };
    if (error.message.includes("TYPE_MISMATCH") || error.message.includes("TYPE_UNSUPPORTED")) return { error: "typeMismatch", attempt };
    if (error.message.includes("PAPER_ARCHIVED") || error.code === "55000") return { error: "archived", attempt };
    if (error.code === "23505" || error.message.includes("CONFLICT")) return { error: "conflict", attempt };
    if (error.code === "P0002") return { error: "notFound", attempt };
    return { error: "saveFailed", attempt };
  }
  refresh(paperId);
  return { attempt };
}

export async function setExamPaperMarksAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const all = formData.get("all") === "1";
  const confirm = formData.get("confirmOverwrite") === "1";
  const marksText = String(formData.get("marks") ?? "").trim();
  const questionIds = formData.getAll("questionId").filter(isUuid);
  if (!isUuid(paperId) || !/^\d{1,4}(\.\d{1,2})?$/.test(marksText)) return { error: "marksInvalid", attempt };
  const marks = Number(marksText);
  if (!(marks > 0) || marks > 9999.99) return { error: "marksInvalid", attempt };
  if (!all && questionIds.length === 0) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { data, error } = await supabase.rpc("admin_set_exam_paper_question_marks", {
    p_paper_id: paperId,
    p_question_ids: questionIds,
    p_all: all,
    p_marks: marks,
    p_confirm_overwrite: confirm,
  });
  if (error) {
    if (error.message.includes("PAPER_MARKS_INVALID")) return { error: "marksInvalid", attempt };
    if (error.message.includes("QUESTION_NOT_ON_PAPER")) return { error: "notOnPaper", attempt };
    return { error: membershipError(error), attempt };
  }
  const row = (data ?? {}) as { needsOverwrite?: boolean; existingCount?: number };
  if (row.needsOverwrite) return { error: "overwrite", existingCount: Number(row.existingCount) || 0, attempt };
  refresh(paperId);
  return { attempt };
}

export async function removeExamPaperQuestionAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionId = formData.get("questionId");
  if (!isUuid(paperId) || !isUuid(questionId)) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_remove_exam_paper_question", { p_paper_id: paperId, p_question_id: questionId });
  if (error) return { error: membershipError(error), attempt };
  refresh(paperId);
  return { attempt };
}

function membershipError(error: { code?: string; message?: string }): ExamPaperMembershipState["error"] {
  if (error.code === "42501") return "permission";
  if (error.message?.includes("SUBJECT_MISMATCH")) return "subjectMismatch";
  if (error.message?.includes("TYPE_MISMATCH") || error.message?.includes("TYPE_UNSUPPORTED")) return "typeMismatch";
  if (error.message?.includes("PAPER_ARCHIVED") || error.code === "55000") return "archived";
  if (error.code === "23505" || error.message?.includes("CONFLICT")) return "conflict";
  if (error.code === "P0002") return "notFound";
  return "saveFailed";
}

export async function addExamPaperQuestionsAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionIds = formData.getAll("questionId").filter(isUuid);
  if (!isUuid(paperId) || questionIds.length === 0) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_add_exam_paper_questions", { p_paper_id: paperId, p_question_ids: questionIds });
  if (error) return { error: membershipError(error), attempt };
  refresh(paperId);
  return { attempt };
}

export async function moveExamPaperQuestionAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionId = formData.get("questionId");
  const direction = formData.get("direction");
  if (!isUuid(paperId) || !isUuid(questionId) || (direction !== "up" && direction !== "down")) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_move_exam_paper_question", {
    p_paper_id: paperId,
    p_question_id: questionId,
    p_direction: direction,
  });
  if (error) return { error: membershipError(error), attempt };
  refresh(paperId);
  return { attempt };
}

export async function deleteExamPaperAction(previous: ExamPaperDeleteState, formData: FormData): Promise<ExamPaperDeleteState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const id = formData.get("id");
  if (!isUuid(id)) return { error: "invalid", attempt };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_delete_exam_paper", { p_paper_id: id });
  if (error) {
    if (error.code === "42501") return { error: "permission", attempt };
    if (error.message.includes("PAPER_WITHDRAW_FIRST")) return { error: "withdrawFirst", attempt };
    if (error.message.includes("PAPER_REFERENCED") || error.code === "23503") return { error: "referenced", attempt };
    if (error.message.includes("PAPER_NOT_DELETABLE")) return { error: "archived", attempt };
    if (error.code === "P0002") return { error: "notFound", attempt };
    return { error: "deleteFailed", attempt };
  }
  refresh();
  const from = sanitizeExamPaperReturnQuery(typeof formData.get("from") === "string" ? String(formData.get("from")) : undefined);
  redirect(`${adminRoutes.examPapers}?${new URLSearchParams({ notice: "deleted", ...(from ? { from } : {}) })}`);
}

export type StructureRecoveryActionResult =
  | { error: "permission" | "invalid" | "fileTooLarge" | "extractFailed" | "saveFailed" }
  | { ok: true; preview: StructureRecoveryPreview };

export async function previewPaperStructureRecoveryAction(
  formData: FormData,
): Promise<StructureRecoveryActionResult> {
  const paperId = formData.get("paperId");
  const file = formData.get("file");
  if (!isUuid(paperId) || !(file instanceof File) || file.size === 0) return { error: "invalid" };
  if (file.size > MAX_DOCX_BYTES) return { error: "fileTooLarge" };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extracted = extractPaperDocx(bytes);
  if (extracted.status !== "ok") return { error: "extractFailed" };

  const { data, error } = await supabase
    .from("exam_paper_questions")
    .select("question_id, display_order, source_number, questions(id, question_type, question_text)")
    .eq("exam_paper_id", paperId)
    .order("display_order", { ascending: true });
  if (error || !data) return { error: "saveFailed" };

  const existing = data.flatMap((row) => {
    const q = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!q || typeof q !== "object") return [];
    const rec = q as { id?: unknown; question_type?: unknown; question_text?: unknown };
    return [
      {
        questionId: String(rec.id ?? row.question_id),
        questionType: (rec.question_type === "theory" ? "theory" : "objective") as "objective" | "theory",
        sourceNumber: row.source_number == null ? null : Number(row.source_number),
        displayOrder: Number(row.display_order),
        questionText: String(rec.question_text ?? ""),
      },
    ];
  });

  const preview = buildPaperStructureRecoveryPreview(extracted.result, existing);
  return { ok: true, preview };
}

export async function applyPaperStructureRecoveryAction(
  paperId: string,
  updates: { questionId: string; proposedText: string }[],
): Promise<{ error: "permission" | "invalid" | "saveFailed" } | { ok: true; updated: number }> {
  if (!isUuid(paperId) || !Array.isArray(updates) || updates.length === 0) return { error: "invalid" };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" };

  const { data: members, error: memberError } = await supabase
    .from("exam_paper_questions")
    .select("question_id")
    .eq("exam_paper_id", paperId);
  if (memberError || !members) return { error: "saveFailed" };
  const allowedIds = new Set(members.map((m) => String(m.question_id)));

  let updated = 0;
  for (const item of updates) {
    if (!isUuid(item.questionId) || !allowedIds.has(item.questionId) || !item.proposedText.trim()) continue;
    const { error } = await supabase
      .from("questions")
      .update({ question_text: item.proposedText.trim() })
      .eq("id", item.questionId);
    if (!error) updated += 1;
  }

  refresh(paperId);
  return { ok: true, updated };
}
