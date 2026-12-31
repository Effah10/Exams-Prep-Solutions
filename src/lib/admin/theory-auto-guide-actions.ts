"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdminPermission } from "@/lib/admin/access";
import { parseTheoryAutoGuide, type TheoryAutoGuideView } from "@/lib/admin/theory-auto-guide";
import { adminRoutes } from "@/lib/constants/routes";
import { validateAutoGuide } from "@/lib/ai/theory-assessment/auto-guide";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TheoryAutoGuideError = "stale" | "invalid" | "forbidden" | "unsupported" | "unavailable" | "not_found";
export type TheoryAutoGuideResult =
  | { ok: true; guideRevision: string; questionRevision: string; markingMode?: string }
  | { ok: false; error: TheoryAutoGuideError };

export type TheoryAutoBulkItem = {
  questionId?: string;
  attemptQuestionId?: string;
  ok: boolean;
  skipped: boolean;
  reason?: string;
  revision?: string;
  jobId?: string;
  markingMode?: string;
};

export type TheoryAutoBulkResult =
  | { ok: true; results: TheoryAutoBulkItem[] }
  | { ok: false; error: TheoryAutoGuideError };

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const approveInput = z.object({
  questionId: z.string().uuid(),
  maximum: z.number().positive(),
  partialCreditRules: z.string().trim().max(2000),
  units: z.string().trim().max(80).nullable(),
  roundingRule: z.string().trim().max(200).nullable(),
  expectedQuestionRevision: revision,
  expectedGuideRevision: revision.nullable(),
  criteria: z.array(z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/),
    partKey: z.string().max(80),
    text: z.string().trim().min(1).max(2000),
    marks: z.number().positive(),
    alternatives: z.array(z.string().trim().min(1).max(500)).max(20),
  })).min(1).max(40),
});

const enableFromBankInput = z.object({
  questionId: z.string().uuid(),
  expectedQuestionRevision: revision,
  customPartialCreditRules: z.string().trim().max(2000).nullable().optional(),
  units: z.string().trim().max(80).nullable().optional(),
  roundingRule: z.string().trim().max(200).nullable().optional(),
});

function mapError(error: { message?: string; code?: string }): TheoryAutoGuideError {
  const message = error.message ?? "";
  if (message.includes("AUTO_MARK_STALE")) return "stale";
  if (message.includes("AUTO_MARK_FORBIDDEN") || error.code === "42501") return "forbidden";
  if (message.includes("AUTO_MARK_UNSUPPORTED")) return "unsupported";
  if (message.includes("AUTO_MARK_NOT_FOUND") || error.code === "P0002" || error.code === "PGRST202") return message.includes("AUTO_MARK_NOT_FOUND") ? "not_found" : "unavailable";
  if (message.includes("AUTO_MARK_GUIDE_INVALID")) return "invalid";
  return "unavailable";
}

function parseBulkResults(data: unknown): TheoryAutoBulkItem[] {
  const row = data && typeof data === "object" ? (data as { results?: unknown }) : null;
  if (!row || !Array.isArray(row.results)) return [];
  return row.results.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    return [{
      questionId: typeof entry.questionId === "string" ? entry.questionId : undefined,
      attemptQuestionId: typeof entry.attemptQuestionId === "string" ? entry.attemptQuestionId : undefined,
      ok: entry.ok === true,
      skipped: entry.skipped === true,
      reason: typeof entry.reason === "string" ? entry.reason : undefined,
      revision: typeof entry.revision === "string" ? entry.revision : undefined,
      jobId: typeof entry.jobId === "string" ? entry.jobId : undefined,
      markingMode: typeof entry.markingMode === "string" ? entry.markingMode : undefined,
    }];
  });
}

export async function loadTheoryAutoGuideAction(questionId: string): Promise<{ ok: true; guide: TheoryAutoGuideView } | { ok: false; error: TheoryAutoGuideError }> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  if (!z.string().uuid().safeParse(questionId).success) return { ok: false, error: "not_found" };
  const supabase = await createSupabaseServerClient();
  const [{ data, error }, suggestions] = await Promise.all([
    supabase.rpc("admin_read_theory_auto_guide", { p_question_id: questionId }),
    supabase
      .from("theory_suggested_solutions")
      .select("id, part_id, stable_key, approval_status, working_content")
      .eq("question_id", questionId)
      .order("stable_key"),
  ]);
  if (error) return { ok: false, error: mapError(error) };
  const guide = parseTheoryAutoGuide({
    ...(data && typeof data === "object" ? data : {}),
    referenceReviews: suggestions.data ?? [],
  });
  return guide ? { ok: true, guide } : { ok: false, error: "unavailable" };
}

