"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  buildSuggestionWorkingContent,
  detectDiagramFlag,
  draftAnswerAndMarks,
  extractFigures,
  extractPrintedMarks,
  extractTableText,
  isPromptDerivedText,
  isUsableStaffRubric,
  meaningfulPoints,
  resolveMarksSource,
  suggestionBlocksToText,
  suggestionDraftSource,
  suggestionPointsFromContent,
  summarizePrepareReport,
  validatePointsAgainstScheme,
  type AnswerSource,
  type PaperAnswerReviewRow,
  type SuggestionApproval,
} from "@/lib/content/paper-answers-review";
import { detectCreditCapFromStem } from "@/lib/content/marking-scheme";
import { collectEpsAssetPaths } from "@/lib/content/eps-assets";
import { isUuid } from "@/lib/content/question-rules";
import { signEpsAssetPaths } from "@/lib/content/sign-eps-assets";
import { buildProposedTheoryMarkingGuide } from "@/lib/content/theory-ai-guide-draft";
import {
  extractTheorySolutionsFromDocx,
  matchTheorySolutionsToPaperQuestions,
} from "@/lib/import/theory-solution-import";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const REVIEW_DRAFT_KEY = "paper_review_draft";

function plainPreview(text: string, max = 160) {
  const plain = text
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

async function persistReviewDraft(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  questionId: string,
  modelAnswer: string,
  points: { text: string; marks: number }[],
  draftSource: AnswerSource,
): Promise<{ ok: true } | { error: "saveFailed" }> {
  const working = buildSuggestionWorkingContent(modelAnswer, points, draftSource);
  const { data, error } = await supabase.rpc("admin_upsert_paper_review_draft", {
    p_question_id: questionId,
    p_working: working,
  });
  if (error || !data) return { error: "saveFailed" };
  return { ok: true };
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
    {
      text: string;
      points: { text: string; marks: number }[];
      approval: SuggestionApproval;
      provenance: string;
      draftSource: AnswerSource | null;
      isReviewDraft: boolean;
    }
  >();
  if (theoryIds.length) {
    const { data: suggestions } = await supabase
      .from("theory_suggested_solutions")
      .select("question_id, working_content, approval_status, provenance, part_id, stable_key")
      .in("question_id", theoryIds);
    for (const row of suggestions ?? []) {
      if (row.part_id != null) continue;
      const text = suggestionBlocksToText(row.working_content);
      const points = suggestionPointsFromContent(row.working_content);
      if (!text && !points.length) continue;
      const questionId = String(row.question_id);
      const isReviewDraft = row.stable_key === REVIEW_DRAFT_KEY;
      const existing = suggestionByQuestion.get(questionId);
      // Prefer the paper_review_draft when present so Suggest reload keeps the editable draft.
      if (existing && !isReviewDraft) continue;
      suggestionByQuestion.set(questionId, {
        text,
        points,
        approval: row.approval_status === "approved" ? "approved" : "unapproved",
        provenance: String(row.provenance ?? "extracted_suggestion"),
        draftSource: isReviewDraft ? suggestionDraftSource(row.working_content) : null,
        isReviewDraft,
      });
    }
  }

  const rows: PaperAnswerReviewRow[] = [];
  let paperPosition = 0;
  for (const member of data ?? []) {
    paperPosition += 1;
    const question = Array.isArray(member.questions) ? member.questions[0] : member.questions;
    if (!question || question.question_type !== "theory") continue;
    const questionText = String(question.question_text ?? "");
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
    const printedMarks = extractPrintedMarks(questionText);
    const staffAnswer = String(question.model_answer ?? "").trim();
    const imported = suggestionByQuestion.get(String(member.question_id));
    const importedSuggestion = imported?.text ?? "";
    const importedPoints = imported?.points ?? [];
    const hasStaffModelAnswer = Boolean(staffAnswer);
    const hasStaffPoints = staffPoints.length > 0;
    const staffApproved = isUsableStaffRubric(questionText, staffAnswer, staffPoints);
    const modelAnswer = staffApproved
      ? staffAnswer
      : hasStaffModelAnswer && !isPromptDerivedText(questionText, staffAnswer)
        ? staffAnswer
        : importedSuggestion || staffAnswer;
    const points = staffApproved
      ? staffPoints
      : hasStaffPoints && staffPoints.some((point) => !isPromptDerivedText(questionText, point.text))
        ? staffPoints.filter((point) => !isPromptDerivedText(questionText, point.text))
        : importedPoints.length
          ? importedPoints
          : staffPoints;
    const answerSource: AnswerSource = staffApproved
      ? "staff"
      : imported?.isReviewDraft && imported.draftSource
        ? imported.draftSource
        : importedSuggestion
          ? "imported"
          : hasStaffModelAnswer
            ? "staff"
            : "none";
    const studentMaximum = printedMarks ?? paperMarks;
    const creditCap = detectCreditCapFromStem(questionText, 1, studentMaximum);
    const marksValidation =
      points.length || modelAnswer
        ? validatePointsAgainstScheme(points, studentMaximum, creditCap)
        : null;
    rows.push({
      questionId: String(member.question_id),
      sourceNumber: member.source_number == null ? null : Number(member.source_number),
      displayOrder: Number(member.display_order) || paperPosition,
      paperPosition,
      promptSnippet: plainPreview(questionText),
      questionText,
      modelAnswer,
      points,
      paperMarks,
      printedMarks,
      marksSource: resolveMarksSource({
        paperMarks,
        printedMarks,
        points,
        staffEditedPoints: staffApproved,
      }),
      answerSource,
      suggestionApproval: imported?.approval ?? null,
      hasImportedSuggestion: Boolean(importedSuggestion),
      importedSuggestion,
      importedPoints,
      hasStaffModelAnswer,
      hasStaffPoints,
      staffApproved,
      studentMaximum,
      creditCap,
      marksValidation,
      diagramFlag: detectDiagramFlag(questionText),
      figures: extractFigures(questionText),
      tableText: extractTableText(questionText),
      updatedAt: String(question.updated_at ?? ""),
    });
  }

  const assetPaths = collectEpsAssetPaths(...rows.map((row) => row.questionText));
  if (assetPaths.length) {
    const signed = await signEpsAssetPaths(assetPaths);
    for (const row of rows) {
      row.figures = row.figures.map((figure) => {
        if (!figure.src.startsWith("eps-asset:")) return figure;
        const path = figure.src.slice("eps-asset:".length);
        const url = signed[path];
        // Signed URL → students/admins can see it. Failed sign → unavailable (not a recovery caption issue).
        return url
          ? { ...figure, src: url, unreadable: false }
          : { ...figure, unreadable: true };
      });
    }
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
  | { error: "permission" | "invalid" | "conflict" | "saveFailed" | "protected" | "marksMismatch" | "promptDerived" }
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

  const questionText = String(question.question_text ?? "");
  if (!isUsableStaffRubric(questionText, modelAnswer, points)) return { error: "promptDerived" };

  const printed = extractPrintedMarks(questionText);
  const maximum =
    membership?.marks != null ? Number(membership.marks) : printed;
  const creditCap = detectCreditCapFromStem(questionText, 1, maximum);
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
      figureReadableForAdmin: boolean | null;
      figureReadyForGeneration: boolean | null;
      failureStep: "admin_figure" | "generation_image" | "draft" | null;
    }
  | {
      error:
        | "permission"
        | "invalid"
        | "loadFailed"
        | "unreadableDiagram"
        | "providerUnavailable"
        | "nothingToDraft"
        | "saveFailed";
    }
> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !isUuid(input.questionId)) return { error: "invalid" };

  const listed = await listPaperAnswerReviewsAction(input.paperId);
  if ("error" in listed) return { error: listed.error === "permission" ? "permission" : "loadFailed" };
  const row = listed.rows.find((item) => item.questionId === input.questionId);
  if (!row) return { error: "invalid" };

  const figures = row.figures;
  const figureReadableForAdmin = figures.length
    ? figures.every((figure) => !figure.unreadable && Boolean(figure.src) && !figure.src.startsWith("eps-asset:"))
    : null;
  const figureReadyForGeneration = figures.length
    ? figures.every((figure) => !figure.unreadable && Boolean(figure.src))
    : null;

  // Approved paper_review_draft rows stay as-is — return stored content, do not refresh.
  if (row.suggestionApproval === "approved" && (row.modelAnswer.trim() || row.points.length)) {
    return {
      ok: true,
      modelAnswer: row.modelAnswer,
      points: row.points,
      answerSource: row.answerSource,
      diagramFlag: row.diagramFlag,
      creditCap: row.creditCap,
      studentMaximum: row.studentMaximum,
      figureReadableForAdmin,
      figureReadyForGeneration,
      failureStep: null,
    };
  }

  if (row.diagramFlag === "unreadable") {
    return { error: "unreadableDiagram" };
  }
  if (figures.length && figureReadableForAdmin === false) {
    return { error: "unreadableDiagram" };
  }

  const draft = draftAnswerAndMarks({
    questionText: row.questionText,
    importedSuggestion: row.importedSuggestion,
    importedPoints: row.importedPoints,
    existingAnswer: row.staffApproved ? row.modelAnswer : "",
    existingPoints: row.staffApproved ? row.points : [],
    maximum: row.studentMaximum,
  });
  if (draft.blockedReason === "unreadableDiagram") return { error: "unreadableDiagram" };
  const supabase = await createSupabaseServerClient();
  let modelAnswer = draft.modelAnswer;
  let points = draft.points;
  let answerSource = draft.answerSource;

  if (draft.blockedReason === "nothing_to_draft" || (!modelAnswer.trim() && !points.length)) {
    const { data: partRows } = await supabase
      .from("theory_question_parts")
      .select("part_key, label, prompt, marks, display_order")
      .eq("question_id", row.questionId)
      .order("display_order", { ascending: true });
    const parts = (partRows ?? []).map((p) => ({
      key: String(p.part_key ?? p.label ?? ""),
      label: p.label ? String(p.label) : null,
      prompt: String(p.prompt ?? ""),
      marks: p.marks != null ? Number(p.marks) : null,
    }));
    const proposed = buildProposedTheoryMarkingGuide({
      questionText: row.questionText,
      parts,
      matchedSolution: row.importedSuggestion?.trim() || null,
      sourceMaximum: row.studentMaximum ?? row.printedMarks ?? row.paperMarks,
    });
    modelAnswer = proposed.modelAnswer;
    points = proposed.points;
    answerSource = proposed.answerSource;
  }

  const saved = await persistReviewDraft(
    supabase,
    row.questionId,
    modelAnswer,
    points,
    answerSource,
  );
  if ("error" in saved) return { error: "saveFailed" };

  return {
    ok: true,
    modelAnswer,
    points,
    answerSource,
    diagramFlag: draft.diagramFlag,
    creditCap: draft.creditCap,
    studentMaximum: row.studentMaximum,
    figureReadableForAdmin,
    figureReadyForGeneration,
    failureStep: null,
  };
}

