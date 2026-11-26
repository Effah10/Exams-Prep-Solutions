"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  detectDiagramFlag,
  draftAnswerAndMarks,
  extractPrintedMarks,
  meaningfulPoints,
  resolveMarksSource,
  suggestionBlocksToText,
  validatePointsAgainstScheme,
  type AnswerSource,
  type PaperAnswerReviewRow,
  type SuggestionApproval,
} from "@/lib/content/paper-answers-review";
import { detectCreditCapFromStem } from "@/lib/content/marking-scheme";
import { isUuid } from "@/lib/content/question-rules";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function plainPreview(text: string, max = 160) {
  const plain = text.replace(/\s+/g, " ").trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

export async function listPaperAnswerReviewsAction(
  paperId: string,
): Promise<{ ok: true; rows: PaperAnswerReviewRow[] } | { error: "permission" | "invalid" | "loadFailed" }> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(paperId)) return { error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("exam_paper_questions")
    .select(
      "question_id, source_number, display_order, marks, questions(id, question_type, question_text, model_answer, updated_at, theory_marking_points(point_text, marks, display_order))",
    )
    .eq("paper_id", paperId)
    .order("display_order");
  if (error) return { error: "loadFailed" };

  const theoryMembers = (data ?? []).filter((member) => {
    const question = Array.isArray(member.questions) ? member.questions[0] : member.questions;
    return question?.question_type === "theory";
  });
  const theoryIds = theoryMembers.map((member) => String(member.question_id));

  const suggestionByQuestion = new Map<
    string,
    { text: string; approval: SuggestionApproval; provenance: string }
  >();
  if (theoryIds.length) {
    const { data: suggestions } = await supabase
      .from("theory_suggested_solutions")
      .select("question_id, working_content, approval_status, provenance, part_id")
      .in("question_id", theoryIds);
    for (const row of suggestions ?? []) {
      if (row.part_id != null) continue;
      const text = suggestionBlocksToText(row.working_content);
      if (!text) continue;
      const questionId = String(row.question_id);
      if (suggestionByQuestion.has(questionId)) continue;
      suggestionByQuestion.set(questionId, {
        text,
        approval: row.approval_status === "approved" ? "approved" : "unapproved",
        provenance: String(row.provenance ?? "extracted_suggestion"),
      });
    }
  }

  const rows: PaperAnswerReviewRow[] = [];
  let paperPosition = 0;
  for (const member of data ?? []) {
    paperPosition += 1;
    const question = Array.isArray(member.questions) ? member.questions[0] : member.questions;
    if (!question || question.question_type !== "theory") continue;
    const staffPoints = meaningfulPoints(
      (question.theory_marking_points ?? [])
        .slice()
        .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
        .map((point) => ({
          text: String(point.point_text ?? ""),
          marks: Number(point.marks) || 0,
        })),
    );
    const paperMarks = member.marks == null ? null : Number(member.marks);
    const printedMarks = extractPrintedMarks(question.question_text ?? "");
    const staffAnswer = String(question.model_answer ?? "").trim();
    const imported = suggestionByQuestion.get(String(member.question_id));
    const importedSuggestion = imported?.text ?? "";
    const hasStaffModelAnswer = Boolean(staffAnswer);
    const hasStaffPoints = staffPoints.length > 0;
    const modelAnswer = hasStaffModelAnswer ? staffAnswer : importedSuggestion;
    const answerSource: AnswerSource = hasStaffModelAnswer ? "staff" : importedSuggestion ? "imported" : "none";
    const points = staffPoints;
    const studentMaximum = printedMarks ?? paperMarks;
    const creditCap = detectCreditCapFromStem(String(question.question_text ?? ""), 1, studentMaximum);
    const marksValidation =
      points.length || modelAnswer
        ? validatePointsAgainstScheme(points, studentMaximum, creditCap)
        : null;
    rows.push({
      questionId: String(member.question_id),
      sourceNumber: member.source_number == null ? null : Number(member.source_number),
      displayOrder: Number(member.display_order) || paperPosition,
      paperPosition,
      promptSnippet: plainPreview(question.question_text ?? ""),
      questionText: String(question.question_text ?? ""),
      modelAnswer,
      points,
      paperMarks,
      printedMarks,
      marksSource: resolveMarksSource({
        paperMarks,
        printedMarks,
        points,
        staffEditedPoints: hasStaffPoints && hasStaffModelAnswer,
      }),
      answerSource,
      suggestionApproval: imported?.approval ?? null,
      hasImportedSuggestion: Boolean(importedSuggestion),
      importedSuggestion,
      hasStaffModelAnswer,
      hasStaffPoints,
      studentMaximum,
      creditCap,
      marksValidation,
      diagramFlag: detectDiagramFlag(String(question.question_text ?? "")),
      updatedAt: String(question.updated_at ?? ""),
    });
  }
  return { ok: true, rows };
}

