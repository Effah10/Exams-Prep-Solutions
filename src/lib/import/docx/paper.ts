import {
  OBJECTIVE_SECTION_HEADING,
  paperContentKind,
  looksLikeTheoryPrompt,
  THEORY_SECTION_HEADING,
  type PaperContentKind,
} from "./content-kinds.ts";
import { buildExtractionDiagnostics, type ExtractionDiagnostics } from "./extraction-diagnostics.ts";
import { extractQuestions, type ExtractionResult } from "./extract.ts";
import { extractTheory, type TheoryExtractionResult } from "./theory.ts";
import type { Block, Paragraph } from "./wordml.ts";

export type PaperSection =
  | { kind: "objective"; heading: { text: string; paragraph: number } | null; extraction: ExtractionResult }
  | { kind: "theory"; heading: { text: string; paragraph: number } | null; extraction: TheoryExtractionResult };

export type PaperSectionWarningCode =
  | "section_boundary_ambiguous"
  | "theory_prompts_in_objective"
  | "mixed_content_unsplit";

export type PaperExtractionResult = {
  format: "paper-sections-prototype-v1";
  sections: PaperSection[];
  warnings: { code: PaperSectionWarningCode; message: string; paragraphs?: number[] }[];
  contentKind: PaperContentKind | null;
  summary: {
    objectiveQuestions: number;
    theoryQuestions: number;
    sectionKinds: PaperSection["kind"][];
    diagnostics?: ExtractionDiagnostics;
  };
  /** Plain paragraph text from the start of the document, for heading-based checks only. */
  documentHead?: string;
};

const DOCUMENT_HEAD_CHARS = 20000;

function documentHead(blocks: Block[]): string {
  let out = "";
  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    const text = block.text.trim();
    if (!text) continue;
    out += `${text}\n`;
    if (out.length >= DOCUMENT_HEAD_CHARS) break;
  }
  return out.slice(0, DOCUMENT_HEAD_CHARS);
}

const objectiveHeading = (block: Block): block is Paragraph =>
  block.kind === "paragraph" && OBJECTIVE_SECTION_HEADING.test(block.text.trim());
const theoryHeading = (block: Block): block is Paragraph =>
  block.kind === "paragraph" && THEORY_SECTION_HEADING.test(block.text.trim());

const OPTION_LINE = /^\s*[A-E][.)]\s+\S/;
const IMPLICIT_THEORY_START = /^\s*(?:Q(?:uestion)?\s*)?1\.\s*\(a\)/i;
const THEORY_SUBPART_SIGNAL = /^\s*(?:\([b-h]\)|\((?:ii|iii|iv)\)|2\.\s*\(a\))/i;

/**
 * When a combined paper omits an explicit "THEORY" heading, objective MCQs often end
 * and structured theory starts at "1. (a) …" followed by "(b)" / "(ii)" / "2.(a)".
 */
function findImplicitTheoryStart(blocks: Block[]): Paragraph | null {
  let seenOptions = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.kind !== "paragraph") continue;
    const text = block.text.trim();
    if (!text) continue;
    if (OPTION_LINE.test(text)) {
      seenOptions += 1;
      continue;
    }
    if (seenOptions >= 4 && IMPLICIT_THEORY_START.test(text)) {
      let nextOptions = 0;
      let nextTheorySignals = 0;
      let inspected = 0;
      for (let j = i + 1; j < blocks.length && inspected < 20; j += 1) {
        const probe = blocks[j];
        if (probe.kind !== "paragraph") continue;
        const pText = probe.text.trim();
        if (!pText) continue;
        inspected += 1;
        if (OPTION_LINE.test(pText)) nextOptions += 1;
        if (THEORY_SUBPART_SIGNAL.test(pText)) nextTheorySignals += 1;
      }
      if (nextTheorySignals >= 1 && nextOptions < 3) return block;
    }
  }
  return null;
}