/** Prepare drafts for every incomplete theory question on the paper. Staff must still approve each one. */
export async function prepareMissingPaperAnswersAction(
  paperId: string,
): Promise<
  | {
      ok: true;
      prepared: number;
      alreadyComplete: number;
      blocked: number;
      failed: number;
      flaggedUnreadable: number;
      zeroReason: "nothing_to_prepare" | "all_blocked" | "all_failed" | "all_complete" | null;
      drafts: Array<{
        questionId: string;
        modelAnswer: string;
        points: { text: string; marks: number }[];
        answerSource: AnswerSource;
      }>;
    }
  | { error: "permission" | "invalid" | "loadFailed" }
> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(paperId)) return { error: "invalid" };
  const listed = await listPaperAnswerReviewsAction(paperId);
  if ("error" in listed) return { error: listed.error === "permission" ? "permission" : "loadFailed" };

  const supabase = await createSupabaseServerClient();
  const drafts: Array<{
    questionId: string;
    modelAnswer: string;
    points: { text: string; marks: number }[];
    answerSource: AnswerSource;
  }> = [];
  let alreadyComplete = 0;
  let blocked = 0;
  let failed = 0;
  let flaggedUnreadable = 0;

  for (const row of listed.rows) {
    if (row.staffApproved || row.suggestionApproval === "approved") {
      alreadyComplete += 1;
      continue;
    }
    const draft = draftAnswerAndMarks({
      questionText: row.questionText,
      importedSuggestion: row.importedSuggestion,
      importedPoints: row.importedPoints,
      existingAnswer: row.hasStaffModelAnswer && !isPromptDerivedText(row.questionText, row.modelAnswer) ? row.modelAnswer : "",
      existingPoints: row.points,
      maximum: row.studentMaximum,
    });
    if (draft.blockedReason === "unreadableDiagram") {
      flaggedUnreadable += 1;
      blocked += 1;
      continue;
    }
    if (draft.blockedReason === "nothing_to_draft" || (!draft.modelAnswer.trim() && !draft.points.length)) {
      failed += 1;
      continue;
    }
    const saved = await persistReviewDraft(
      supabase,
      row.questionId,
      draft.modelAnswer,
      draft.points,
      draft.answerSource,
    );
    if ("error" in saved) {
      failed += 1;
      continue;
    }
    drafts.push({
      questionId: row.questionId,
      modelAnswer: draft.modelAnswer,
      points: draft.points,
      answerSource: draft.answerSource,
    });
  }

  const prepared = drafts.length;
  return {
    ok: true,
    prepared,
    alreadyComplete,
    blocked,
    failed,
    flaggedUnreadable,
    zeroReason: summarizePrepareReport({ prepared, alreadyComplete, blocked, failed }),
    drafts,
  };
}