export async function loadTheoryAutoGuides(attemptId: string): Promise<Record<string, TheoryAutoGuideView> | null> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok || !z.string().uuid().safeParse(attemptId).success) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_read_theory_auto_guides", { p_attempt_id: attemptId });
    if (error || !Array.isArray(data)) return null;
    return Object.fromEntries(data.flatMap((item) => {
      const guide = parseTheoryAutoGuide(item);
      return guide?.attemptQuestionId ? [[guide.attemptQuestionId, guide]] : [];
    }));
  } catch {
    return null;
  }
}

export async function approveTheoryAutoGuideAction(input: z.input<typeof approveInput>): Promise<TheoryAutoGuideResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = approveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const checked = validateAutoGuide({ answerKind: "typed", markingMode: "criteria", ...parsed.data });
  if (!checked.ok) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_approve_theory_auto_guide", {
    p_question_id: parsed.data.questionId,
    p_answer_kind: "typed",
    p_maximum: parsed.data.maximum,
    p_criteria: parsed.data.criteria,
    p_partial_credit_rules: parsed.data.partialCreditRules || null,
    p_units: parsed.data.units,
    p_rounding_rule: parsed.data.roundingRule,
    p_expected_question_revision: parsed.data.expectedQuestionRevision,
    p_expected_guide_revision: parsed.data.expectedGuideRevision,
  });
  if (error) return { ok: false, error: mapError(error) };
  const row = (data ?? {}) as { revision?: unknown; questionRevision?: unknown };
  if (typeof row.revision !== "string" || typeof row.questionRevision !== "string") return { ok: false, error: "unavailable" };
  revalidatePath(adminRoutes.theoryMarking);
  revalidatePath(`${adminRoutes.questions}/${parsed.data.questionId}`);
  return { ok: true, guideRevision: row.revision, questionRevision: row.questionRevision, markingMode: "criteria" };
}

export async function enableTheoryAutoFromBankAction(input: z.input<typeof enableFromBankInput>): Promise<TheoryAutoGuideResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = enableFromBankInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enable_theory_auto_from_bank", {
    p_question_id: parsed.data.questionId,
    p_expected_question_revision: parsed.data.expectedQuestionRevision,
    p_custom_partial_credit_rules: parsed.data.customPartialCreditRules ?? null,
    p_units: parsed.data.units ?? null,
    p_rounding_rule: parsed.data.roundingRule ?? null,
  });
  if (error) return { ok: false, error: mapError(error) };
  const row = (data ?? {}) as { revision?: unknown; questionRevision?: unknown; markingMode?: unknown };
  if (typeof row.revision !== "string" || typeof row.questionRevision !== "string") return { ok: false, error: "unavailable" };
  revalidatePath(adminRoutes.theoryMarking);
  revalidatePath(`${adminRoutes.questions}/${parsed.data.questionId}`);
  return {
    ok: true,
    guideRevision: row.revision,
    questionRevision: row.questionRevision,
    markingMode: typeof row.markingMode === "string" ? row.markingMode : undefined,
  };
}

export async function enableTheoryAutoFromBankBulkAction(input: {
  questionIds: string[];
  customPartialCreditRules?: string | null;
  units?: string | null;
  roundingRule?: string | null;
}): Promise<TheoryAutoBulkResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(100).safeParse(input.questionIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enable_theory_auto_from_bank_bulk", {
    p_question_ids: ids.data,
    p_custom_partial_credit_rules: input.customPartialCreditRules ?? null,
    p_units: input.units ?? null,
    p_rounding_rule: input.roundingRule ?? null,
  });
  if (error) return { ok: false, error: mapError(error) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, results: parseBulkResults(data) };
}

