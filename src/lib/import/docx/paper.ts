import { extractQuestions, type ExtractionResult } from "./extract.ts";
import { extractTheory, type TheoryExtractionResult } from "./theory.ts";
import type { Block, Paragraph } from "./wordml.ts";

export type PaperSection =
  | { kind: "objective"; heading: { text: string; paragraph: number } | null; extraction: ExtractionResult }
  | { kind: "theory"; heading: { text: string; paragraph: number } | null; extraction: TheoryExtractionResult };

export type PaperExtractionResult = {
  format: "paper-sections-prototype-v1";
  sections: PaperSection[];
  warnings: { code: "section_boundary_ambiguous"; message: string; paragraphs?: number[] }[];
  summary: { objectiveQuestions: number; theoryQuestions: number; sectionKinds: PaperSection["kind"][] };
};

const objectiveHeading = (block: Block): block is Paragraph =>
  block.kind === "paragraph" && /^\s*OBJECTIVE(?:\s+TEST)?\s*$/i.test(block.text);
const theoryHeading = (block: Block): block is Paragraph =>
  block.kind === "paragraph" && /^\s*(?:THEORY|ESSAY)(?:\s+TEST)?\s*$/i.test(block.text);

/**
 * Prototype section router over the same validated Word blocks used by the production objective
 * importer. It does not mutate or persist anything.
 */
export function extractPaperSections(blocks: Block[]): PaperExtractionResult {
  const objective = blocks.find(objectiveHeading) ?? null;
  const theory = blocks.find(theoryHeading) ?? null;
  const warnings: PaperExtractionResult["warnings"] = [];
  const sections: PaperSection[] = [];

  if (objective && theory && objective.index < theory.index) {
    const objectiveBlocks = blocks.filter((block) => block.index < theory.index);
    const theoryBlocks = blocks.filter((block) => block.index >= theory.index);
    sections.push({
      kind: "objective",
      heading: { text: objective.text.trim(), paragraph: objective.index },
      extraction: extractQuestions(objectiveBlocks),
    });
    sections.push({
      kind: "theory",
      heading: { text: theory.text.trim(), paragraph: theory.index },
      extraction: extractTheory(theoryBlocks, blocks),
    });
  } else if (theory && !objective) {
    sections.push({
      kind: "theory",
      heading: { text: theory.text.trim(), paragraph: theory.index },
      extraction: extractTheory(blocks),
    });
  } else if (objective && !theory) {
    sections.push({
      kind: "objective",
      heading: { text: objective.text.trim(), paragraph: objective.index },
      extraction: extractQuestions(blocks),
    });
  } else {
    warnings.push({
      code: "section_boundary_ambiguous",
      message: objective && theory
        ? "The theory heading appears before the objective heading; confirm section boundaries manually."
        : "No explicit Objective or Theory heading was detected; the document remains on the existing objective review path.",
      paragraphs: [objective?.index, theory?.index].filter((value): value is number => value !== undefined),
    });
    sections.push({ kind: "objective", heading: objective ? { text: objective.text.trim(), paragraph: objective.index } : null, extraction: extractQuestions(blocks) });
  }

  return {
    format: "paper-sections-prototype-v1",
    sections,
    warnings,
    summary: {
      objectiveQuestions: sections.filter((section) => section.kind === "objective").reduce((total, section) => total + section.extraction.summary.questions, 0),
      theoryQuestions: sections.filter((section) => section.kind === "theory").reduce((total, section) => total + section.extraction.summary.questions, 0),
      sectionKinds: sections.map((section) => section.kind),
    },
  };
}
