"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  capPointsToMaximum,
  extractPrintedMarks,
  resolveMarksSource,
  type PaperAnswerReviewRow,
} from "@/lib/content/paper-answers-review";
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
      "question_id, source_number, marks, questions(id, question_type, question_text, model_answer, updated_at, theory_marking_points(point_text, marks, display_order))",
    )
    .eq("paper_id", paperId)
    .order("display_order");
  if (error) return { error: "loadFailed" };

  const rows: PaperAnswerReviewRow[] = [];
  for (const member of data ?? []) {
    const question = Array.isArray(member.questions) ? member.questions[0] : member.questions;
    if (!question || question.question_type !== "theory") continue;
    const points = (question.theory_marking_points ?? [])
      .slice()
      .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
      .map((point) => ({
        text: String(point.point_text ?? ""),
        marks: Number(point.marks) || 0,
      }))
      .filter((point) => point.text.trim() && point.marks > 0);
    const paperMarks = member.marks == null ? null : Number(member.marks);
    const printedMarks = extractPrintedMarks(question.question_text ?? "");
    const modelAnswer = String(question.model_answer ?? "");
    rows.push({
      questionId: String(member.question_id),
      sourceNumber: member.source_number == null ? null : Number(member.source_number),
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
        staffEditedPoints: points.length > 0 && Boolean(modelAnswer.trim()),
      }),
      hasStaffModelAnswer: Boolean(modelAnswer.trim()),
      hasStaffPoints: points.length > 0,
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
}): Promise<{ ok: true; updatedAt: string } | { error: "permission" | "invalid" | "conflict" | "saveFailed" | "protected" }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !isUuid(input.questionId)) return { error: "invalid" };
  const modelAnswer = input.modelAnswer.trim();
  const points = input.points
    .map((point) => ({ text: point.text.trim(), marks: Number(point.marks) }))
    .filter((point) => point.text && Number.isFinite(point.marks) && point.marks > 0);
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

  const maximum =
    membership?.marks != null
      ? Number(membership.marks)
      : extractPrintedMarks(String(question.question_text ?? ""));
  const capped = capPointsToMaximum(points, maximum);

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
      marking_points: capped.map((point, index) => ({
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