export async function enqueueTheoryAutoBulkAction(attemptQuestionIds: string[]): Promise<TheoryAutoBulkResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(200).safeParse(attemptQuestionIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enqueue_theory_auto_bulk", {
    p_attempt_question_ids: ids.data,
  });
  if (error) return { ok: false, error: mapError(error) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, results: parseBulkResults(data) };
}

export async function enqueueTheoryAutoBulkAttemptsAction(attemptIds: string[]): Promise<TheoryAutoBulkResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(100).safeParse(attemptIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_enqueue_theory_auto_bulk_attempts", {
    p_attempt_ids: ids.data,
  });
  if (error) return { ok: false, error: mapError(error) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, results: parseBulkResults(data) };
}

export type TheoryAutoBulkPreviewRow = {
  attemptQuestionId: string;
  questionId: string;
  attemptId: string;
  eligible: boolean;
  reason: string | null;
};

/** Read-only eligibility preview for selected submissions. Does not enqueue or call a provider. */
export async function previewTheoryAutoBulkAttemptsAction(
  attemptIds: string[],
): Promise<{ ok: true; rows: TheoryAutoBulkPreviewRow[] } | { ok: false; error: TheoryAutoGuideError }> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(100).safeParse(attemptIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();

  const { data: questions, error: questionError } = await supabase
    .from("attempt_questions")
    .select("id, attempt_id, question_id, selected_for_submission, maximum_marks, exam_attempts!inner(status, practice_setup)")
    .in("attempt_id", ids.data);
  if (questionError || !questions) return { ok: false, error: "unavailable" };

  const attemptQuestionIds = questions.map((row) => String(row.id));
  const questionIds = [...new Set(questions.map((row) => String(row.question_id)))];

  const [{ data: guides }, { data: jobs }, { data: marks }, { data: assessments }] = await Promise.all([
    questionIds.length
      ? supabase
          .from("theory_auto_guides")
          .select("question_id, enabled, approved_revision, content_revision, answer_kind")
          .in("question_id", questionIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    attemptQuestionIds.length
      ? supabase
          .from("theory_auto_jobs")
          .select("attempt_question_id, guide_revision, status")
          .in("attempt_question_id", attemptQuestionIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    attemptQuestionIds.length
      ? supabase
          .from("theory_assessment_marks")
          .select("attempt_question_id, updated_by")
          .in("attempt_question_id", attemptQuestionIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    ids.data.length
      ? supabase.from("theory_assessments").select("attempt_id, status").in("attempt_id", ids.data)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);

  const guideByQuestion = new Map(
    (guides ?? []).map((row) => [String(row.question_id).toLowerCase(), row] as const),
  );
  const jobsByAnswer = new Map<string, Array<{ guide_revision: string; status: string }>>();
  for (const row of jobs ?? []) {
    const key = String(row.attempt_question_id).toLowerCase();
    const list = jobsByAnswer.get(key) ?? [];
    list.push({ guide_revision: String(row.guide_revision), status: String(row.status) });
    jobsByAnswer.set(key, list);
  }
  const manual = new Set(
    (marks ?? [])
      .filter((row) => row.updated_by != null)
      .map((row) => String(row.attempt_question_id).toLowerCase()),
  );
  const markedAttempts = new Set(
    (assessments ?? [])
      .filter((row) => row.status === "marked")
      .map((row) => String(row.attempt_id).toLowerCase()),
  );

  const rows: TheoryAutoBulkPreviewRow[] = [];
  for (const row of questions) {
    const attemptQuestionId = String(row.id).toLowerCase();
    const attemptId = String(row.attempt_id).toLowerCase();
    const questionId = String(row.question_id).toLowerCase();
    const attempt = Array.isArray(row.exam_attempts) ? row.exam_attempts[0] : row.exam_attempts;
    const status = attempt && typeof attempt === "object" && "status" in attempt ? String(attempt.status) : "";
    const questionType =
      attempt && typeof attempt === "object" && attempt.practice_setup && typeof attempt.practice_setup === "object"
        ? String((attempt.practice_setup as { questionType?: unknown }).questionType ?? "")
        : "";

    let reason: string | null = null;
    if (!["submitted", "auto_submitted"].includes(status) || questionType !== "theory") reason = "not_submitted";
    else if (!row.selected_for_submission) reason = "not_selected";
    else if (markedAttempts.has(attemptId)) reason = "already_marked";
    else if (manual.has(attemptQuestionId)) reason = "manual_draft";
    else {
      const guide = guideByQuestion.get(questionId);
      const approved =
        guide
        && guide.enabled === true
        && guide.answer_kind === "typed"
        && guide.approved_revision
        && guide.approved_revision === guide.content_revision;
      if (!approved) reason = "missing_or_unapproved_guide";
      else {
        const existing = (jobsByAnswer.get(attemptQuestionId) ?? []).find(
          (job) => job.guide_revision === String(guide.content_revision),
        );
        if (existing) {
          if (existing.status === "queued") reason = "already_queued";
          else if (existing.status === "successful") reason = "already_successful";
          else if (["leased", "dispatched", "unknown"].includes(existing.status)) reason = existing.status;
          else if (["needs_review", "confirmed_failure", "resolved_manual", "superseded"].includes(existing.status)) {
            reason = existing.status;
          }
        }
      }
    }

    rows.push({
      attemptQuestionId,
      questionId,
      attemptId,
      eligible: reason === null,
      reason,
    });
  }

  return { ok: true, rows };
}

export async function disableTheoryAutoGuideAction(questionId: string, expectedGuideRevision: string): Promise<TheoryAutoGuideResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  if (!z.string().uuid().safeParse(questionId).success || !revision.safeParse(expectedGuideRevision).success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_disable_theory_auto_guide", {
    p_question_id: questionId,
    p_expected_guide_revision: expectedGuideRevision,
  });
  if (error) return { ok: false, error: mapError(error) };
  const row = (data ?? {}) as { revision?: unknown };
  revalidatePath(adminRoutes.theoryMarking);
  revalidatePath(`${adminRoutes.questions}/${questionId}`);
  return { ok: true, guideRevision: typeof row.revision === "string" ? row.revision : expectedGuideRevision, questionRevision: "" };
}

export type MarkTheoryPaperBlocker = {
  attemptQuestionId?: string;
  questionId?: string;
  jobId?: string;
  code: string;
};

export type MarkTheoryPaperResult =
  | {
      ok: true;
      attemptId: string;
      phase: "waiting" | "marking" | "marked" | "needs_attention";
      prepared: number;
      queued: number;
      retried: number;
      waiting: number;
      marking: number;
      completed: number;
      needsAttention: number;
      blockers: MarkTheoryPaperBlocker[];
      structureMaximum: number | null;
      alreadyMarked: boolean;
    }
  | { ok: false; error: TheoryAutoGuideError };

function parseMarkPaperPhase(value: unknown): "waiting" | "marking" | "marked" | "needs_attention" {
  return value === "waiting" || value === "marking" || value === "marked" || value === "needs_attention"
    ? value
    : "needs_attention";
}

function parseMarkPaperResult(data: unknown): MarkTheoryPaperResult {
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!row || row.ok === false) return { ok: false, error: "unavailable" };
  const attemptId = typeof row.attemptId === "string" ? row.attemptId : "";
  if (!attemptId) return { ok: false, error: "unavailable" };
  const blockers = Array.isArray(row.blockers)
    ? row.blockers.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const entry = item as Record<string, unknown>;
        if (typeof entry.code !== "string") return [];
        return [{
          attemptQuestionId: typeof entry.attemptQuestionId === "string" ? entry.attemptQuestionId : undefined,
          questionId: typeof entry.questionId === "string" ? entry.questionId : undefined,
          jobId: typeof entry.jobId === "string" ? entry.jobId : undefined,
          code: entry.code,
        }];
      })
    : [];
  const structureMaximum = typeof row.structureMaximum === "number"
    ? row.structureMaximum
    : row.structureMaximum == null
      ? null
      : Number(row.structureMaximum);
  return {
    ok: true,
    attemptId,
    phase: parseMarkPaperPhase(row.phase),
    prepared: Number(row.prepared) || 0,
    queued: Number(row.queued) || 0,
    retried: Number(row.retried) || 0,
    waiting: Number(row.waiting) || 0,
    marking: Number(row.marking) || 0,
    completed: Number(row.completed) || 0,
    needsAttention: Number(row.needsAttention) || 0,
    blockers,
    structureMaximum: Number.isFinite(structureMaximum) ? structureMaximum : null,
    alreadyMarked: row.alreadyMarked === true,
  };
}