/**
 * Attaches theory solutions (paragraphs after `THEORY`) from an answer DOCX (e.g. `2024 June.docx`)
 * directly onto an existing paper's theory questions without recreating questions or touching
 * objective answer keys. Matches strictly by question, part, and subpart.
 */
export async function attachPaperTheorySolutionsAction(formData: FormData): Promise<
  | {
      ok: true;
      questionsMatched: number;
      partsMatched: number;
      subpartsMatched: number;
      skippedApproved: number;
      unmatchedSolutions: number;
      drafts: {
        questionId: string;
        sourceNumber: number;
        modelAnswer: string;
        points: { text: string; marks: number }[];
        proposedMaximum: number;
        marksAreAiEstimate: boolean;
        answerSource: AnswerSource;
      }[];
    }
  | { error: "permission" | "invalid" | "extractFailed" | "noTheorySolutions" | "loadFailed" | "saveFailed" }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };

  const paperId = formData.get("paperId");
  const file = formData.get("file");
  if (!isUuid(paperId) || !(file instanceof File) || file.size === 0) return { error: "invalid" };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extracted = extractTheorySolutionsFromDocx(bytes);
  if (extracted.status !== "ok") return { error: "extractFailed" };
  if (extracted.solutions.length === 0) return { error: "noTheorySolutions" };

  const listed = await listPaperAnswerReviewsAction(paperId);
  if ("error" in listed) return { error: listed.error === "permission" ? "permission" : "loadFailed" };
  if (listed.rows.length === 0) return { error: "invalid" };

  const supabase = await createSupabaseServerClient();
  const qIds = listed.rows.map((r) => r.questionId);
  const { data: partRows } = await supabase
    .from("theory_question_parts")
    .select("question_id, part_key, label, prompt, marks, display_order")
    .in("question_id", qIds)
    .order("display_order", { ascending: true });

  const partsByQuestion = new Map<string, { key: string; label: string | null; prompt: string; marks: number | null }[]>();
  for (const row of partRows ?? []) {
    const qid = String(row.question_id);
    const list = partsByQuestion.get(qid) ?? [];
    list.push({
      key: String(row.part_key ?? row.label ?? ""),
      label: row.label ? String(row.label) : null,
      prompt: String(row.prompt ?? ""),
      marks: row.marks != null ? Number(row.marks) : null,
    });
    partsByQuestion.set(qid, list);
  }

  const targets = listed.rows.map((row) => ({
    questionId: row.questionId,
    sourceNumber: row.sourceNumber,
    displayOrder: row.displayOrder,
    questionText: row.questionText,
    marks: row.studentMaximum ?? row.printedMarks ?? row.paperMarks,
    parts: partsByQuestion.get(row.questionId) ?? [],
  }));

  const report = matchTheorySolutionsToPaperQuestions(extracted.solutions, targets);

  let skippedApproved = 0;
  const drafts: {
    questionId: string;
    sourceNumber: number;
    modelAnswer: string;
    points: { text: string; marks: number }[];
    proposedMaximum: number;
    marksAreAiEstimate: boolean;
    answerSource: AnswerSource;
  }[] = [];

  for (const match of report.matched) {
    const row = listed.rows.find((r) => r.questionId === match.questionId);
    if (!row) continue;
    // Preserve any existing staff-approved scheme and source marks.
    if (row.staffApproved) {
      skippedApproved += 1;
      continue;
    }

    const parts = partsByQuestion.get(row.questionId) ?? [];
    const sourceMax = row.studentMaximum ?? row.printedMarks ?? row.paperMarks;
    const guide = buildProposedTheoryMarkingGuide({
      questionText: row.questionText,
      parts,
      matchedSolution: match.modelAnswer,
      sourceMaximum: sourceMax,
    });

    const saved = await persistReviewDraft(
      supabase,
      row.questionId,
      guide.modelAnswer,
      guide.points,
      "imported",
    );
    if ("error" in saved) return { error: "saveFailed" };

    drafts.push({
      questionId: row.questionId,
      sourceNumber: match.sourceNumber,
      modelAnswer: guide.modelAnswer,
      points: guide.points,
      proposedMaximum: guide.proposedMaximum,
      marksAreAiEstimate: guide.marksAreAiEstimate,
      answerSource: "imported",
    });
  }

  revalidatePath(`${adminRoutes.examPapers}/${paperId}`);
  return {
    ok: true,
    questionsMatched: report.totalQuestionsMatched,
    partsMatched: report.totalPartsMatched,
    subpartsMatched: report.totalSubpartsMatched,
    skippedApproved,
    unmatchedSolutions: report.unmatchedSolutions.length,
    drafts,
  };
}

