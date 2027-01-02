import {
  type ExamPaperPublication,
  type ExamPaperPublishBlocker,
  type ExamPaperQuestionProblem,
  type ExamPaperQuestionReason,
  type ImportPublicationBlocker,
} from "./exam-paper-rules.ts";

const DEFAULT_PAPERS_HOME = "/admin/exam-papers";

const IMPORT_REASONS: Record<ImportPublicationBlocker["reason"], string> = {
  pending: "Imported questions need a decision",
  not_attached: "Imported questions were saved but are not on this paper",
  exclusion_reason: "Skipped import questions need a reason",
  wrong_component: "Imported questions belong to the other paper type",
};

export type PublishBlockerMemberMeta = {
  questionType?: "objective" | "theory" | string | null;
};

export type StructuredPublishBlocker = ExamPaperPublishBlocker & {
  kind: "detail" | "paper" | "question";
  reasonCode?: string;
  questionType?: string | null;
  displayOrder?: number | null;
  sourceNumber?: number | null;
  action?: "resolve_imports";
};

const THEORY_REVIEW_REASONS = new Set([
  "missing_model_answer",
  "missing_marking_points",
  "answer_unconfirmed",
  "ambiguous_prompt_structure",
  "unusable_prompt",
]);

/** Human-readable fallback for server-side error payloads (UI prefers i18n). */
export function formatPublishReasonCode(code: string): string {
  switch (code) {
    case "year":
      return "Missing exam year";
    case "session":
      return "Missing examination session";
    case "paper_type":
      return "Missing paper type";
    case "duration_minutes":
      return "Missing duration";
    case "expected_question_count":
      return "Missing expected question count";
    case "question_selection_rule":
      return "Missing question selection rule";
    case "no_questions":
      return "Paper has no questions";
    case "display_order_gaps":
      return "Question order has gaps";
    case "question_count_mismatch":
      return "Question count does not match expected count";
    case "ineligible_questions":
      return "One or more questions are incomplete";
    case "missing_model_answer":
      return "Missing approved model answer";
    case "missing_marking_points":
      return "Missing approved marking points";
    case "answer_unconfirmed":
      return "Imported answer is not confirmed yet";
    case "unresolved_warnings":
      return "Has unresolved import warnings";
    case "needs_review":
      return "Needs review";
    case "unusable_prompt":
      return "Prompt is empty or unusable";
    case "ambiguous_prompt_structure":
      return "Question structure may reveal answers — classify the listed entries first";
    case "missing_correct_option":
    case "correct_option":
      return "Missing single correct objective option";
    case "too_few_options":
    case "option_count":
      return "Objective question needs at least 2 options";
    case "missing_explanation":
      return "Missing explanation";
    case "subject_mismatch":
      return "Question belongs to a different subject";
    case "question_type":
    case "type_mismatch":
      return "Question type does not match paper type";
    case "inactive_subject":
      return "Subject is inactive";
    case "inactive_topic":
      return "Topic is inactive";
    case "not_deliverable":
      return "Theory question has no deliverable prompt or parts";
    case "archived":
    case "archived_question":
      return "Question is archived";
    case "confirm_questions":
      return "Confirm that all intended questions have been added";
    default:
      return code.replace(/_/g, " ");
  }
}

/** Drop raw readiness / publication JSON that older RPCs embed in PAPER_NOT_READY. */
export function sanitizePublishRpcMessage(message?: string | null): string | undefined {
  if (!message) return undefined;
  const cleaned = message.replace(/^PAPER_NOT_READY:?\s*/i, "").trim();
  if (!cleaned) return undefined;
  if (cleaned.startsWith("{") || cleaned.startsWith("[")) return undefined;
  if (cleaned === "not_publishable" || cleaned === "not_ready") return undefined;
  return cleaned;
}

export function questionProblemLabel(problem: Pick<ExamPaperQuestionProblem, "sourceNumber" | "displayOrder">): string {
  if (problem.sourceNumber != null) return `Q${problem.sourceNumber}`;
  if (problem.displayOrder != null) return `Position ${problem.displayOrder}`;
  return "Question";
}

export function primaryProblemReason(reasons: readonly string[]): string {
  return reasons[0] ?? "ineligible_questions";
}

export function questionFixHref(
  paperId: string,
  problem: Pick<ExamPaperQuestionProblem, "questionId" | "reasons">,
  meta?: PublishBlockerMemberMeta,
  papersHome: string = DEFAULT_PAPERS_HOME,
): string {
  const reasons = problem.reasons ?? [];
  const isTheory =
    meta?.questionType === "theory" || reasons.some((reason) => THEORY_REVIEW_REASONS.has(reason));
  if (isTheory && reasons.includes("ambiguous_prompt_structure")) {
    return `${papersHome}/${paperId}?tab=questions&memberFilter=attention#paper-answers-review`;
  }
  if (isTheory && reasons.some((reason) => THEORY_REVIEW_REASONS.has(reason))) {
    return `${papersHome}/${paperId}?tab=questions&memberFilter=attention#paper-answer-${problem.questionId}`;
  }
  if (problem.questionId) {
    return `${papersHome}/${paperId}?tab=questions&memberFilter=attention#question-${problem.questionId}`;
  }
  return `${papersHome}/${paperId}?tab=questions&memberFilter=attention#paper-questions`;
}

export function detailFixHref(paperId: string, field: string, papersHome: string = DEFAULT_PAPERS_HOME): string {
  if (field === "questionSelectionRule") return `${papersHome}/${paperId}?tab=details#paper-sections`;
  return `${papersHome}/${paperId}?tab=details&edit=1#${field}`;
}