/** One-click mark paper: prepare guides, queue unfinished answers, retry eligible review. */
export async function markTheoryPaperAction(attemptId: string): Promise<MarkTheoryPaperResult> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  if (!z.string().uuid().safeParse(attemptId).success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_mark_theory_paper", { p_attempt_id: attemptId });
  if (error) return { ok: false, error: mapError(error) };
  const parsed = parseMarkPaperResult(data);
  if (parsed.ok) revalidatePath(adminRoutes.theoryMarking);
  return parsed;
}

export type MarkPaperProgressQuestion = {
  attemptQuestionId: string;
  displayOrder: number;
  jobStatus: string | null;
  reviewReason: string | null;
  awarded: number | null;
  maximum: number | null;
  marks: Record<string, number>;
  comment: string;
};

export type MarkPaperProgressIssue = {
  code: string;
  attemptQuestionId?: string;
};

export type MarkPaperProgress = {
  attemptId: string;
  phase: "waiting" | "marking" | "marked" | "needs_attention" | "daily_cap" | "finishing";
  waiting: number;
  marking: number;
  completed: number;
  needsAttention: number;
  selected: number;
  dailyCapReached: boolean;
  /** A teacher's draft holds the result until they finalise it. */
  awaitingFinalise: boolean;
  structureMaximum: number | null;
  assessment: {
    status: string;
    revision: number;
    awardedTotal: number | null;
    maximumTotal: number | null;
    percentage: number | null;
    assessedAt: string | null;
  } | null;
  questions: MarkPaperProgressQuestion[];
  issues: MarkPaperProgressIssue[];
};