/**
 * "Use AI for theory marking" for one or all selected theory questions on an existing paper.
 * Preserves any existing approved scheme and source marks; generates a proposed marking guide
 * from the question, its subparts, and any matched source solution where information is missing.
 */
export async function useAiForTheoryMarkingAction(input: {
  paperId: string;
  questionIds: string[];
}): Promise<
  | {
      ok: true;
      prepared: number;
      preservedApproved: number;
      failed: number;
      drafts: {
        questionId: string;
        modelAnswer: string;
        points: { text: string; marks: number }[];
        proposedMaximum: number;
        marksSource: "source" | "ai_estimate";
        marksAreAiEstimate: boolean;
        answerSource: AnswerSource;
      }[];
    }
  | { error: "permission" | "invalid" | "loadFailed" }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !Array.isArray(input.questionIds) || input.questionIds.length === 0) {
    return { error: "invalid" };
  }

  const listed = await listPaperAnswerReviewsAction(input.paperId);
  if ("error" in listed) return { error: listed.error === "permission" ? "permission" : "loadFailed" };

  const wantedSet = new Set(input.questionIds.filter((id) => isUuid(id)));
  const selectedRows = listed.rows.filter((r) => wantedSet.has(r.questionId));
  if (selectedRows.length === 0) return { error: "invalid" };

  const supabase = await createSupabaseServerClient();
  const { data: partRows } = await supabase
    .from("theory_question_parts")
    .select("question_id, part_key, label, prompt, marks, display_order")
    .in(
      "question_id",
      selectedRows.map((r) => r.questionId),
    )
    .order("display_order", { ascending: true });

  const partsByQuestion = new Map<string, { key: string; label: string | null; prompt: string; marks: number | null }[]>();
  for (const row of partRows ?? []) {
    const qid = String(row.question_id);
    const list = partsByQuestion.get(qid) ?? [];
    list.push({
      key: String(row.part_key ?? row.label ?? ""),
      label: row.label ? String(row.label) : null,
      prompt: String(row.prompt ?? ""),
      marks: row.marks != null ? Number(row.marks) : null,
    });
    partsByQuestion.set(qid, list);
  }

  let preservedApproved = 0;
  let failed = 0;
  const drafts: {
    questionId: string;
    modelAnswer: string;
    points: { text: string; marks: number }[];
    proposedMaximum: number;
    marksSource: "source" | "ai_estimate";
    marksAreAiEstimate: boolean;
    answerSource: AnswerSource;
  }[] = [];

  for (const row of selectedRows) {
    // Preserve any existing approved scheme and source marks
    if (row.staffApproved) {
      preservedApproved += 1;
      continue;
    }

    const parts = partsByQuestion.get(row.questionId) ?? [];
    const sourceMax = row.studentMaximum ?? row.printedMarks ?? row.paperMarks;
    const matchedSolution = row.importedSuggestion?.trim() || (row.hasStaffModelAnswer ? row.modelAnswer.trim() : "");

    const guide = buildProposedTheoryMarkingGuide({
      questionText: row.questionText,
      parts,
      matchedSolution: matchedSolution || null,
      sourceMaximum: sourceMax,
    });

    const saved = await persistReviewDraft(
      supabase,
      row.questionId,
      guide.modelAnswer,
      guide.points,
      guide.answerSource,
    );
    if ("error" in saved) {
      failed += 1;
      continue;
    }

    drafts.push({
      questionId: row.questionId,
      modelAnswer: guide.modelAnswer,
      points: guide.points,
      proposedMaximum: guide.proposedMaximum,
      marksSource: guide.marksSource,
      marksAreAiEstimate: guide.marksAreAiEstimate,
      answerSource: guide.answerSource,
    });
  }

  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return {
    ok: true,
    prepared: drafts.length,
    preservedApproved,
    failed,
    drafts,
  };
}

