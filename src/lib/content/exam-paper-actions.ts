"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  applySectionImageToQuestionText,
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
  type ExamPaperPublishBlocker,
  type ExamPaperStatusState,
} from "@/lib/content/exam-paper-rules";
import { findUnresolvedAnswerShapedGroups } from "@/lib/content/theory-guide-repair";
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

function formatPublishReasonCode(code: string): string {
  switch (code) {
    case "year": return "Missing exam year";
    case "paper_type": return "Missing paper type";
    case "duration_minutes": return "Missing duration";
    case "expected_question_count": return "Missing expected question count";
    case "question_selection_rule": return "Missing question selection rule";
    case "no_questions": return "Paper has no questions";
    case "display_order_gaps": return "Question order has gaps";
    case "question_count_mismatch": return "Question count does not match expected count";
    case "ineligible_questions": return "One or more questions are incomplete";
    case "missing_model_answer": return "Missing approved model answer";
    case "missing_marking_points": return "Missing approved marking points";
    case "answer_unconfirmed": return "Theory answer is not approved yet";
    case "unresolved_warnings": return "Has unresolved import warnings";
    case "needs_review": return "Needs review";
    case "unusable_prompt": return "Prompt is empty or unusable";
    case "ambiguous_prompt_structure":
      return "Question structure may reveal answers — classify the listed entries first";
    case "missing_correct_option":
    case "correct_option": return "Missing single correct objective option";
    case "too_few_options":
    case "option_count": return "Objective question needs at least 2 options";
    case "missing_explanation": return "Missing explanation";
    case "subject_mismatch": return "Question belongs to a different subject";
    case "question_type":
    case "type_mismatch": return "Question type does not match paper type";
    case "inactive_subject": return "Subject is inactive";
    case "inactive_topic": return "Topic is inactive";
    case "not_deliverable": return "Theory question has no deliverable prompt or parts";
    case "archived":
    case "archived_question": return "Question is archived";
    default: return code.replace(/_/g, " ");
  }
}