function parseMarkPaperProgress(data: unknown): MarkPaperProgress | null {
  const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!row || typeof row.attemptId !== "string") return null;
  const phase =
    row.phase === "waiting" || row.phase === "marking" || row.phase === "marked"
      || row.phase === "needs_attention" || row.phase === "daily_cap" || row.phase === "finishing"
      ? row.phase
      : "needs_attention";
  const assessmentRaw = row.assessment && typeof row.assessment === "object"
    ? (row.assessment as Record<string, unknown>)
    : null;
  const questions = Array.isArray(row.questions)
    ? row.questions.flatMap((item): MarkPaperProgressQuestion[] => {
        if (!item || typeof item !== "object") return [];
        const q = item as Record<string, unknown>;
        if (typeof q.attemptQuestionId !== "string") return [];
        const marksRaw = q.marks && typeof q.marks === "object" ? (q.marks as Record<string, unknown>) : {};
        const marks: Record<string, number> = {};
        for (const [key, value] of Object.entries(marksRaw)) {
          const num = typeof value === "number" ? value : Number(value);
          if (Number.isFinite(num)) marks[key] = num;
        }
        return [{
          attemptQuestionId: q.attemptQuestionId,
          displayOrder: Number(q.displayOrder) || 0,
          jobStatus: typeof q.jobStatus === "string" ? q.jobStatus : null,
          reviewReason: typeof q.reviewReason === "string" ? q.reviewReason : null,
          awarded: q.awarded == null ? null : Number(q.awarded),
          maximum: q.maximum == null ? null : Number(q.maximum),
          marks,
          comment: typeof q.comment === "string" ? q.comment : "",
        }];
      })
    : [];
  const issues = Array.isArray(row.issues)
    ? row.issues.flatMap((item): MarkPaperProgressIssue[] => {
        if (!item || typeof item !== "object") return [];
        const entry = item as Record<string, unknown>;
        if (typeof entry.code !== "string") return [];
        return [{
          code: entry.code,
          attemptQuestionId: typeof entry.attemptQuestionId === "string" ? entry.attemptQuestionId : undefined,
        }];
      })
    : [];
  const structureMaximum = row.structureMaximum == null ? null : Number(row.structureMaximum);
  return {
    attemptId: row.attemptId,
    phase,
    waiting: Number(row.waiting) || 0,
    marking: Number(row.marking) || 0,
    completed: Number(row.completed) || 0,
    needsAttention: Number(row.needsAttention) || 0,
    selected: Number(row.selected) || 0,
    dailyCapReached: row.dailyCapReached === true,
    awaitingFinalise: row.awaitingFinalise === true,
    structureMaximum: Number.isFinite(structureMaximum) ? structureMaximum : null,
    assessment: assessmentRaw && typeof assessmentRaw.status === "string"
      ? {
          status: assessmentRaw.status,
          revision: Number(assessmentRaw.revision) || 0,
          awardedTotal: assessmentRaw.awardedTotal == null ? null : Number(assessmentRaw.awardedTotal),
          maximumTotal: assessmentRaw.maximumTotal == null ? null : Number(assessmentRaw.maximumTotal),
          percentage: assessmentRaw.percentage == null ? null : Number(assessmentRaw.percentage),
          assessedAt: typeof assessmentRaw.assessedAt === "string" ? assessmentRaw.assessedAt : null,
        }
      : null,
    questions,
    issues,
  };
}

