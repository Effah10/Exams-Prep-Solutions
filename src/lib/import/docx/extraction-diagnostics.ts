import type { ExtractionResult } from "./extract.ts";
import type { PaperExtractionResult } from "./paper.ts";
import type { TheoryExtractionResult } from "./theory.ts";
import type { Block } from "./wordml.ts";

export type ExtractionDiagnostics = {
  sourceImagesDetected: number;
  imagesExtracted: number;
  imagesAssociated: number;
  tablesDetected: number;
  tablesExtracted: number;
  mathematicalObjectsDetected: number;
  unsupportedElements: number;
  unassociatedMediaRefs: number;
  incompleteQuestions: number;
};

function countMath(blocks: Block[]) {
  let count = 0;
  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    for (const run of block.runs) if (run.equation) count += 1;
  }
  return count;
}

function objectiveAssociated(result: ExtractionResult) {
  return (result.questions ?? []).reduce((sum, question) => sum + (question.assets?.length ?? 0), 0);
}

function theoryAssociated(result: TheoryExtractionResult) {
  return (result.questions ?? []).reduce((sum, question) => sum + (question.assets?.length ?? 0), 0);
}

function incompleteObjective(result: ExtractionResult) {
  return (result.questions ?? []).filter((question) =>
    question.warnings.some((warning) => warning.severity === "error" && warning.code === "unsupported_content"),
  ).length;
}

function incompleteTheory(result: TheoryExtractionResult) {
  return (result.questions ?? []).filter((question) =>
    question.warnings.some((warning) => warning.severity === "error"),
  ).length;
}

/**
 * Compare source Word blocks with staged extraction so missing diagrams/tables
 * surface as review diagnostics instead of silent omissions.
 */
export function buildExtractionDiagnostics(
  blocks: Block[],
  paper: PaperExtractionResult,
): ExtractionDiagnostics {
  const mediaRefs = blocks.flatMap((block) => block.mediaRefs);
  const tablesDetected = blocks.filter((block) => block.kind === "table").length;
  const unsupportedElements = blocks.reduce((sum, block) => sum + block.unsupported.length, 0);
  const mathematicalObjectsDetected = countMath(blocks);

  let imagesAssociated = 0;
  let tablesExtracted = 0;
  let incompleteQuestions = 0;
  const associatedKeys = new Set<string>();

  for (const section of paper.sections) {
    if (section.kind === "objective") {
      imagesAssociated += objectiveAssociated(section.extraction);
      incompleteQuestions += incompleteObjective(section.extraction);
      for (const question of section.extraction.questions) {
        for (const asset of question.assets ?? []) associatedKeys.add(`${asset.paragraph}:${asset.embedId ?? asset.key}`);
        const blob = `${question.questionText}\n${question.explanation ?? ""}`;
        tablesExtracted += blob.split(":::eps-table ").length - 1;
      }
    } else {
      imagesAssociated += theoryAssociated(section.extraction);
      incompleteQuestions += incompleteTheory(section.extraction);
      for (const question of section.extraction.questions) {
        for (const asset of question.assets ?? []) associatedKeys.add(`${asset.paragraph}:${asset.embedId ?? asset.key}`);
        tablesExtracted += JSON.stringify(question).split(":::eps-table ").length - 1;
      }
    }
  }

  const imagesExtracted = mediaRefs.filter((ref) => Boolean(ref.embedId)).length;
  const unassociatedMediaRefs = mediaRefs.filter((ref) => {
    if (!ref.embedId) return true;
    const exact = `${ref.paragraph}:${ref.embedId}`;
    if (associatedKeys.has(exact)) return false;
    return ![...associatedKeys].some((item) => item.includes(`:${ref.embedId}`) || item.startsWith(`${ref.paragraph}:`));
  }).length;

  return {
    sourceImagesDetected: mediaRefs.length,
    imagesExtracted,
    imagesAssociated,
    tablesDetected,
    tablesExtracted,
    mathematicalObjectsDetected,
    unsupportedElements,
    unassociatedMediaRefs,
    incompleteQuestions,
  };
}
