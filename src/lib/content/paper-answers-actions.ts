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
  type PaperAnswerPartReview,
  type PaperAnswerReviewRow,
  type SuggestionApproval,
} from "@/lib/content/paper-answers-review";
import { detectCreditCapFromStem } from "@/lib/content/marking-scheme";
import { collectEpsAssetPaths } from "@/lib/content/eps-assets";
import { isUuid } from "@/lib/content/question-rules";
import { signEpsAssetPaths } from "@/lib/content/sign-eps-assets";
import { buildProposedTheoryMarkingGuide } from "@/lib/content/theory-ai-guide-draft";
import {
  assertRepairProposalSafeToApply,
  extractRequestedItemCap,
  findUnresolvedAnswerShapedGroups,
  groupAnswerShapedNeedsReviewItems as groupAnswerShapedNeedsReviewItemsPure,
  mapRepairErrorToFailure,
  planPaperTheoryGuideRepairs,
  structureKeepSentinel,
  stripStructureKeepSentinels,
  type SavedTheoryQuestionForRepair,
  type TheoryGuideRepairFailureReason,
  type TheoryGuideRepairProposal,
} from "@/lib/content/theory-guide-repair";
import {
  assessSolutionFileCompatibility,
  extractTheorySolutionsFromDocx,
  isHeadingOnlyTheoryAnswer,
  matchTheorySolutionsToPaperQuestions,
  type SolutionCompatibilityResult,
  type UncertainTheoryMatch,
} from "@/lib/import/theory-solution-import";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const REVIEW_DRAFT_KEY = "paper_review_draft";

const ROMAN_SORT: Record<string, number> = {
  i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10,
};

