import { isImportWarningResolved } from "./warning-identity.ts";
import {
  type TheoryApproval,
  type TheoryContentPart,
  type TheoryContentTree,
  type TheoryRubricPoint,
  type TheoryWorkingTree,
} from "./theory-stage.ts";

export type TheoryDisplayStatus = "blocked" | "needs_review" | "ready" | "saved" | "skipped";

type ReviewNode = {
  key: string;
  parent: string | null;
  prompt: string;
  suggestion: { text: string }[] | null;
};

function reviewNodes(tree: TheoryContentTree): ReviewNode[] {
  const list: ReviewNode[] = [];
  const walk = (
    prompt: string,
    key: string,
    parent: string | null,
    suggestion: TheoryContentTree["suggestion"],
    parts: TheoryContentPart[],
  ) => {
    list.push({
      key,
      parent,
      prompt: prompt.trim(),
      suggestion: suggestion ? suggestion.blocks.map((block) => ({ text: block.text })) : null,
    });
    for (const part of parts) walk(part.prompt, part.stableKey, key === "" ? null : key, part.suggestion, part.parts);
  };
  walk(tree.prompt, "", null, tree.suggestion, tree.parts);
  return list;
}

function nodeKey(stableKey: string) {
  const key = stableKey.trim();
  return key === "" || key === "root" ? "" : key;
}

function approvalKey(nodeKeyValue: string) {
  return nodeKeyValue === "" ? "root" : nodeKeyValue;
}

/** Same text as public.theory_import_prompt_context. */
export function theoryPromptContext(tree: TheoryContentTree, stableKey: string) {
  const key = nodeKey(stableKey);
  const byKey = new Map(reviewNodes(tree).map((node) => [node.key, node]));
  const chain: string[] = [];
  let current = key;
  for (let guard = 0; guard <= 12; guard += 1) {
    const node = byKey.get(current);
    if (!node) break;
    chain.unshift(node.prompt);
    if (current === "") break;
    current = node.parent ?? "";
  }
  return chain.join("\n");
}

/** Same text as public.theory_import_suggestion_revision. */
export function theorySuggestionRevision(tree: TheoryContentTree, stableKey: string): string {
  const key = nodeKey(stableKey);
  const text = (reviewNodes(tree).find((node) => node.key === key)?.suggestion ?? []).map((block) => block.text).join("\n");
  return `${theoryPromptContext(tree, stableKey)}\n${text}`;
}

/** Same text as public.theory_import_rubric_revision. */
export function theoryRubricRevision(tree: TheoryContentTree, rubric: TheoryRubricPoint[]) {
  return rubric.map((point, index) => {
    const part = (point.partKey ?? "").trim();
    const marks = Number.isFinite(point.marks) ? String(point.marks) : "";
    return `${index + 1}\n${part}\n${(point.pointText ?? "").trim()}\n${marks}\n${theoryPromptContext(tree, part === "" ? "root" : part)}\n`;
  }).join("");
}

export function currentSuggestionApproval(tree: TheoryContentTree, approval: TheoryApproval | null | undefined, stableKey: string) {
  if (!approval?.revision) return null;
  return approval.revision === theorySuggestionRevision(tree, stableKey) ? approval : null;
}

export function currentRubricApproval(tree: TheoryContentTree, rubric: TheoryRubricPoint[], approval: TheoryApproval | null | undefined) {
  if (!approval?.revision) return null;
  return approval.revision === theoryRubricRevision(tree, rubric) ? approval : null;
}

export function pendingSuggestionKeys(extracted: TheoryContentTree, working: TheoryWorkingTree) {
  const extractedKeys = new Set(reviewNodes(extracted).filter((node) => node.suggestion).map((node) => node.key));
  const keys: string[] = [];
  for (const node of reviewNodes(working)) {
    if (!node.suggestion || !extractedKeys.has(node.key)) continue;
    const key = approvalKey(node.key);
    if (!currentSuggestionApproval(working, working.approvals[key], key)) keys.push(key);
  }
  return keys;
}

export function rubricReviewPending(tree: TheoryWorkingTree) {
  const points = tree.rubric.filter((point) => point.pointText.trim() && point.marks > 0);
  if (!points.length) return false;
  return !currentRubricApproval(tree, tree.rubric, tree.rubricApproval);
}

export function theoryReviewBlocked(
  warnings: { code: string; severity: string; message?: string; paragraphs?: number[] | null }[],
  resolvedWarnings: string[],
) {
  return warnings.some(
    (warning) =>
      !isImportWarningResolved(warning, resolvedWarnings) &&
      (warning.severity === "error" || warning.code === "prompt_answer_scope_mismatch"),
  );
}

export function theoryDisplayStatus(item: {
  reviewState: string;
  warnings: { code: string; severity: string; message?: string; paragraphs?: number[] | null }[];
  resolvedWarnings: string[];
  sectionPaperId: string | null;
  theory: TheoryWorkingTree | null;
  theoryExtracted: TheoryContentTree | null;
  /** Unresolved paper-number collision blocks Ready until reuse or an explicit decision. */
  paperNumberOccupied?: boolean;
  hasUnresolvedExactMatch?: boolean;
}): TheoryDisplayStatus {
  if (item.reviewState === "excluded") return "skipped";
  if (theoryReviewBlocked(item.warnings, item.resolvedWarnings)) return "blocked";
  const suggestionsPending = item.theory && item.theoryExtracted ? pendingSuggestionKeys(item.theoryExtracted, item.theory).length > 0 : false;
  if (suggestionsPending) return "needs_review";
  if (item.reviewState === "saved") return "saved";
  if (!item.sectionPaperId) return "needs_review";
  if (item.paperNumberOccupied || item.hasUnresolvedExactMatch) return "needs_review";
  return "ready";
}