async function diagnosePaperPublishBlockers(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  paperId: string,
  rpcMessage?: string,
): Promise<{ detail?: string; blockers: ExamPaperPublishBlocker[] }> {
  const blockers: ExamPaperPublishBlocker[] = [];
  const { data: pubData } = await supabase.rpc("admin_exam_paper_publication_check", { p_paper_id: paperId });
  const check = (pubData ?? {}) as {
    missingDetails?: string[];
    paperIssues?: string[];
    problems?: Array<{
      questionId?: string;
      displayOrder?: number;
      sourceNumber?: number | null;
      reasons?: string[];
    }>;
  };
  for (const field of check.missingDetails ?? []) {
    blockers.push({
      reason: formatPublishReasonCode(field),
      href: `${papersHome()}/${paperId}?tab=details&edit=1`,
    });
  }
  for (const issue of check.paperIssues ?? []) {
    if (issue === "confirm_questions") continue;
    blockers.push({
      reason: formatPublishReasonCode(issue),
      href: `${papersHome()}/${paperId}?tab=questions`,
    });
  }
  const theoryReasons = new Set(["missing_model_answer", "missing_marking_points", "answer_unconfirmed"]);
  for (const problem of check.problems ?? []) {
    const qId = typeof problem.questionId === "string" ? problem.questionId : undefined;
    const label =
      problem.sourceNumber != null
        ? `Q${problem.sourceNumber}`
        : problem.displayOrder != null
          ? `Position ${problem.displayOrder}`
          : "Question";
    const rawReasons = problem.reasons ?? [];
    const reasons = rawReasons.map(formatPublishReasonCode).join(", ") || "Incomplete question";
    const isTheoryIssue = rawReasons.some(
      (r) => theoryReasons.has(r) || r === "ambiguous_prompt_structure",
    );
    blockers.push({
      reason: `${label}: ${reasons}`,
      questionId: qId,
      questionLabel: label,
      href: isTheoryIssue
        ? `${papersHome()}/${paperId}?tab=questions&memberFilter=attention#paper-answers-review`
        : qId
          ? `${adminRoutes.questions}/${qId}`
          : `${papersHome()}/${paperId}?tab=questions&memberFilter=attention#paper-questions`,
    });
  }

  // Same structural rule as the review panel: answer-shaped children under a capped list
  // parent can reveal marking points — block publish until staff classifies the group.
  const theoryProblemIds = new Set(
    (check.problems ?? [])
      .filter((p) => (p.reasons ?? []).includes("ambiguous_prompt_structure"))
      .map((p) => p.questionId)
      .filter((id): id is string => typeof id === "string"),
  );
  const { data: memberRows } = await supabase
    .from("exam_paper_questions")
    .select("question_id, source_number, display_order, questions!inner(id, question_type, question_text, model_answer)")
    .eq("paper_id", paperId);
  for (const member of memberRows ?? []) {
    const q = member.questions as {
      id?: string;
      question_type?: string;
      question_text?: string;
      model_answer?: string;
    } | null;
    if (!q || q.question_type !== "theory" || !q.id || theoryProblemIds.has(q.id)) continue;
    const { data: partRows } = await supabase
      .from("theory_question_parts")
      .select("stable_key, source_label, prompt")
      .eq("question_id", q.id);
    const parts = (partRows ?? []).map((p) => ({
      key: String(p.stable_key ?? p.source_label ?? "").replace(/\//g, "."),
      label: p.source_label ? String(p.source_label) : null,
      prompt: String(p.prompt ?? ""),
      marks: null as number | null,
    }));
    const groups = findUnresolvedAnswerShapedGroups({
      parts,
      modelAnswer: String(q.model_answer ?? ""),
      questionText: String(q.question_text ?? ""),
    });
    if (groups.length === 0) continue;
    const label =
      member.source_number != null
        ? `Q${member.source_number}`
        : member.display_order != null
          ? `Position ${member.display_order}`
          : "Question";
    const first = groups[0];
    const parentLabel = first.parentKey
      .split(".")
      .map((s) => `(${s})`)
      .join("");
    blockers.push({
      reason: `${label}${parentLabel}: ${first.entryKeys.length} entries to classify before publishing`,
      questionId: q.id,
      questionLabel: `${label}${parentLabel}`,
      href: `${papersHome()}/${paperId}?tab=questions&memberFilter=attention#paper-answers-review`,
    });
  }

  if (!blockers.length && rpcMessage) {
    blockers.push({
      reason: rpcMessage.replace(/^PAPER_NOT_READY:?\s*/i, "").trim() || "Paper failed readiness check",
      href: `${papersHome()}/${paperId}?tab=questions&memberFilter=attention#paper-questions`,
    });
  }
  return {
    detail: blockers.map((b) => b.reason).slice(0, 3).join("; ") || undefined,
    blockers,
  };
}

export async function setExamPaperStatusAction(previous: ExamPaperStatusState, formData: FormData): Promise<ExamPaperStatusState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const id = formData.get("id");
  const status = formData.get("status");
  const fromList = formData.get("fromList") === "true";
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
    if (error.message.includes("PAPER_NOT_READY") || error.code === "23514") {
      const diag = status === "published" ? await diagnosePaperPublishBlockers(supabase, id, error.message) : { blockers: [] };
      return { error: "notReady", detail: diag.detail, blockers: diag.blockers, attempt };
    }
    if (error.code === "P0002") return { error: "notFound", attempt };
    return { error: "statusFailed", detail: error.message, attempt };
  }
  if (status === "published") {
    const result = (data ?? {}) as { ok?: boolean; reason?: string };
    if (!result.ok) {
      refresh(id);
      if (result.reason === "already_published") {
        if (fromList) return { published: true, attempt };
        redirect(`${papersHome()}/${id}?${paperQuery(formData, "published")}`);
      }
      const diag = await diagnosePaperPublishBlockers(supabase, id, result.reason);
      return { error: "notPublishable", detail: diag.detail, blockers: diag.blockers, attempt };
    }
  }
  refresh(id);
  if (fromList) return { published: status === "published", attempt };
  const notice = status === "published" ? "published" : status === "archived" ? "archived" : String(formData.get("fromStatus")) === "published" ? "withdrawn" : "restored";
  redirect(`${papersHome()}/${id}?${paperQuery(formData, notice)}`);
}

export type BulkExamPaperPublishResult = {
  id: string;
  title: string;
  status: "draft" | "published" | "archived";
  outcome: "published" | "already_published" | "skipped_archived" | "blocked";
  detail?: string;
  blockers?: ExamPaperPublishBlocker[];
};