function comparePartKeys(a: string, b: string): number {
  const pa = a.toLowerCase().split(".");
  const pb = b.toLowerCase().split(".");
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const sa = pa[i] ?? "";
    const sb = pb[i] ?? "";
    if (sa === sb) continue;
    if (sa in ROMAN_SORT && sb in ROMAN_SORT) return ROMAN_SORT[sa] - ROMAN_SORT[sb];
    const na = Number(sa);
    const nb = Number(sb);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return sa.localeCompare(sb);
  }
  return 0;
}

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
  const childSuggestionsByPartId = new Map<string, string>();
  const partsByQuestion = new Map<
    string,
    { id: string; key: string; label: string | null; prompt: string; marks: number | null }[]
  >();

  if (theoryIds.length) {
    const [{ data: suggestions }, { data: partRows }] = await Promise.all([
      supabase
        .from("theory_suggested_solutions")
        .select("question_id, working_content, approval_status, provenance, part_id, stable_key")
        .in("question_id", theoryIds),
      supabase
        .from("theory_question_parts")
        .select("id, question_id, stable_key, source_label, prompt, marks, display_order")
        .in("question_id", theoryIds)
        .order("display_order", { ascending: true }),
    ]);

    for (const pRow of partRows ?? []) {
      const qid = String(pRow.question_id);
      const list = partsByQuestion.get(qid) ?? [];
      list.push({
        id: String(pRow.id),
        key: String(pRow.stable_key ?? pRow.source_label ?? "").replace(/\//g, "."),
        label: pRow.source_label ? String(pRow.source_label) : null,
        prompt: String(pRow.prompt ?? ""),
        marks: pRow.marks != null ? Number(pRow.marks) : null,
      });
      partsByQuestion.set(qid, list);
    }
    for (const list of partsByQuestion.values()) {
      list.sort((a, b) => comparePartKeys(a.key, b.key));
    }

    for (const row of suggestions ?? []) {
      const text = suggestionBlocksToText(row.working_content);
      const points = suggestionPointsFromContent(row.working_content).filter(
        (p) => !isHeadingOnlyTheoryAnswer(p.text),
      );
      if (row.part_id != null) {
        if (text && !isHeadingOnlyTheoryAnswer(text)) {
          childSuggestionsByPartId.set(String(row.part_id), text);
        }
        continue;
      }
      const cleanRootText = isHeadingOnlyTheoryAnswer(text) ? "" : text;
      if (!cleanRootText && !points.length) continue;
      const questionId = String(row.question_id);
      const isReviewDraft = row.stable_key === REVIEW_DRAFT_KEY;
      const existing = suggestionByQuestion.get(questionId);
      // Prefer the paper_review_draft when present so Suggest reload keeps the editable draft.
      if (existing && !isReviewDraft) continue;
      suggestionByQuestion.set(questionId, {
        text: cleanRootText,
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
    const staffAnswer = stripStructureKeepSentinels(String(question.model_answer ?? "")).trim();
    const imported = suggestionByQuestion.get(String(member.question_id));
    const qParts = partsByQuestion.get(String(member.question_id)) ?? [];

    // Reassemble child part answers from theory_suggested_solutions (never lost on import!)
    const partInputs = qParts.map((p) => ({
      key: p.key,
      label: p.label,
      prompt: p.prompt,
      marks: p.marks,
      answer: childSuggestionsByPartId.get(p.id) ?? null,
    }));
    const childAssembledText = partInputs
      .filter((p) => p.answer && !isHeadingOnlyTheoryAnswer(p.answer))
      .map((p) => `(${p.key.split(".").join(")(")}) ${p.answer}`)
      .join("\n\n")
      .trim();

    const importedSuggestion =
      (imported?.text && !isHeadingOnlyTheoryAnswer(imported.text) ? imported.text : "") ||
      childAssembledText;
    const importedPoints = (imported?.points ?? []).filter((p) => !isHeadingOnlyTheoryAnswer(p.text));
    const hasStaffModelAnswer = Boolean(staffAnswer) && !isHeadingOnlyTheoryAnswer(staffAnswer);
    const hasStaffPoints = staffPoints.length > 0 && staffPoints.some((p) => !isHeadingOnlyTheoryAnswer(p.text));
    const staffApproved =
      hasStaffModelAnswer && hasStaffPoints && isUsableStaffRubric(questionText, staffAnswer, staffPoints);
    const modelAnswer = staffApproved
      ? staffAnswer
      : hasStaffModelAnswer && !isPromptDerivedText(questionText, staffAnswer)
        ? staffAnswer
        : importedSuggestion || (hasStaffModelAnswer ? staffAnswer : "");
    const savedGuidePoints =
      staffApproved || (hasStaffPoints && staffPoints.some((point) => !isPromptDerivedText(questionText, point.text)))
        ? staffPoints.filter((point) => !isPromptDerivedText(questionText, point.text))
        : importedPoints;
    const partBreakdown =
      partInputs.length > 0 || Boolean(modelAnswer) || savedGuidePoints.length > 0
        ? buildProposedTheoryMarkingGuide({
            questionText,
            parts: partInputs,
            matchedSolution: modelAnswer || null,
            sourceMaximum: printedMarks ?? paperMarks,
            sourceMaximumIsPrinted: printedMarks != null,
            savedGuidePoints,
          })
        : null;
    const points = staffApproved
      ? staffPoints
      : hasStaffPoints && staffPoints.some((point) => !isPromptDerivedText(questionText, point.text))
        ? staffPoints.filter((point) => !isPromptDerivedText(questionText, point.text))
        : importedPoints.length
          ? importedPoints
          : partBreakdown?.points.length
            ? partBreakdown.points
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
    const studentMaximum =
      printedMarks ??
      (partBreakdown && partBreakdown.parts.length > 1 && (paperMarks == null || paperMarks < partBreakdown.parts.length)
        ? partBreakdown.proposedMaximum
        : paperMarks);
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
      parts: partBreakdown?.parts,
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
  /** Optional cleaned student prompt when answers were embedded in question_text. */
  questionText?: string;
}): Promise<
  | { ok: true; updatedAt: string }
  | {
      error:
        | "permission"
        | "invalid"
        | "conflict"
        | "saveFailed"
        | "protected"
        | "marksMismatch"
        | "promptDerived"
        | "headingOnly";
    }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !isUuid(input.questionId)) return { error: "invalid" };
  const modelAnswer = input.modelAnswer.trim();
  const points = meaningfulPoints(input.points);
  if (!modelAnswer || !points.length) return { error: "invalid" };
  if (isHeadingOnlyTheoryAnswer(modelAnswer) || points.every((p) => isHeadingOnlyTheoryAnswer(p.text))) {
    return { error: "headingOnly" };
  }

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

  const questionText = (input.questionText ?? String(question.question_text ?? "")).trim();
  if (!questionText) return { error: "invalid" };
  if (!isUsableStaffRubric(questionText, modelAnswer, points)) return { error: "promptDerived" };

  const printed = extractPrintedMarks(questionText);
  const paperMarks = membership?.marks != null ? Number(membership.marks) : null;
  const pointsSum = points.reduce((sum, p) => sum + p.marks, 0);
  // Only enforce paperMarks mismatch when marks were printed on the paper OR single-point paperMarks matches.
  // For multi-part questions with an unallocated/placeholder paperMarks (e.g. 2 marks on a 4-part question),
  // allow the approved whole-question marking points total to stand.
  const maximum =
    printed != null
      ? printed
      : paperMarks != null && points.length <= 1
        ? paperMarks
        : null;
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
      question_text: questionText,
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
      unresolvedSubparts: number;
      skippedApproved: number;
      unmatchedSolutions: number;
      uncertainMatches: UncertainTheoryMatch[];
      replacePreviews: {
        questionId: string;
        sourceNumber: number;
        currentModelAnswer: string;
        proposedModelAnswer: string;
        isApproved: boolean;
      }[];
      drafts: {
        questionId: string;
        sourceNumber: number;
        modelAnswer: string;
        points: { text: string; marks: number }[];
        parts: PaperAnswerPartReview[];
        proposedMaximum: number;
        marksAreAiEstimate: boolean;
        answerSource: AnswerSource;
        unresolvedPartKeys: string[];
      }[];
    }
  | {
      error:
        | "permission"
        | "invalid"
        | "extractFailed"
        | "noTheorySolutions"
        | "loadFailed"
        | "saveFailed"
        | "solutionFileMismatch"
        | "solutionFileAmbiguous";
      compatibility?: SolutionCompatibilityResult;
    }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };

  const paperId = formData.get("paperId");
  const file = formData.get("file");
  const confirmReplace = formData.get("confirmReplace") === "true";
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
    .select("question_id, stable_key, source_label, prompt, marks, display_order")
    .in("question_id", qIds)
    .order("display_order", { ascending: true });

  const partsByQuestion = new Map<string, { key: string; label: string | null; prompt: string; marks: number | null }[]>();
  for (const row of partRows ?? []) {
    const qid = String(row.question_id);
    const list = partsByQuestion.get(qid) ?? [];
    list.push({
      key: String(row.stable_key ?? row.source_label ?? "").replace(/\//g, "."),
      label: row.source_label ? String(row.source_label) : null,
      prompt: String(row.prompt ?? ""),
      marks: row.marks != null ? Number(row.marks) : null,
    });
    partsByQuestion.set(qid, list);
  }
  for (const list of partsByQuestion.values()) {
    list.sort((a, b) => comparePartKeys(a.key, b.key));
  }

  const targets = listed.rows.map((row) => ({
    questionId: row.questionId,
    sourceNumber: row.sourceNumber,
    displayOrder: row.displayOrder,
    questionText: row.questionText,
    marks: row.printedMarks ?? row.paperMarks,
    parts: partsByQuestion.get(row.questionId) ?? [],
  }));

  const { data: paperMeta } = await supabase
    .from("exam_papers")
    .select("title")
    .eq("id", paperId)
    .maybeSingle();
  const paperTitle = String(paperMeta?.title ?? "This exam paper");
  const confirmAmbiguous = formData.get("confirmAmbiguous") === "true";

  const compatibility = assessSolutionFileCompatibility(extracted.solutions, targets, paperTitle);
  if (compatibility.status === "mismatch") {
    return { error: "solutionFileMismatch", compatibility };
  }
  if (compatibility.status === "ambiguous" && !confirmAmbiguous) {
    return { error: "solutionFileAmbiguous", compatibility };
  }

  const report = matchTheorySolutionsToPaperQuestions(extracted.solutions, targets);

  let skippedApproved = 0;
  const replacePreviews: {
    questionId: string;
    sourceNumber: number;
    currentModelAnswer: string;
    proposedModelAnswer: string;
    isApproved: boolean;
  }[] = [];
  const drafts: {
    questionId: string;
    sourceNumber: number;
    modelAnswer: string;
    points: { text: string; marks: number }[];
    parts: PaperAnswerPartReview[];
    proposedMaximum: number;
    marksAreAiEstimate: boolean;
    answerSource: AnswerSource;
    unresolvedPartKeys: string[];
  }[] = [];

  for (const match of report.matched) {
    const row = listed.rows.find((r) => r.questionId === match.questionId);
    if (!row) continue;

    const baseParts = partsByQuestion.get(row.questionId) ?? [];
    const matchedByPartKey = new Map<string, string[]>();
    for (const ms of match.matchedSubparts) {
      const arr = matchedByPartKey.get(ms.partKey.toLowerCase()) ?? [];
      arr.push(ms.text);
      matchedByPartKey.set(ms.partKey.toLowerCase(), arr);
    }

    const enrichedParts = baseParts.map((p) => {
      const k = p.key.toLowerCase();
      const direct = matchedByPartKey.get(k);
      const childLines = !direct
        ? Array.from(matchedByPartKey.entries())
            .filter(([mk]) => mk.startsWith(`${k}.`))
            .map(([mk, vals]) => `(${mk.split(".")[1]}) ${vals.join("\n")}`)
        : [];
      const answer = direct ? direct.join("\n") : childLines.length ? childLines.join("\n") : null;
      return { ...p, answer };
    });

    const guide = buildProposedTheoryMarkingGuide({
      questionText: row.questionText,
      parts: enrichedParts,
      matchedSolution: match.modelAnswer,
      sourceMaximum: row.printedMarks,
      sourceMaximumIsPrinted: row.printedMarks != null,
    });

    const hasProtectedStaffEdit =
      row.staffApproved ||
      (row.hasStaffModelAnswer &&
        !isHeadingOnlyTheoryAnswer(row.modelAnswer) &&
        row.answerSource === "staff");

    // Preserve staff edits and approved guides unless the admin explicitly confirmed replacement after preview.
    if (hasProtectedStaffEdit && !confirmReplace) {
      skippedApproved += 1;
      if (row.modelAnswer.trim() !== guide.modelAnswer.trim()) {
        replacePreviews.push({
          questionId: row.questionId,
          sourceNumber: match.sourceNumber,
          currentModelAnswer: row.modelAnswer,
          proposedModelAnswer: guide.modelAnswer,
          isApproved: row.staffApproved,
        });
      }
      continue;
    }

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
      parts: guide.parts,
      proposedMaximum: guide.proposedMaximum,
      marksAreAiEstimate: guide.marksAreAiEstimate,
      answerSource: "imported",
      unresolvedPartKeys: guide.unresolvedPartKeys,
    });
  }

  revalidatePath(`${adminRoutes.examPapers}/${paperId}`);
  return {
    ok: true,
    questionsMatched: report.totalQuestionsMatched,
    partsMatched: report.totalPartsMatched,
    subpartsMatched: report.totalSubpartsMatched,
    unresolvedSubparts: report.totalUnresolvedSubparts,
    skippedApproved,
    unmatchedSolutions: report.unmatchedSolutions.length,
    uncertainMatches: report.uncertainMatches,
    replacePreviews,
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
        parts: PaperAnswerPartReview[];
        proposedMaximum: number;
        marksSource: "source" | "ai_estimate";
        marksAreAiEstimate: boolean;
        answerSource: AnswerSource;
        unresolvedPartKeys: string[];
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
    .select("question_id, stable_key, source_label, prompt, marks, display_order")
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
      key: String(row.stable_key ?? row.source_label ?? "").replace(/\//g, "."),
      label: row.source_label ? String(row.source_label) : null,
      prompt: String(row.prompt ?? ""),
      marks: row.marks != null ? Number(row.marks) : null,
    });
    partsByQuestion.set(qid, list);
  }
  for (const list of partsByQuestion.values()) {
    list.sort((a, b) => comparePartKeys(a.key, b.key));
  }

  let preservedApproved = 0;
  let failed = 0;
  const drafts: {
    questionId: string;
    modelAnswer: string;
    points: { text: string; marks: number }[];
    parts: PaperAnswerPartReview[];
    proposedMaximum: number;
    marksSource: "source" | "ai_estimate";
    marksAreAiEstimate: boolean;
    answerSource: AnswerSource;
    unresolvedPartKeys: string[];
  }[] = [];

  for (const row of selectedRows) {
    // Preserve any existing approved scheme and source marks
    if (row.staffApproved) {
      preservedApproved += 1;
      continue;
    }

    const rowPartMap = new Map((row.parts ?? []).map((p) => [p.partKey.toLowerCase(), p.modelAnswer]));
    const parts = (partsByQuestion.get(row.questionId) ?? []).map((p) => ({
      ...p,
      answer: rowPartMap.get(p.key.toLowerCase()) || null,
    }));
    const rawSolution = row.importedSuggestion?.trim() || (row.hasStaffModelAnswer ? row.modelAnswer.trim() : "");
    const matchedSolution = isHeadingOnlyTheoryAnswer(rawSolution) ? "" : rawSolution;

    const guide = buildProposedTheoryMarkingGuide({
      questionText: row.questionText,
      parts,
      matchedSolution: matchedSolution || null,
      sourceMaximum: row.printedMarks,
      sourceMaximumIsPrinted: row.printedMarks != null,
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
      parts: guide.parts,
      proposedMaximum: guide.proposedMaximum,
      marksSource: guide.marksSource,
      marksAreAiEstimate: guide.marksAreAiEstimate,
      answerSource: guide.answerSource,
      unresolvedPartKeys: guide.unresolvedPartKeys,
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

export type BulkApprovalNeedsReviewItem = {
  questionId: string;
  questionLabel: string;
  partKey: string;
  partLabel: string;
  prompt: string;
  sourceExcerpt: string;
  editorId: string;
  /** When set, this row represents one staff decision for a whole answer-shaped group. */
  structureGroup?: {
    parentKey: string;
    entryCount: number;
    entryKeys: string[];
  };
};

/** Server-action re-export of the pure grouping helper used by the review panel. */
export function groupAnswerShapedNeedsReviewItems(
  items: BulkApprovalNeedsReviewItem[],
  questions: readonly {
    questionId: string;
    questionText: string;
    modelAnswer: string;
    parts: { key: string; prompt: string }[];
  }[],
): BulkApprovalNeedsReviewItem[] {
  return groupAnswerShapedNeedsReviewItemsPure(items, questions);
}

export type BulkApprovalFailureItem = {
  questionId: string;
  questionLabel: string;
  error: string;
};

/**
 * Bulk-approves proposed/edited theory marking guides in one action, saving each guide
 * to `questions.model_answer` + `theory_marking_points` so every student answering the
 * same question is marked against the exact same approved criteria.
 * Blocks heading-only guides and guides with unresolved answerable parts.
 */
export async function bulkApprovePaperTheoryAnswersAction(input: {
  paperId: string;
  alreadyApprovedCount?: number;
  items: {
    questionId: string;
    questionLabel?: string;
    modelAnswer: string;
    points: { text: string; marks: number }[];
    expectedUpdatedAt: string;
    unresolvedPartKeys?: string[];
    unresolvedParts?: {
      partKey: string;
      partLabel: string;
      prompt: string;
      sourceExcerpt: string;
    }[];
  }[];
}): Promise<
  | {
      ok: true;
      newlyApproved: number;
      alreadyApproved: number;
      needsReview: BulkApprovalNeedsReviewItem[];
      failedToSave: BulkApprovalFailureItem[];
      approved: number;
      failed: number;
      errors: { questionId: string; error: string; unresolvedPartKeys?: string[] }[];
    }
  | { error: "permission" | "invalid" }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !Array.isArray(input.items)) {
    return { error: "invalid" };
  }
  const alreadyApproved = Math.max(0, Number(input.alreadyApprovedCount) || 0);
  if (input.items.length === 0 && alreadyApproved === 0) {
    return { error: "invalid" };
  }

  let newlyApproved = 0;
  let failed = 0;
  const needsReview: BulkApprovalNeedsReviewItem[] = [];
  const failedToSave: BulkApprovalFailureItem[] = [];
  const errors: { questionId: string; error: string; unresolvedPartKeys?: string[] }[] = [];

  for (const item of input.items) {
    const qLabel = item.questionLabel?.trim() || "Theory question";
    if (isHeadingOnlyTheoryAnswer(item.modelAnswer)) {
      failed += 1;
      errors.push({ questionId: item.questionId, error: "headingOnly" });
      needsReview.push({
        questionId: item.questionId,
        questionLabel: qLabel,
        partKey: "",
        partLabel: "",
        prompt: "Heading-only answer — replace with the actual model answer before approving.",
        sourceExcerpt: item.modelAnswer.slice(0, 180),
        editorId: `answer-card-${item.questionId}`,
      });
      continue;
    }
    if (item.unresolvedPartKeys && item.unresolvedPartKeys.length > 0) {
      failed += 1;
      errors.push({
        questionId: item.questionId,
        error: "unresolvedParts",
        unresolvedPartKeys: item.unresolvedPartKeys,
      });
      const details = item.unresolvedParts?.length
        ? item.unresolvedParts
        : item.unresolvedPartKeys.map((partKey) => ({
            partKey,
            partLabel: partKey.split(".").map((s) => `(${s})`).join(""),
            prompt: "",
            sourceExcerpt: "",
          }));
      for (const detail of details) {
        needsReview.push({
          questionId: item.questionId,
          questionLabel: qLabel,
          partKey: detail.partKey,
          partLabel: detail.partLabel,
          prompt: detail.prompt,
          sourceExcerpt: detail.sourceExcerpt,
          editorId: `part-textarea-${item.questionId}-${detail.partKey}`,
        });
      }
      continue;
    }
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
      failedToSave.push({
        questionId: item.questionId,
        questionLabel: qLabel,
        error: res.error,
      });
    } else {
      newlyApproved += 1;
    }
  }

  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return {
    ok: true,
    newlyApproved,
    alreadyApproved,
    needsReview,
    failedToSave,
    approved: newlyApproved,
    failed,
    errors,
  };
}