/**
 * Bulk-approves proposed/edited theory marking guides in one action, saving each guide
 * to `questions.model_answer` + `theory_marking_points` so every student answering the
 * same question is marked against the exact same approved criteria.
 */
export async function bulkApprovePaperTheoryAnswersAction(input: {
  paperId: string;
  items: {
    questionId: string;
    modelAnswer: string;
    points: { text: string; marks: number }[];
    expectedUpdatedAt: string;
  }[];
}): Promise<
  | { ok: true; approved: number; failed: number; errors: { questionId: string; error: string }[] }
  | { error: "permission" | "invalid" }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !Array.isArray(input.items) || input.items.length === 0) {
    return { error: "invalid" };
  }

  let approved = 0;
  let failed = 0;
  const errors: { questionId: string; error: string }[] = [];

  for (const item of input.items) {
    const res = await approvePaperTheoryAnswerAction({
      paperId: input.paperId,
      questionId: item.questionId,
      modelAnswer: item.modelAnswer,
      points: item.points,
      expectedUpdatedAt: item.expectedUpdatedAt,
    });
    if ("error" in res) {
      failed += 1;
      errors.push({ questionId: item.questionId, error: res.error });
    } else {
      approved += 1;
    }
  }

  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return { ok: true, approved, failed, errors };
}