/** Bulk publish selected draft papers using the exact same permissions & readiness checks as single publication. */
export async function bulkPublishExamPapersAction(input: {
  paperIds: string[];
  titles?: Record<string, string>;
  fromStatuses?: Record<string, "draft" | "published" | "archived">;
}): Promise<{ ok: true; results: BulkExamPaperPublishResult[] } | { ok: false; error: "permission" | "invalid" }> {
  if (!Array.isArray(input.paperIds) || input.paperIds.length === 0) return { ok: false, error: "invalid" };
  const ids = [...new Set(input.paperIds.filter((id) => isUuid(id)))];
  if (!ids.length) return { ok: false, error: "invalid" };

  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };

  const { data: currentPapers } = await supabase
    .from("exam_papers")
    .select("id, status, title")
    .in("id", ids);
  const currentById = new Map<string, { status: "draft" | "published" | "archived"; title: string | null }>(
    (currentPapers ?? []).map((row) => [
      String(row.id),
      { status: row.status as "draft" | "published" | "archived", title: row.title ? String(row.title) : null },
    ]),
  );

  const results: BulkExamPaperPublishResult[] = [];
  for (const id of ids) {
    const dbRow = currentById.get(id);
    const title = input.titles?.[id] ?? dbRow?.title ?? id;
    const fromStatus = dbRow?.status ?? input.fromStatuses?.[id] ?? "draft";
    if (fromStatus === "archived") {
      results.push({ id, title, status: "archived", outcome: "skipped_archived" });
      continue;
    }
    if (fromStatus === "published") {
      results.push({ id, title, status: "published", outcome: "already_published" });
      continue;
    }
    const { data, error } = await supabase.rpc("admin_publish_exam_paper", {
      p_paper_id: id,
      p_confirm_questions: true,
    });
    if (error) {
      const diag = await diagnosePaperPublishBlockers(supabase, id, error.message);
      results.push({
        id,
        title,
        status: "draft",
        outcome: "blocked",
        detail: diag.detail ?? error.message,
        blockers: diag.blockers,
      });
      continue;
    }
    const rpcResult = (data ?? {}) as { ok?: boolean; reason?: string };
    if (!rpcResult.ok) {
      if (rpcResult.reason === "already_published") {
        results.push({ id, title, status: "published", outcome: "already_published" });
        continue;
      }
      const diag = await diagnosePaperPublishBlockers(supabase, id, rpcResult.reason);
      results.push({
        id,
        title,
        status: "draft",
        outcome: "blocked",
        detail: diag.detail,
        blockers: diag.blockers,
      });
      continue;
    }
    results.push({ id, title, status: "published", outcome: "published" });
    refresh(id);
  }
  refresh();
  return { ok: true, results };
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
  | {
      error:
        | "permission"
        | "invalid"
        | "fileTooLarge"
        | "extractFailed"
        | "loadPaperFailed";
      detail?: string;
    }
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
  if (extracted.status !== "ok") return { error: "extractFailed", detail: extracted.message };

  // Read-only preview: never writes to the database.
  const { data, error } = await supabase
    .from("exam_paper_questions")
    .select("question_id, display_order, source_number, questions(id, question_type, question_text, status)")
    .eq("paper_id", paperId)
    .order("display_order", { ascending: true });
  if (error || !data) {
    return { error: "loadPaperFailed", detail: error?.message };
  }

  const existing = data.flatMap((row) => {
    const q = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!q || typeof q !== "object") return [];
    const rec = q as { id?: unknown; question_type?: unknown; question_text?: unknown; status?: unknown };
    return [
      {
        questionId: String(rec.id ?? row.question_id),
        questionType: (rec.question_type === "theory" ? "theory" : "objective") as "objective" | "theory",
        sourceNumber: row.source_number == null ? null : Number(row.source_number),
        displayOrder: Number(row.display_order),
        questionText: String(rec.question_text ?? ""),
        status: typeof rec.status === "string" ? rec.status : "draft",
      },
    ];
  });

  const preview = buildPaperStructureRecoveryPreview(extracted.result, existing);
  return { ok: true, preview };
}