/**
 * Inspects saved theory questions, parts, model answers, and marking points
 * across one or more selected papers and returns deterministic repair proposals
 * (clear matches vs exceptions requiring manual review or the correct DOCX).
 */
export async function reviewPaperTheoryGuideRepairsAction(
  paperIds: string[],
): Promise<
  | {
      ok: true;
      proposals: TheoryGuideRepairProposal[];
      clearCount: number;
      exceptionCount: number;
    }
  | { error: "permission" | "invalid" | "loadFailed" }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  const validIds = Array.from(new Set(paperIds.filter((id) => isUuid(id))));
  if (!validIds.length) return { error: "invalid" };

  const supabase = await createSupabaseServerClient();
  const { data: papers, error: paperErr } = await supabase
    .from("exam_papers")
    .select("id, title")
    .in("id", validIds);
  if (paperErr) return { error: "loadFailed" };

  const titleById = new Map<string, string>(
    (papers ?? []).map((p) => [String(p.id), String(p.title ?? "Exam paper")]),
  );

  const savedQuestions: SavedTheoryQuestionForRepair[] = [];
  for (const paperId of validIds) {
    const listed = await listPaperAnswerReviewsAction(paperId);
    if ("error" in listed) continue;
    const qIds = listed.rows.map((r) => r.questionId);
    const { data: partRows } = qIds.length
      ? await supabase
          .from("theory_question_parts")
          .select("id, question_id, stable_key, source_label, prompt, marks")
          .in("question_id", qIds)
      : { data: [] };
    const partsByQ = new Map<string, SavedTheoryQuestionForRepair["parts"]>();
    for (const pr of partRows ?? []) {
      const qid = String(pr.question_id);
      const list = partsByQ.get(qid) ?? [];
      const key = String(pr.stable_key ?? pr.source_label ?? "").replace(/\//g, ".");
      const fromBreakdown = (listed.rows.find((r) => r.questionId === qid)?.parts ?? []).find(
        (p) => p.partKey.toLowerCase() === key.toLowerCase(),
      );
      list.push({
        id: String(pr.id),
        key,
        label: pr.source_label ? String(pr.source_label) : null,
        prompt: String(pr.prompt ?? ""),
        marks: pr.marks != null ? Number(pr.marks) : null,
        answer: fromBreakdown?.modelAnswer?.trim() || null,
      });
      partsByQ.set(qid, list);
    }

    for (const row of listed.rows) {
      savedQuestions.push({
        questionId: row.questionId,
        paperId,
        paperTitle: titleById.get(paperId) ?? "Exam paper",
        questionLabel: `Theory Q${row.sourceNumber ?? row.displayOrder} · paper position ${row.paperPosition ?? row.displayOrder}`,
        questionText: row.questionText,
        modelAnswer: row.modelAnswer,
        points: row.points,
        parts: partsByQ.get(row.questionId) ?? [],
        isApproved: row.staffApproved,
        updatedAt: row.updatedAt,
      });
    }
  }

  const proposals = planPaperTheoryGuideRepairs(savedQuestions);
  return {
    ok: true,
    proposals,
    clearCount: proposals.filter((p) => p.status === "clear_match").length,
    exceptionCount: proposals.filter((p) => p.status === "exception").length,
  };
}