/**
 * Prototype section router over the same validated Word blocks used by the production objective
 * importer. It does not mutate or persist anything.
 */
export function extractPaperSections(
  blocks: Block[],
  options: { declaredKind?: "objective" | "theory" } = {},
): PaperExtractionResult {
  const objective = blocks.find(objectiveHeading) ?? null;
  const theory = blocks.find(theoryHeading) ?? null;
  const warnings: PaperExtractionResult["warnings"] = [];
  const sections: PaperSection[] = [];

  // A component the administrator declared as theory (for example English Paper 2 Section A)
  // has no "THEORY" heading of its own; the declaration routes it, headings still win.
  if (!objective && !theory && options.declaredKind === "theory") {
    sections.push({ kind: "theory", heading: null, extraction: extractTheory(blocks) });
  } else if (objective && theory && objective.index < theory.index) {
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
    const implicitTheory = findImplicitTheoryStart(blocks.filter((block) => block.index > objective.index));
    if (implicitTheory) {
      sections.push({
        kind: "objective",
        heading: { text: objective.text.trim(), paragraph: objective.index },
        extraction: extractQuestions(blocks.filter((block) => block.index < implicitTheory.index)),
      });
      sections.push({
        kind: "theory",
        heading: null,
        extraction: extractTheory(blocks.filter((block) => block.index >= implicitTheory.index), blocks),
      });
    } else {
      sections.push({
        kind: "objective",
        heading: { text: objective.text.trim(), paragraph: objective.index },
        extraction: extractQuestions(blocks),
      });
    }
  } else {
    const implicitTheory = !objective && !theory ? findImplicitTheoryStart(blocks) : null;
    if (implicitTheory) {
      sections.push({
        kind: "objective",
        heading: null,
        extraction: extractQuestions(blocks.filter((block) => block.index < implicitTheory.index)),
      });
      sections.push({
        kind: "theory",
        heading: null,
        extraction: extractTheory(blocks.filter((block) => block.index >= implicitTheory.index), blocks),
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
  }

  const objectiveSection = sections.find((section) => section.kind === "objective");
  if (objectiveSection?.kind === "objective") {
    const theoryInOptions = objectiveSection.extraction.questions.flatMap((question) =>
      question.options.filter((option) => looksLikeTheoryPrompt(option.text)).map((option) => ({ question: question.sourceNumber ?? question.sequence, label: option.label })),
    );
    if (theoryInOptions.length) {
      warnings.push({
        code: "theory_prompts_in_objective",
        message:
          theoryInOptions.length === 1
            ? `Question ${theoryInOptions[0].question} has an option that reads like a theory prompt. Split the document or confirm section boundaries before saving.`
            : `${theoryInOptions.length} objective questions have options that read like theory prompts (e.g. question ${theoryInOptions[0].question} option ${theoryInOptions[0].label}). The file may be mixed theory and objective content.`,
      });
    }
    if (!sections.some((section) => section.kind === "theory") && theoryInOptions.length >= 3) {
      warnings.push({
        code: "mixed_content_unsplit",
        message:
          "Several theory-style prompts appear inside objective options. Link a Mixed exam paper or re-upload a file split into objective and theory sections.",
      });
    }
  }

  const sectionKinds = sections.map((section) => section.kind);
  const result: PaperExtractionResult = {
    format: "paper-sections-prototype-v1",
    sections,
    warnings,
    contentKind: paperContentKind(sectionKinds),
    summary: {
      objectiveQuestions: sections.filter((section) => section.kind === "objective").reduce((total, section) => total + section.extraction.summary.questions, 0),
      theoryQuestions: sections.filter((section) => section.kind === "theory").reduce((total, section) => total + section.extraction.summary.questions, 0),
      sectionKinds,
    },
    documentHead: documentHead(blocks),
  };
  result.summary.diagnostics = buildExtractionDiagnostics(blocks, result);
  return result;
}
