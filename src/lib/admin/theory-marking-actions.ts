"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdminPermission } from "@/lib/admin/access";
import {
  THEORY_COMMENT_MAX,
  mapTheoryMarkingError,
  parseIssues,
  type AssessmentIssue,
  type TheoryMarkingError,
} from "@/lib/admin/theory-marking";
import { adminRoutes } from "@/lib/constants/routes";
import { pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type SaveTheoryMarksResult = { ok: true; revision: number; changed: boolean } | { ok: false; error: TheoryMarkingError };
export type FinaliseTheoryResult =
  | { ok: true; changed: boolean; awardedTotal: number; maximumTotal: number; percentage: number }
  | { ok: false; error: TheoryMarkingError; issues: AssessmentIssue[] };

const saveInput = z.object({
  attemptId: z.string().uuid(),
  attemptQuestionId: z.string().uuid(),
  marks: z.record(z.string().max(80), z.number().finite().nullable()),
  comment: z.string().max(THEORY_COMMENT_MAX + 200),
  revision: z.number().int().min(0),
});

const finaliseInput = z.object({ attemptId: z.string().uuid(), revision: z.number().int().min(0) });

export async function saveTheoryMarksAction(input: z.input<typeof saveInput>): Promise<SaveTheoryMarksResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = saveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const value = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_save_theory_assessment_question", {
    p_attempt_id: value.attemptId,
    p_attempt_question_id: value.attemptQuestionId,
    p_marks: value.marks,
    p_comment: value.comment,
    p_expected_revision: value.revision,
  });
  if (error) return { ok: false, error: mapTheoryMarkingError(error.message) };
  const row = (data ?? {}) as { revision?: unknown; changed?: unknown };
  return { ok: true, revision: Number(row.revision) || 0, changed: row.changed === true };
}

export async function finaliseTheoryAssessmentAction(input: z.input<typeof finaliseInput>): Promise<FinaliseTheoryResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden", issues: [] };
  const parsed = finaliseInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", issues: [] };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_finalise_theory_assessment", {
    p_attempt_id: parsed.data.attemptId,
    p_expected_revision: parsed.data.revision,
  });
  if (error) return { ok: false, error: mapTheoryMarkingError(error.message), issues: parseIssues(error.details) };
  const row = (data ?? {}) as Record<string, unknown>;
  revalidatePath(adminRoutes.theoryMarking);
  revalidatePath(`${adminRoutes.theoryMarking}/${parsed.data.attemptId}`);
  revalidatePath("/student/progress");
  revalidatePath(pastPaperResultsHref(parsed.data.attemptId));
  return {
    ok: true,
    changed: row.changed === true,
    awardedTotal: Number(row.awardedTotal) || 0,
    maximumTotal: Number(row.maximumTotal) || 0,
    percentage: Number(row.percentage) || 0,
  };
}