export type TheoryGuideRepairFailureItem = {
  questionId: string;
  questionLabel: string;
  affectedPart: string | null;
  reason: TheoryGuideRepairFailureReason;
  code: string;
  message: string;
  nextAction: string;
};

/**
 * Applies selected theory guide repair proposals idempotently.
 * Preserves approved guides unless explicitly included in `allowReplaceApprovedIds`.
 * Failed items stay visible with reason/next action; original data is left unchanged.
 */
export async function applyPaperTheoryGuideRepairsAction(input: {
  paperIds: string[];
  questionIds: string[];
  allowReplaceApprovedIds?: string[];
}): Promise<
  | {
      ok: true;
      repaired: number;
      skippedApproved: number;
      skippedExceptions: number;
      failed: number;
      failures: TheoryGuideRepairFailureItem[];
    }
  | { error: "permission" | "invalid" | "loadFailed" }
> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };

  const reviewed = await reviewPaperTheoryGuideRepairsAction(input.paperIds);
  if ("error" in reviewed) return reviewed;

  const selectedSet = new Set(input.questionIds);
  const replaceApprovedSet = new Set(input.allowReplaceApprovedIds ?? []);
  const supabase = await createSupabaseServerClient();

  let repaired = 0;
  let skippedApproved = 0;
  let skippedExceptions = 0;
  let failed = 0;
  const failures: TheoryGuideRepairFailureItem[] = [];

  const pushFailure = (
    prop: TheoryGuideRepairProposal,
    code: string,
    message: string,
    affectedPart: string | null = null,
  ) => {
    const mapped = mapRepairErrorToFailure(`${code} ${message}`);
    failed += 1;
    failures.push({
      questionId: prop.questionId,
      questionLabel: prop.questionLabel,
      affectedPart:
        affectedPart ??
        prop.incompletePartKeys[0] ??
        prop.collapseSubparts?.parentKey ??
        prop.splitLabelledDefinitions?.parentKey ??
        null,
      reason: mapped.reason,
      code,
      message,
      nextAction: mapped.nextAction,
    });
  };

  for (const prop of reviewed.proposals) {
    if (!selectedSet.has(prop.questionId)) continue;
    if (prop.status === "exception" || !prop.proposedModelAnswer || prop.proposedPoints.length === 0) {
      skippedExceptions += 1;
      continue;
    }
    if (prop.isApproved && !replaceApprovedSet.has(prop.questionId)) {
      skippedApproved += 1;
      continue;
    }

    const gateCheck = assertRepairProposalSafeToApply(prop);
    if (!gateCheck.ok) {
      pushFailure(prop, gateCheck.code, gateCheck.message);
      continue;
    }

    // Collapse structure + save replacement guide in ONE RPC transaction.
    // Never invent an official parent maximum from a "four ways" cap — pass null unless
    // the proposal already carries source marks (marksAreEstimate=false implies source).
    if (prop.collapseSubparts && prop.collapseSubparts.removedSubpartKeys.length > 0) {
      const dbKeys = prop.collapseSubparts.removedSubpartKeys.map((k) => k.replace(/\./g, "/"));
      const parentDbKey = prop.collapseSubparts.parentKey.replace(/\./g, "/");
      const parentPoint = prop.proposedPoints.find(
        (pt) => (pt.partKey ?? "").toLowerCase() === prop.collapseSubparts!.parentKey.toLowerCase(),
      );
      const parentMarks =
        !prop.collapseSubparts.marksAreEstimate && parentPoint && Number(parentPoint.marks) > 0
          ? Number(parentPoint.marks)
          : null;
      const guidePoints = prop.proposedPoints.map((pt, index) => {
        const partKey = (pt.partKey ?? "").trim();
        return {
          point_text: pt.text,
          marks: pt.marks,
          display_order: index + 1,
          part_key: partKey.replace(/\./g, "/"),
        };
      });
      if (guidePoints.some((pt) => !pt.part_key)) {
        pushFailure(prop, "REPAIR_GUIDE_INVALID", "Every marking point needs an explicit destination part key.", prop.collapseSubparts.parentKey);
        continue;
      }
      const { error: repairErr } = await supabase.rpc("admin_collapse_theory_answer_subparts", {
        p_question_id: prop.questionId,
        p_parent_key: parentDbKey,
        p_remove_keys: dbKeys,
        p_parent_marks: parentMarks,
        p_model_answer: prop.proposedModelAnswer,
        p_marking_points: guidePoints,
      });
      if (repairErr) {
        pushFailure(
          prop,
          repairErr.code || "REPAIR_FAILED",
          repairErr.message || "Collapse repair failed",
          prop.collapseSubparts.parentKey,
        );
        continue;
      }
      repaired += 1;
      continue;
    }

    // Labelled-definition split across sibling parts (no structure collapse).
    // Preview and Apply share the same scoped destination set (assignment keys only).
    if (prop.splitLabelledDefinitions && prop.splitLabelledDefinitions.assignments.length > 0) {
      const destKeys = new Set(
        prop.splitLabelledDefinitions.assignments.map((a) => a.partKey.replace(/\./g, "/").toLowerCase()),
      );
      const guidePoints = prop.proposedPoints
        .filter((pt) => destKeys.has(String(pt.partKey ?? "").replace(/\./g, "/").toLowerCase()))
        .map((pt, index) => ({
          point_text: pt.text,
          marks: pt.marks,
          display_order: index + 1,
          part_key: String(pt.partKey ?? "").replace(/\./g, "/"),
        }));
      const partAnswers = prop.splitLabelledDefinitions.assignments.map((a) => ({
        part_key: a.partKey.replace(/\./g, "/"),
        text: a.excerpt,
      }));
      if (guidePoints.length === 0 || guidePoints.some((pt) => !pt.part_key)) {
        pushFailure(
          prop,
          "REPAIR_GUIDE_INVALID",
          "Split marking points must target exactly the preview destinations.",
          prop.splitLabelledDefinitions.parentKey,
        );
        continue;
      }
      const { error: splitErr } = await supabase.rpc("admin_apply_theory_part_answer_splits", {
        p_question_id: prop.questionId,
        p_model_answer: prop.proposedModelAnswer,
        p_marking_points: guidePoints,
        p_part_answers: partAnswers,
      });
      if (splitErr) {
        pushFailure(
          prop,
          splitErr.code || "REPAIR_FAILED",
          splitErr.message || "Part answer split failed",
          prop.splitLabelledDefinitions.parentKey,
        );
        continue;
      }
      repaired += 1;
      continue;
    }

    const { data: qRow } = await supabase
      .from("questions")
      .select("updated_at")
      .eq("id", prop.questionId)
      .maybeSingle();

    const saved = await approvePaperTheoryAnswerAction({
      paperId: prop.paperId,
      questionId: prop.questionId,
      modelAnswer: prop.proposedModelAnswer,
      points: prop.proposedPoints,
      expectedUpdatedAt: String(qRow?.updated_at ?? new Date().toISOString()),
      questionText: prop.proposedQuestionText ?? undefined,
    });
    if ("error" in saved) {
      pushFailure(prop, saved.error, `Approve failed: ${saved.error}`);
    } else {
      repaired += 1;
    }
  }

  for (const pid of input.paperIds) {
    if (isUuid(pid)) revalidatePath(`${adminRoutes.examPapers}/${pid}`);
  }
  return { ok: true, repaired, skippedApproved, skippedExceptions, failed, failures };
}