export function groupProblemsByReason(problems: ExamPaperQuestionProblem[]): Map<string, ExamPaperQuestionProblem[]> {
  const groups = new Map<string, ExamPaperQuestionProblem[]>();
  for (const problem of problems) {
    const reason = primaryProblemReason(problem.reasons);
    const list = groups.get(reason) ?? [];
    list.push(problem);
    groups.set(reason, list);
  }
  return groups;
}

/** Build the same blocker list the publish UI and failed publish action share. */
export function buildPublicationBlockers(input: {
  paperId: string;
  publication: Pick<ExamPaperPublication, "missingDetails" | "paperIssues" | "problems" | "memberCount" | "importBlockers">;
  memberMetaById?: ReadonlyMap<string, PublishBlockerMemberMeta>;
  papersHome?: string;
  /** Extra theory structure findings that the SQL check may not yet report. */
  extraStructureBlockers?: StructuredPublishBlocker[];
}): { summary?: string; blockers: StructuredPublishBlocker[] } {
  const papersHome = input.papersHome ?? DEFAULT_PAPERS_HOME;
  const blockers: StructuredPublishBlocker[] = [];
  const detailAnchors: Record<string, string> = {
    year: "year",
    session: "session",
    paper_type: "paperType",
    duration_minutes: "durationMinutes",
    expected_question_count: "expectedQuestionCount",
    question_selection_rule: "questionSelectionRule",
  };

  for (const field of input.publication.missingDetails) {
    blockers.push({
      kind: "detail",
      reasonCode: field,
      reason: formatPublishReasonCode(field),
      href: detailFixHref(input.paperId, detailAnchors[field] ?? "subjectId", papersHome),
    });
  }

  for (const issue of input.publication.paperIssues) {
    if (issue === "confirm_questions") continue;
    blockers.push({
      kind: "paper",
      reasonCode: issue,
      reason: formatPublishReasonCode(issue),
      href:
        issue === "no_questions" || issue === "display_order_gaps"
          ? `${papersHome}/${input.paperId}?tab=questions#paper-questions`
          : detailFixHref(input.paperId, detailAnchors[issue] ?? "subjectId", papersHome),
    });
  }

  // One line per document and reason. The page lists the questions and what to do with each.
  const imports = new Map<string, ImportPublicationBlocker[]>();
  for (const item of input.publication.importBlockers ?? []) {
    const key = `${item.batchId}:${item.reason}`;
    imports.set(key, [...(imports.get(key) ?? []), item]);
  }
  for (const items of imports.values()) {
    const numbers = items.map((item) => `Q${item.number}`);
    blockers.push({
      kind: "paper",
      reasonCode: `import_${items[0].reason}`,
      reason: `${IMPORT_REASONS[items[0].reason]}${items[0].filename ? ` (${items[0].filename})` : ""}: ${numbers.slice(0, 8).join(", ")}${numbers.length > 8 ? ` and ${numbers.length - 8} more` : ""}`,
      href: `${papersHome}/${input.paperId}?tab=questions&memberFilter=attention#import-problems`,
      action: "resolve_imports",
    });
  }

  const problems = input.publication.problems ?? [];
  if (problems.length) {
    const summary = `${problems.length} of ${input.publication.memberCount} questions need attention`;
    for (const problem of problems) {
      const meta = input.memberMetaById?.get(problem.questionId);
      const label = questionProblemLabel(problem);
      const reasonCode = primaryProblemReason(problem.reasons);
      const typeLabel = meta?.questionType ? String(meta.questionType) : undefined;
      const reasonText = (problem.reasons ?? []).map(formatPublishReasonCode).join("; ") || formatPublishReasonCode(reasonCode);
      blockers.push({
        kind: "question",
        reasonCode,
        reason: typeLabel ? `${label} · ${typeLabel}: ${reasonText}` : `${label}: ${reasonText}`,
        questionId: problem.questionId,
        questionLabel: label,
        questionType: typeLabel ?? null,
        displayOrder: problem.displayOrder,
        sourceNumber: problem.sourceNumber,
        href: questionFixHref(input.paperId, problem, meta, papersHome),
      });
    }
    for (const extra of input.extraStructureBlockers ?? []) blockers.push(extra);
    return { summary, blockers };
  }

  for (const extra of input.extraStructureBlockers ?? []) blockers.push(extra);
  return {
    summary: blockers.length ? blockers.map((b) => b.reason).slice(0, 3).join("; ") : undefined,
    blockers,
  };
}

export function publicationHasBlockingIssues(
  publication: Pick<ExamPaperPublication, "missingDetails" | "paperIssues" | "problems" | "publishable" | "importBlockers">,
): boolean {
  if (publication.missingDetails.length) return true;
  if (publication.problems.length || publication.importBlockers?.length) return true;
  return publication.paperIssues.some((issue) => issue !== "confirm_questions");
}

export function isKnownQuestionReason(code: string): code is ExamPaperQuestionReason {
  return (
    code === "subject_mismatch" ||
    code === "inactive_subject" ||
    code === "inactive_topic" ||
    code === "question_type" ||
    code === "archived_question" ||
    code === "missing_explanation" ||
    code === "option_count" ||
    code === "correct_option" ||
    code === "missing_model_answer" ||
    code === "missing_marking_points" ||
    code === "answer_unconfirmed" ||
    code === "unresolved_warnings" ||
    code === "needs_review" ||
    code === "unusable_prompt" ||
    code === "ambiguous_prompt_structure"
  );
}