export async function approvePaperTheoryAnswerAction(input: {
  paperId: string;
  questionId: string;
  modelAnswer: string;
  points: { text: string; marks: number }[];
  expectedUpdatedAt: string;
}): Promise<
  | { ok: true; updatedAt: string }
  | { error: "permission" | "invalid" | "conflict" | "saveFailed" | "protected" | "marksMismatch" }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !isUuid(input.questionId)) return { error: "invalid" };
  const modelAnswer = input.modelAnswer.trim();
  const points = meaningfulPoints(input.points);
  if (!modelAnswer || !points.length) return { error: "invalid" };

  const supabase = await createSupabaseServerClient();
  const { data: membership } = await supabase
    .from("exam_paper_questions")
    .select("marks, questions(id, status, question_type, question_text, subject_id, topic_id, difficulty, year, source, explanation, model_answer, updated_at)")
    .eq("paper_id", input.paperId)
    .eq("question_id", input.questionId)
    .maybeSingle();
  const question = membership
    ? Array.isArray(membership.questions)
      ? membership.questions[0]
      : membership.questions
    : null;
  if (!question || question.question_type !== "theory") return { error: "invalid" };
  if (question.status === "archived") return { error: "protected" };
  if (String(question.updated_at) !== input.expectedUpdatedAt) return { error: "conflict" };
  if (question.status !== "draft" && question.status !== "published") return { error: "protected" };

  const printed = extractPrintedMarks(String(question.question_text ?? ""));
  const maximum =
    membership?.marks != null ? Number(membership.marks) : printed;
  const creditCap = detectCreditCapFromStem(String(question.question_text ?? ""), 1, maximum);
  const validation = validatePointsAgainstScheme(points, maximum, creditCap);
  if (validation.mismatch) return { error: "marksMismatch" };

  const { data, error } = await supabase.rpc("admin_save_question", {
    payload: {
      id: input.questionId,
      question_type: "theory",
      subject_id: question.subject_id,
      topic_id: question.topic_id,
      difficulty: question.difficulty,
      year: question.year,
      source: question.source,
      question_text: question.question_text,
      explanation: question.explanation,
      model_answer: modelAnswer,
      status: question.status === "published" ? "published" : "draft",
      marking_points: points.map((point, index) => ({
        point_text: point.text,
        marks: point.marks,
        display_order: index + 1,
      })),
    },
  });
  if (error) {
    if (error.message?.includes("IMPORT_QUESTION_PROTECTED") || error.message?.includes("QUESTION_PROTECTED")) {
      return { error: "protected" };
    }
    if (error.message?.includes("CONFLICT") || error.code === "P0001") return { error: "conflict" };
    return { error: "saveFailed" };
  }

  const { data: refreshed } = await supabase.from("questions").select("updated_at").eq("id", input.questionId).maybeSingle();
  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  revalidatePath(`${adminRoutes.questions}/${input.questionId}`);
  revalidatePath(adminRoutes.questions, "layout");
  return { ok: true, updatedAt: refreshed?.updated_at ? String(refreshed.updated_at) : data ? String(data) : new Date().toISOString() };
}

/** Suggest editable answer + marks for one incomplete theory question (not approved until staff confirms). */
export async function suggestPaperAnswerAndMarksAction(input: {
  paperId: string;
  questionId: string;
}): Promise<
  | {
      ok: true;
      modelAnswer: string;
      points: { text: string; marks: number }[];
      answerSource: AnswerSource;
      diagramFlag: "ok" | "unreadable" | null;
      creditCap: number | null;
      studentMaximum: number | null;
    }
  | { error: "permission" | "invalid" | "loadFailed" | "unreadableDiagram" }
> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !isUuid(input.questionId)) return { error: "invalid" };

  const listed = await listPaperAnswerReviewsAction(input.paperId);
  if ("error" in listed) return { error: listed.error === "permission" ? "permission" : "loadFailed" };
  const row = listed.rows.find((item) => item.questionId === input.questionId);
  if (!row) return { error: "invalid" };

  const draft = draftAnswerAndMarks({
    questionText: row.questionText,
    importedSuggestion: row.importedSuggestion,
    existingAnswer: row.hasStaffModelAnswer ? row.modelAnswer : "",
    existingPoints: row.hasStaffPoints ? row.points : [],
    maximum: row.studentMaximum,
  });
  if (draft.diagramFlag === "unreadable" && !draft.modelAnswer.trim()) {
    return { error: "unreadableDiagram" };
  }
  return {
    ok: true,
    modelAnswer: draft.modelAnswer,
    points: draft.points,
    answerSource: draft.answerSource,
    diagramFlag: draft.diagramFlag,
    creditCap: draft.creditCap,
    studentMaximum: row.studentMaximum,
  };
}

/** Prepare drafts for every incomplete theory question on the paper. Staff must still approve each one. */
export async function prepareMissingPaperAnswersAction(
  paperId: string,
): Promise<
  | { ok: true; prepared: number; flaggedUnreadable: number; drafts: Array<{ questionId: string; modelAnswer: string; points: { text: string; marks: number }[] }> }
  | { error: "permission" | "invalid" | "loadFailed" }
> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(paperId)) return { error: "invalid" };
  const listed = await listPaperAnswerReviewsAction(paperId);
  if ("error" in listed) return { error: listed.error === "permission" ? "permission" : "loadFailed" };

  const drafts: Array<{ questionId: string; modelAnswer: string; points: { text: string; marks: number }[] }> = [];
  let flaggedUnreadable = 0;
  for (const row of listed.rows) {
    if (row.hasStaffModelAnswer && row.hasStaffPoints) continue;
    const draft = draftAnswerAndMarks({
      questionText: row.questionText,
      importedSuggestion: row.importedSuggestion,
      existingAnswer: row.hasStaffModelAnswer ? row.modelAnswer : "",
      existingPoints: row.hasStaffPoints ? row.points : [],
      maximum: row.studentMaximum,
    });
    if (draft.diagramFlag === "unreadable" && !draft.modelAnswer.trim()) {
      flaggedUnreadable += 1;
      continue;
    }
    if (!draft.modelAnswer.trim() && !draft.points.length) continue;
    drafts.push({ questionId: row.questionId, modelAnswer: draft.modelAnswer, points: draft.points });
  }
  return { ok: true, prepared: drafts.length, flaggedUnreadable, drafts };
}