/**
 * Staff decision: move the classified group into the parent marking guide.
 * Works for clear numbered-answer collapses and for mixed/ambiguous groups once staff confirms.
 */
export async function applyTheoryStructureAsMarkingPointsAction(input: {
  paperId: string;
  questionId: string;
  parentKey: string;
  allowReplaceApproved?: boolean;
}): Promise<{ ok: true; repaired: true } | { error: "permission" | "invalid" | "saveFailed" | "loadFailed"; message?: string }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !isUuid(input.questionId) || !input.parentKey.trim()) {
    return { error: "invalid" };
  }

  const reviewed = await reviewPaperTheoryGuideRepairsAction([input.paperId]);
  if ("error" in reviewed) return { error: reviewed.error === "permission" ? "permission" : "loadFailed" };
  const prop = reviewed.proposals.find((p) => p.questionId === input.questionId);
  if (!prop) return { error: "invalid", message: "No structure decision is pending for this question." };
  if (prop.isApproved && !input.allowReplaceApproved) {
    return { error: "invalid", message: "This guide is already approved. Check Replace existing approved guide first." };
  }

  const parentKey = input.parentKey.trim().toLowerCase();
  const collapse = prop.collapseSubparts;
  const ambiguous = prop.ambiguousStructureGroup;
  const fromCollapse =
    collapse && collapse.parentKey.toLowerCase() === parentKey
      ? {
          parentKey: collapse.parentKey,
          parentPrompt: collapse.parentPrompt,
          removedSubpartKeys: collapse.removedSubpartKeys,
          marksAreEstimate: collapse.marksAreEstimate,
          proposedModelAnswer:
            (prop.proposedModelAnswer ?? collapse.markerPreview ?? "").trim() || null,
          proposedPoints: prop.proposedPoints.length
            ? prop.proposedPoints
            : [
                {
                  text: `(${collapse.parentKey}) Acceptable answers${
                    collapse.marksAreEstimate
                      ? " (suggested allocation estimate — not an official WAEC maximum)"
                      : ""
                  }: ${collapse.markerPreview.replace(/\s+/g, " ").trim().slice(0, 500)}`,
                  marks: collapse.capCount ? collapse.capCount * 2 : 2,
                  partKey: collapse.parentKey,
                },
              ],
        }
      : null;
  const ambiguousCap = ambiguous ? extractRequestedItemCap(ambiguous.parentPrompt) : null;
  const ambiguousEstimateMarks = ambiguousCap ? ambiguousCap * 2 : 2;
  const fromAmbiguous =
    !fromCollapse && ambiguous && ambiguous.parentKey.toLowerCase() === parentKey
      ? {
          parentKey: ambiguous.parentKey,
          parentPrompt: ambiguous.parentPrompt,
          removedSubpartKeys: ambiguous.entryKeys,
          marksAreEstimate: true,
          proposedModelAnswer: ambiguous.markerPreviewIfCollapsed,
          proposedPoints: [
            ...(prop.proposedPoints ?? []).filter(
              (pt) => !(pt.partKey ?? "").toLowerCase().startsWith(`${parentKey}.`),
            ),
            {
              text: `(${ambiguous.parentKey}) Acceptable answers (suggested allocation estimate: ${ambiguousEstimateMarks} marks — not an official WAEC maximum): ${ambiguous.entryPrompts.join("; ")}`,
              marks: ambiguousEstimateMarks,
              partKey: ambiguous.parentKey,
            },
          ],
        }
      : null;
  const payload = fromCollapse ?? fromAmbiguous;
  if (!payload?.proposedModelAnswer || !payload.proposedPoints.length) {
    return { error: "invalid", message: "Could not build a marking-guide collapse for this group." };
  }

  const supabase = await createSupabaseServerClient();
  const dbKeys = payload.removedSubpartKeys.map((k) => k.replace(/\./g, "/"));
  const parentDbKey = payload.parentKey.replace(/\./g, "/");
  const parentPoint = payload.proposedPoints.find(
    (pt) => (pt.partKey ?? "").toLowerCase() === payload.parentKey.toLowerCase(),
  );
  const parentMarks =
    !payload.marksAreEstimate && parentPoint && Number(parentPoint.marks) > 0
      ? Number(parentPoint.marks)
      : null;
  const guidePoints = payload.proposedPoints.map((pt, index) => ({
    point_text: pt.text,
    marks: pt.marks,
    display_order: index + 1,
    part_key: String(pt.partKey ?? "").replace(/\./g, "/"),
  }));
  if (guidePoints.some((pt) => !pt.part_key) || !guidePoints.some((pt) => pt.part_key === parentDbKey)) {
    return { error: "invalid", message: "Every marking point needs an explicit destination part key." };
  }

  const { error: repairErr } = await supabase.rpc("admin_collapse_theory_answer_subparts", {
    p_question_id: input.questionId,
    p_parent_key: parentDbKey,
    p_remove_keys: dbKeys,
    p_parent_marks: parentMarks,
    p_model_answer: payload.proposedModelAnswer,
    p_marking_points: guidePoints,
  });
  if (repairErr) {
    return { error: "saveFailed", message: repairErr.message || "Collapse repair failed" };
  }
  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return { ok: true, repaired: true };
}