/** Read-only Mark paper progress for polling (no enqueue side effects). */
export async function loadMarkPaperProgressAction(attemptId: string): Promise<MarkPaperProgress | null> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return null;
  if (!z.string().uuid().safeParse(attemptId).success) return null;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_theory_mark_paper_progress", { p_attempt_id: attemptId });
  if (error) return null;
  return parseMarkPaperProgress(data);
}

/**
 * Authenticated, awaited worker pass after Mark paper enqueue.
 * Requires assessments.mark. Reuses claim / dispatch / cap / duplicate protection.
 * Does not expose the cron secret.
 */
export async function processTheoryAutoNowAction(attemptId?: string): Promise<{
  ok: true;
  enabled: boolean;
  claimed: number;
  providerCalls: number;
  dailyCapHits: number;
} | { ok: false; error: TheoryAutoGuideError }> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  if (attemptId && !z.string().uuid().safeParse(attemptId).success) return { ok: false, error: "invalid" };
  const { runTheoryAutoWorker } = await import("@/lib/ai/theory-assessment/auto-server");
  const workerId = `admin-${gate.auth.user.id.replace(/-/g, "").slice(0, 12)}`;
  const result = await runTheoryAutoWorker(workerId);
  if (attemptId) revalidatePath(`${adminRoutes.theoryMarking}/${attemptId}`);
  revalidatePath(adminRoutes.theoryMarking);
  return {
    ok: true,
    enabled: result.enabled !== false,
    claimed: result.claimed,
    providerCalls: result.providerCalls,
    dailyCapHits: result.dailyCapHits ?? 0,
  };
}

/** Read-only queue snapshot for live list refresh (same shape as the page loader). */
export async function loadTheoryMarkingQueueSnapshotAction(input: {
  subjectId?: string | null;
  paperId?: string | null;
  status?: string | null;
  limit?: number;
  offset?: number;
}): Promise<unknown | null> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return null;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_theory_marking_queue_snapshot", {
    p_subject_id: input.subjectId || null,
    p_paper_id: input.paperId || null,
    p_status: input.status || null,
    p_limit: input.limit ?? 20,
    p_offset: input.offset ?? 0,
  });
  if (error) return null;
  return data;
}

/** Mark several papers from the submissions list. */
export async function markTheoryPapersAction(attemptIds: string[]): Promise<
  { ok: true; results: MarkTheoryPaperResult[] } | { ok: false; error: TheoryAutoGuideError }
> {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const ids = z.array(z.string().uuid()).min(1).max(100).safeParse(attemptIds);
  if (!ids.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_mark_theory_papers", { p_attempt_ids: ids.data });
  if (error) return { ok: false, error: mapError(error) };
  const row = data && typeof data === "object" ? (data as { results?: unknown }) : null;
  const results = Array.isArray(row?.results)
    ? row.results.map((item) => parseMarkPaperResult(item))
    : [];
  const needsProcessing = results.some((item) => item.ok && (item.waiting > 0 || item.marking > 0));
  if (needsProcessing) {
    const { runTheoryAutoWorker } = await import("@/lib/ai/theory-assessment/auto-server");
    await runTheoryAutoWorker(`admin-bulk-${gate.auth.user.id.replace(/-/g, "").slice(0, 12)}`);
  }
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, results };
}