export type StructureRecoveryApplyResult =
  | {
      error: "permission" | "invalid" | "loadPaperFailed" | "saveFailed" | "partialSaveFailed";
      detail?: string;
      updated?: number;
      failed?: number;
    }
  | { ok: true; updated: number; unchanged: number };

export async function applyPaperStructureRecoveryAction(
  paperId: string,
  updates: { questionId: string; proposedText: string }[],
): Promise<StructureRecoveryApplyResult> {
  if (!isUuid(paperId) || !Array.isArray(updates) || updates.length === 0) return { error: "invalid" };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" };

  const { data: members, error: memberError } = await supabase
    .from("exam_paper_questions")
    .select("question_id, questions(id, status, question_text)")
    .eq("paper_id", paperId);
  if (memberError || !members) {
    return { error: "loadPaperFailed", detail: memberError?.message };
  }

  const allowedDrafts = new Map<string, string>();
  for (const row of members) {
    const q = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!q || typeof q !== "object") continue;
    const rec = q as { id?: unknown; status?: unknown; question_text?: unknown };
    if (rec.status !== "draft") continue;
    allowedDrafts.set(String(rec.id ?? row.question_id), String(rec.question_text ?? "").trim());
  }

  let updated = 0;
  let unchanged = 0;
  let failed = 0;
  let firstError: string | undefined;

  for (const item of updates) {
    const proposed = item.proposedText?.trim() ?? "";
    if (!isUuid(item.questionId) || !proposed) continue;
    const existingText = allowedDrafts.get(item.questionId);
    if (existingText === undefined) continue;
    if (existingText === proposed) {
      unchanged += 1;
      continue;
    }
    const { error } = await supabase
      .from("questions")
      .update({ question_text: proposed })
      .eq("id", item.questionId)
      .eq("status", "draft");
    if (error) {
      failed += 1;
      if (!firstError) firstError = error.message;
    } else {
      updated += 1;
    }
  }

  if (failed > 0 && updated === 0) {
    return { error: "saveFailed", detail: firstError, updated: 0, failed };
  }
  refresh(paperId);
  if (failed > 0) {
    return { error: "partialSaveFailed", detail: firstError, updated, failed };
  }
  return { ok: true, updated, unchanged };
}

export async function attachSectionImageToPaperQuestionsAction(input: {
  paperId: string;
  questionIds: string[];
  imageMarkdown: string;
  placement?: "above" | "below";
}): Promise<
  | { error: "permission" | "invalid" | "loadPaperFailed" | "saveFailed"; detail?: string }
  | { ok: true; updated: number; unchanged: number }
> {
  if (
    !isUuid(input.paperId) ||
    !Array.isArray(input.questionIds) ||
    input.questionIds.length === 0 ||
    !/^!\[[^\]]*\]\(eps-asset:[^)\s]+\)$/.test(input.imageMarkdown.trim())
  ) {
    return { error: "invalid" };
  }
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" };

  const { data: members, error: memberError } = await supabase
    .from("exam_paper_questions")
    .select("question_id, questions(id, status, question_text)")
    .eq("paper_id", input.paperId);
  if (memberError || !members) {
    return { error: "loadPaperFailed", detail: memberError?.message };
  }

  const allowedDrafts = new Map<string, string>();
  for (const row of members) {
    const q = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!q || typeof q !== "object") continue;
    const rec = q as { id?: unknown; status?: unknown; question_text?: unknown };
    if (rec.status !== "draft") continue;
    allowedDrafts.set(String(rec.id ?? row.question_id), String(rec.question_text ?? ""));
  }

  const placement = input.placement === "below" ? "below" : "above";
  let updated = 0;
  let unchanged = 0;
  for (const questionId of input.questionIds) {
    if (!isUuid(questionId)) continue;
    const current = allowedDrafts.get(questionId);
    if (current === undefined) continue;
    const next = applySectionImageToQuestionText(current, input.imageMarkdown, placement);
    if (next === current.trim()) {
      unchanged += 1;
      continue;
    }
    const { error } = await supabase
      .from("questions")
      .update({ question_text: next })
      .eq("id", questionId)
      .eq("status", "draft");
    if (error) return { error: "saveFailed", detail: error.message };
    updated += 1;
  }

  refresh(input.paperId);
  return { ok: true, updated, unchanged };
}