/**
 * Staff decision: keep answer-shaped children as genuine student parts.
 * Durable via a staff-only sentinel on model_answer (stripped from student-facing answer text).
 */
export async function keepTheoryStructureAsSeparatePartsAction(input: {
  paperId: string;
  questionId: string;
  parentKey: string;
}): Promise<{ ok: true } | { error: "permission" | "invalid" | "saveFailed" }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(input.paperId) || !isUuid(input.questionId) || !input.parentKey.trim()) {
    return { error: "invalid" };
  }
  const supabase = await createSupabaseServerClient();
  const { data: row, error: loadErr } = await supabase
    .from("questions")
    .select("model_answer")
    .eq("id", input.questionId)
    .maybeSingle();
  if (loadErr || !row) return { error: "saveFailed" };

  const current = String(row.model_answer ?? "");
  const sentinel = structureKeepSentinel(input.parentKey);
  if (current.includes(sentinel)) {
    revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
    return { ok: true };
  }
  const cleaned = stripStructureKeepSentinels(current);
  const next = cleaned.trim() ? `${cleaned.trim()}\n\n${sentinel}` : sentinel;
  const { error: saveErr } = await supabase
    .from("questions")
    .update({ model_answer: next, updated_at: new Date().toISOString() })
    .eq("id", input.questionId);
  if (saveErr) return { error: "saveFailed" };
  revalidatePath(`${adminRoutes.examPapers}/${input.paperId}`);
  return { ok: true };
}
