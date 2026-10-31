"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TheoryAutoException = {
  jobId: string;
  attemptId: string;
  attemptQuestionId: string | null;
  questionId: string | null;
  status: string;
  reason: string | null;
  studentName: string | null;
  subjectName: string | null;
  paperTitle: string | null;
  paperYear: number | null;
  questionPreview: string | null;
};

export async function loadTheoryAutoExceptions(): Promise<TheoryAutoException[]> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return [];
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_theory_auto_exceptions", { p_limit: 20 });
    if (error || !Array.isArray(data)) return [];

    const base = data.flatMap((item): Array<{
      jobId: string;
      attemptId: string;
      attemptQuestionId: string | null;
      status: string;
      reason: string | null;
    }> => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      if (typeof row.jobId !== "string" || typeof row.attemptId !== "string" || typeof row.status !== "string") return [];
      return [{
        jobId: row.jobId,
        attemptId: row.attemptId,
        attemptQuestionId: typeof row.attemptQuestionId === "string" ? row.attemptQuestionId : null,
        status: row.status,
        reason: typeof row.reason === "string" ? row.reason : null,
      }];
    });
    if (base.length === 0) return [];

    const attemptIds = [...new Set(base.map((item) => item.attemptId))];
    const attemptQuestionIds = [...new Set(base.map((item) => item.attemptQuestionId).filter((id): id is string => Boolean(id)))];

    const [{ data: attempts }, { data: answerRows }] = await Promise.all([
      supabase
        .from("exam_attempts")
        .select("id, paper_snapshot, profiles:student_id(full_name), subjects:subject_id(name)")
        .in("id", attemptIds),
      attemptQuestionIds.length
        ? supabase
            .from("attempt_questions")
            .select("id, question_id, question_snapshot")
            .in("id", attemptQuestionIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    ]);

    const attemptById = new Map((attempts ?? []).map((row) => [String(row.id).toLowerCase(), row] as const));
    const answerById = new Map((answerRows ?? []).map((row) => [String(row.id).toLowerCase(), row] as const));

    return base.map((item) => {
      const attempt = attemptById.get(item.attemptId.toLowerCase());
      const answer = item.attemptQuestionId ? answerById.get(item.attemptQuestionId.toLowerCase()) : null;
      const profile = attempt && typeof attempt === "object"
        ? (Array.isArray(attempt.profiles) ? attempt.profiles[0] : attempt.profiles)
        : null;
      const subject = attempt && typeof attempt === "object"
        ? (Array.isArray(attempt.subjects) ? attempt.subjects[0] : attempt.subjects)
        : null;
      const paper = attempt && typeof attempt.paper_snapshot === "object" && attempt.paper_snapshot
        ? (attempt.paper_snapshot as Record<string, unknown>)
        : null;
      const snapshot = answer && typeof answer.question_snapshot === "object" && answer.question_snapshot
        ? (answer.question_snapshot as Record<string, unknown>)
        : null;
      const questionText =
        (typeof snapshot?.prompt === "string" && snapshot.prompt)
        || (typeof snapshot?.questionText === "string" && snapshot.questionText)
        || (typeof snapshot?.text === "string" && snapshot.text)
        || null;
      return {
        ...item,
        questionId: answer?.question_id ? String(answer.question_id) : null,
        studentName: profile && typeof profile === "object" && "full_name" in profile
          ? String(profile.full_name ?? "") || null
          : null,
        subjectName: subject && typeof subject === "object" && "name" in subject
          ? String(subject.name ?? "") || null
          : null,
        paperTitle: typeof paper?.title === "string" ? paper.title : null,
        paperYear: typeof paper?.year === "number" ? paper.year : paper?.year != null ? Number(paper.year) : null,
        questionPreview: questionText,
      };
    });
  } catch {
    return [];
  }
}

export async function authoriseTheoryAutoRedispatch(jobId: string) {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false as const };
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return { ok: false as const };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_authorise_theory_auto_redispatch", { p_job_id: jobId });
  if (error) return { ok: false as const };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true as const };
}
