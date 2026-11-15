import { runsToRich, type PaperSuggestion, type Severity } from "./extract.ts";
import { isRecoverableImageMime, mimeForMediaPath } from "./media.ts";
import type { Block, Paragraph, Run, Unsupported } from "./wordml.ts";

export type TheoryWarningCode =
  | "ambiguous_boundary"
  | "missing_suggested_answer"
  | "numbering_gap"
  | "prompt_answer_scope_mismatch"
  | "unsupported_content";

export type TheoryWarning = {
  code: TheoryWarningCode;
  severity: Severity;
  message: string;
  paragraphs?: number[];
};

export type TheorySourceLocation = { startParagraph: number; endParagraph: number };

export type TheoryContentBlock = {
  kind: "heading" | "paragraph" | "list_item";
  text: string;
  paragraph: number;
  listLabel: string | null;
  unsupported: Unsupported[];
};

export type SuggestedAnswer = {
  heading: TheoryContentBlock | null;
  blocks: TheoryContentBlock[];
  source: TheorySourceLocation;
};

export type TheoryPart = {
  label: string;
  prompt: string;
  promptParagraphs: number[];
  parts: TheoryPart[];
  suggestedAnswer: SuggestedAnswer | null;
  warnings: TheoryWarning[];
  source: TheorySourceLocation;
};

export type ExtractedTheoryAsset = {
  key: string;
  paragraph: number;
  embedId: string;
  path: string;
  mime: string;
  role: "question" | "shared";
  alt: string;
  recoverable: boolean;
};

export type ExtractedTheoryQuestion = {
  sequence: number;
  sourceNumber: number | null;
  sourceLabel: string | null;
  numbering: "word_list" | "typed";
  section: string | null;
  prompt: string;
  promptParagraphs: number[];
  parts: TheoryPart[];
  suggestedAnswer: SuggestedAnswer | null;
  warnings: TheoryWarning[];
  unsupported: Unsupported[];
  /** Recoverable prompt/shared figures; answer-sheet blanks are omitted. */
  assets?: ExtractedTheoryAsset[];
  source: TheorySourceLocation;
  reviewStatus: "needs_confirmation" | "needs_attention" | "blocked";
};

export type TheorySection = {
  label: string;
  title: string | null;
  headingParagraph: number;
  titleParagraph: number | null;
  sharedPrompts: TheoryContentBlock[];
};

export type TheoryExtractionResult = {
  format: "numbered-theory-prototype-v1";
  heading: { text: string; paragraph: number } | null;
  paperSuggestions: PaperSuggestion[];
  sections: TheorySection[];
  sharedPrompts: TheoryContentBlock[];
  questions: ExtractedTheoryQuestion[];
  documentWarnings: TheoryWarning[];
  summary: {
    paragraphs: number;
    questions: number;
    parts: number;
    suggestedAnswers: number;
    ambiguousItems: number;
    unsupportedItems: number;
    byStatus: Record<ExtractedTheoryQuestion["reviewStatus"], number>;
  };
};

type MutableAnswer = { heading: TheoryContentBlock | null; blocks: TheoryContentBlock[] };
type MutablePart = {
  label: string;
  prompt: string;
  promptParagraphs: number[];
  parts: MutablePart[];
  warnings: TheoryWarning[];
  answer: MutableAnswer;
  firstParagraph: number;
  lastParagraph: number;
};

const SECTION_HEADING = /^SECTION\s+([A-Z0-9]+)\b/i;
/** Typed stems such as "1. …", "Q1. …", or "Question 2. …". */
const TYPED_MAIN = /^\s*(?:Q(?:uestion)?\s*)?(\d{1,3})[.)]\s+(.+)$/i;
/** Explicit "QUESTION 2" / "THEORY QUESTION 3" headings used in some WASSCE packs. */
const QUESTION_HEADING = /^\s*(?:THEORY\s+)?QUESTION\s+(\d{1,3})\b(?:\s*[:.\-–—]\s*|\s+|$)/i;
const COMMAND = /\b(discuss|differentiate|define|explain|highlight|identify|justify|list|mention|outline|state|suggest|distinguish|calculate|express|draw)\b/i;
/** Matches bare "THEORY"/"ESSAY TEST" and subject-prefixed titles like "Government 1993 - Theory". */
const THEORY_HEADING =
  /^\s*(?:[\w .,'()/-]+?\s+)?(?:(?:19|20)\d{2}\s*[-–:]?\s*)?(?:THEORY|ESSAY)(?:\s+(?:TEST|QUESTIONS?))?\s*$/i;

const plain = (p: Paragraph) => p.text.replace(/\s+/g, " ").trim();
const hasText = (value: string) => /[\p{L}\p{N}]/u.test(value);
const allFormatted = (p: Paragraph) => {
  const runs = p.runs.filter((run) => hasText(run.text));
  return runs.length > 0 && runs.every((run) => run.bold || run.italic);
};

/**
 * Answer prefaces such as "…discussed below:" or "…include the following:" must not
 * stay in the student prompt when the real marking points follow as a separate list.
 */
export function looksLikeAnswerLeadIn(text: string): boolean {
  const value = text.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
  if (!value || /\?\s*$/.test(value)) return false;
  if (COMMAND.test(value) && value.length > 80) return false;
  if (/\b(?:discussed|explained|outlined|listed|presented|attributed)\s+below\b/i.test(value)) return true;
  if (/\binclude(?:s|d)?\s+the\s+following\b/i.test(value)) return true;
  if (/\b(?:are|were)\s+some\s+(?:of\s+the\s+)?(?:functions|features|factors|points|measures|roles|duties|limitations)\b/i.test(value)) return true;
  if (
    /^(?:the\s+)?(?:following|points?|measures?|functions?|factors?|features?|roles?|duties)\b/i.test(value) &&
    /:\s*$/.test(value)
  ) {
    return true;
  }
  return false;
}

function dropChars(runs: Run[], count: number): Run[] {
  const out: Run[] = [];
  let remaining = count;
  for (const run of runs) {
    if (remaining >= run.text.length) {
      remaining -= run.text.length;
      continue;
    }
    out.push({ ...run, text: run.text.slice(remaining) });
    remaining = 0;
  }
  return out;
}

function contentBlock(block: Block, kind?: TheoryContentBlock["kind"], runs?: Run[]): TheoryContentBlock {
  if (block.kind === "table") {
    return { kind: "paragraph", text: block.text, paragraph: block.index, listLabel: null, unsupported: block.unsupported };
  }
  return {
    kind: kind ?? (block.list ? "list_item" : allFormatted(block) ? "heading" : "paragraph"),
    text: runsToRich(runs ?? block.runs),
    paragraph: block.index,
    listLabel: block.list?.label ?? null,
    unsupported: block.unsupported,
  };
}

type Marker = { label: string; level: "letter" | "roman"; consumed: number };

function leadingMarkers(text: string): Marker[] {
  const markers: Marker[] = [];
  let offset = 0;
  let rest = text;
  for (let count = 0; count < 2; count += 1) {
    const roman = /^\s*(?:\((i{1,3}|iv|v|vi{0,3}|ix|x)\)|((?:i{1,3}|iv|v|vi{0,3}|ix|x))\.)\s*/i.exec(rest);
    const letter = /^\s*(?:\(([a-h])\)|([a-h])\.)\s*/i.exec(rest);
    const match = roman ?? letter;
    if (!match) break;
    const label = (match[1] ?? match[2]).toLowerCase();
    markers.push({ label, level: roman ? "roman" : "letter", consumed: offset + match[0].length });
    offset += match[0].length;
    rest = text.slice(offset);
  }
  return markers;
}

function listMarker(block: Paragraph): Marker | null {
  const format = block.list?.format;
  if (!format || !block.list) return null;
  const label = block.list.label.replace(/[.()\s]/g, "").toLowerCase();
  if (format === "lowerRoman" || format === "upperRoman") return { label, level: "roman", consumed: 0 };
  if (format === "lowerLetter" || format === "upperLetter") return { label, level: "letter", consumed: 0 };
  return null;
}

function countParts(parts: TheoryPart[]): number {
  return parts.reduce((total, part) => total + 1 + countParts(part.parts), 0);
}

function answerFrom(answer: MutableAnswer): SuggestedAnswer | null {
  const all = [answer.heading, ...answer.blocks].filter((block): block is TheoryContentBlock => Boolean(block));
  if (!all.length) return null;
  return {
    heading: answer.heading,
    blocks: answer.blocks,
    source: { startParagraph: all[0].paragraph, endParagraph: all[all.length - 1].paragraph },
  };
}

function freezePart(part: MutablePart): TheoryPart {
  return {
    label: part.label,
    prompt: part.prompt,
    promptParagraphs: part.promptParagraphs,
    parts: part.parts.map(freezePart),
    suggestedAnswer: answerFrom(part.answer),
    warnings: part.warnings,
    source: { startParagraph: part.firstParagraph, endParagraph: part.lastParagraph },
  };
}

function newPart(label: string, prompt: string, paragraph: number): MutablePart {
  return {
    label,
    prompt,
    promptParagraphs: [paragraph],
    parts: [],
    answer: { heading: null, blocks: [] },
    warnings: [],
    firstParagraph: paragraph,
    lastParagraph: paragraph,
  };
}

function addAnswer(target: { answer: MutableAnswer; lastParagraph: number }, block: TheoryContentBlock) {
  if (!target.answer.heading && (block.kind === "heading" || (block.kind === "paragraph" && block.text.length <= 100))) {
    target.answer.heading = { ...block, kind: "heading" };
  } else {
    target.answer.blocks.push(block);
  }
  target.lastParagraph = block.paragraph;
}

function questionFamily(blocks: Block[]): { key: string; paragraphs: Set<number> } | null {
  const groups = new Map<string, Paragraph[]>();
  for (const block of blocks) {
    if (block.kind !== "paragraph" || !block.list || block.list.level !== 0 || !["decimal", "decimalZero"].includes(block.list.format)) continue;
    const key = `${block.list.numId}:${block.list.level}`;
    groups.set(key, [...(groups.get(key) ?? []), block]);
  }
  const candidates = [...groups.entries()]
    .map(([key, items]) => ({ key, items, contiguous: items.filter((item, index) => item.list!.value === index + 1).length }))
    .filter(({ items }) => items[0]?.list?.value === 1 && items.length >= 2)
    .sort((a, b) => b.contiguous - a.contiguous || b.items.length - a.items.length);
  const best = candidates[0];
  return best ? { key: best.key, paragraphs: new Set(best.items.map((item) => item.index)) } : null;
}

type MainQuestion = {
  block: Paragraph;
  number: number;
  label: string;
  typed: boolean;
  promptRuns: Run[];
};

function findMainQuestions(blocks: Block[]): MainQuestion[] {
  const family = questionFamily(blocks);
  const byNumber = new Map<number, MainQuestion>();
  const take = (entry: MainQuestion) => {
    const existing = byNumber.get(entry.number);
    // Earliest wins so "QUESTION 6" owns the range; a following "6. (a)…" is parsed in-range.
    if (!existing || entry.block.index < existing.block.index) byNumber.set(entry.number, entry);
  };

  if (family) {
    for (const block of blocks) {
      if (block.kind !== "paragraph" || !family.paragraphs.has(block.index) || !block.list) continue;
      take({
        block,
        number: block.list.value,
        label: block.list.label,
        typed: false,
        promptRuns: block.runs,
      });
    }
  }

  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    const heading = QUESTION_HEADING.exec(block.text);
    if (heading) {
      take({
        block,
        number: Number(heading[1]),
        label: heading[1],
        typed: true,
        promptRuns: dropChars(block.runs, heading[0].length),
      });
      continue;
    }
    if (block.list) continue;
    const typed = TYPED_MAIN.exec(block.text);
    if (!typed) continue;
    take({
      block,
      number: Number(typed[1]),
      label: String(typed[1]),
      typed: true,
      promptRuns: dropChars(block.runs, typed[0].length - typed[2].length),
    });
  }

  let mains = [...byNumber.values()].sort((a, b) => a.block.index - b.block.index);

  // Data-response packs often omit "QUESTION 1" and start lettered parts after SECTION A.
  if (mains.length && mains[0].number > 1 && !byNumber.has(1)) {
    const first = mains[0];
    const section = [...blocks]
      .reverse()
      .find((block) => block.kind === "paragraph" && block.index < first.block.index && SECTION_HEADING.test(plain(block)));
    if (section && section.kind === "paragraph") {
      const start = blocks.find(
        (block): block is Paragraph =>
          block.kind === "paragraph" &&
          block.index > section.index &&
          block.index < first.block.index &&
          Boolean(plain(block)) &&
          !QUESTION_HEADING.test(block.text) &&
          !/^SUGGESTED\s+SOLUTION\b/i.test(plain(block)) &&
          (COMMAND.test(plain(block)) || plain(block).length >= 40),
      );
      if (start) {
        byNumber.set(1, {
          block: start,
          number: 1,
          label: "1",
          typed: true,
          promptRuns: start.runs,
        });
        mains = [...byNumber.values()].sort((a, b) => a.block.index - b.block.index);
      }
    }
  }

  return mains;
}

function paperSuggestions(blocks: Block[]): PaperSuggestion[] {
  const fields: PaperSuggestion["field"][] = ["exam", "year", "session", "subject", "paper_number", "paper_type", "country", "duration", "instructions"];
  const found = new Map<PaperSuggestion["field"], PaperSuggestion>();
  const set = (field: PaperSuggestion["field"], value: string, paragraph: number) => {
    if (!found.has(field)) found.set(field, { field, value, source: "detected", paragraph });
  };
  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    const text = plain(block);
    const exam = /\b(WASSCE|BECE|NECO|SSCE|GCE|WAEC)\b/i.exec(text);
    if (exam) set("exam", exam[1].toUpperCase(), block.index);
    const year = /\b(?:19|20)\d{2}\b/.exec(text);
    if (year) set("year", year[0], block.index);
    if (/^SOCIAL STUDIES$/i.test(text)) set("subject", text, block.index);
    if (THEORY_HEADING.test(text)) set("paper_type", "theory", block.index);
    const duration = /\b(\d+\s*(?:hours?|hrs?|minutes?|mins?))\b/i.exec(text);
    if (duration) set("duration", duration[1], block.index);
    if (/instructions?/i.test(text)) set("instructions", text, block.index);
  }
  return fields.map((field) => found.get(field) ?? { field, value: null, source: "missing" });
}

function parseQuestion(
  entry: ReturnType<typeof findMainQuestions>[number],
  range: Block[],
  sequence: number,
  section: string | null,
): ExtractedTheoryQuestion {
  const questionWarnings: TheoryWarning[] = [];
  const unsupported: Unsupported[] = [];
  const rootAnswer: MutableAnswer = { heading: null, blocks: [] };
  const parts: MutablePart[] = [];
  let activeLetter: MutablePart | null = null;
  let active: MutablePart | null = null;
  let answerMode = false;
  let rootPrompt = "";
  const rootPromptParagraphs: number[] = [];
  let rootLast = entry.block.index;

  const entryPromptText = runsToRich(entry.promptRuns);
  const firstMarkers = leadingMarkers(entryPromptText).length
    ? leadingMarkers(entryPromptText)
    : leadingMarkers(entry.block.text);
  const firstConsumed = firstMarkers.at(-1)?.consumed ?? 0;
  const firstPrompt = firstMarkers.length
    ? runsToRich(dropChars(entry.promptRuns, firstConsumed))
    : entryPromptText;
  if (firstMarkers.length) {
    const letter = firstMarkers.find((marker) => marker.level === "letter");
    const roman = firstMarkers.find((marker) => marker.level === "roman");
    activeLetter = newPart(letter?.label ?? "a", roman ? "" : firstPrompt, entry.block.index);
    parts.push(activeLetter);
    if (roman) {
      const child = newPart(roman.label, firstPrompt, entry.block.index);
      activeLetter.parts.push(child);
      active = child;
    } else active = activeLetter;
  } else if (firstPrompt.trim()) {
    rootPrompt = firstPrompt;
    rootPromptParagraphs.push(entry.block.index);
  }

  for (const block of range.slice(1)) {
    rootLast = block.index;
    if (block.kind === "table") {
      unsupported.push(...block.unsupported);
      // Tables in the suggested-answer area are marking content, not student stimulus.
      if (!answerMode) {
        questionWarnings.push({ code: "unsupported_content", severity: "error", message: `A table at paragraph ${block.index} requires manual review.`, paragraphs: [block.index] });
      }
      addAnswer(active ?? { answer: rootAnswer, lastParagraph: rootLast }, contentBlock(block));
      continue;
    }
    if (!plain(block)) {
      unsupported.push(...block.unsupported);
      // Empty image paragraphs inside the answer key are usually blank graph sheets.
      if (!answerMode && block.unsupported.length) {
        questionWarnings.push({ code: "unsupported_content", severity: "error", message: `Paragraph ${block.index} contains unsupported content.`, paragraphs: [block.index] });
      }
      continue;
    }
    unsupported.push(...block.unsupported);
    if (block.unsupported.length && !answerMode) {
      questionWarnings.push({ code: "unsupported_content", severity: "error", message: `Paragraph ${block.index} contains unsupported content.`, paragraphs: [block.index] });
    }

    let workingRuns = block.runs;
    let workingText = block.text;
    const typedSame = TYPED_MAIN.exec(block.text);
    if (typedSame && Number(typedSame[1]) === entry.number) {
      workingRuns = dropChars(block.runs, typedSame[0].length - typedSame[2].length);
      workingText = typedSame[2];
    }

    const markers = leadingMarkers(workingText);
    const marker = markers[0] ?? listMarker(block);
    const consumed = markers.at(-1)?.consumed ?? 0;
    const markerText = runsToRich(consumed ? dropChars(workingRuns, consumed) : workingRuns);
    const targetHasAnswer = Boolean(active ? active.answer.heading || active.answer.blocks.length : rootAnswer.heading || rootAnswer.blocks.length);

    if (/^SUGGESTED\s+SOLUTION\b/i.test(plain(block))) {
      answerMode = true;
      addAnswer(active ?? { answer: rootAnswer, lastParagraph: rootLast }, contentBlock(block, "heading"));
      continue;
    }

    if (!marker && !activeLetter && parts.length === 0 && !answerMode && !rootAnswer.heading && rootAnswer.blocks.length === 0) {
      // Prefaces that introduce the marking scheme belong with the suggested answer, not the student stem.
      if (rootPrompt.trim() && looksLikeAnswerLeadIn(markerText)) {
        answerMode = true;
        addAnswer({ answer: rootAnswer, lastParagraph: rootLast }, contentBlock(block, "heading"));
        continue;
      }
      rootPrompt = rootPrompt ? `${rootPrompt}\n${markerText}` : markerText;
      rootPromptParagraphs.push(block.index);
      continue;
    }

    if (marker?.level === "letter" && !answerMode) {
      const fromList = Boolean(listMarker(block));
      const looksLikeAnswerHeading = !COMMAND.test(markerText) && allFormatted(block);
      if (!fromList && looksLikeAnswerHeading) {
        answerMode = true;
      } else {
        activeLetter = newPart(marker.label, markerText, block.index);
        parts.push(activeLetter);
        active = activeLetter;
        const nested = markers.find((candidate) => candidate.level === "roman");
        if (nested) {
          activeLetter.prompt = "";
          const child = newPart(nested.label, markerText, block.index);
          activeLetter.parts.push(child);
          active = child;
        }
        continue;
      }
    }

    if (marker?.level === "roman" && activeLetter) {
      const existing = activeLetter.parts.find((part) => part.label === marker.label) as MutablePart | undefined;
      if (existing && (allFormatted(block) || targetHasAnswer || answerMode)) {
        active = existing;
        addAnswer(active, contentBlock(block, "heading", consumed ? dropChars(workingRuns, consumed) : workingRuns));
        continue;
      }
      if (!existing && (!answerMode || !targetHasAnswer || COMMAND.test(markerText) || !allFormatted(block))) {
        const child = newPart(marker.label, markerText, block.index);
        activeLetter.parts.push(child);
        active = child;
        continue;
      }
    }

    if (marker?.level === "letter" && answerMode) {
      const answerHeading = contentBlock(block, "heading", consumed ? dropChars(workingRuns, consumed) : workingRuns);
      addAnswer(active ?? { answer: rootAnswer, lastParagraph: rootLast }, answerHeading);
      if (!COMMAND.test(markerText)) {
        questionWarnings.push({
          code: "ambiguous_boundary",
          severity: "warning",
          message: `Paragraph ${block.index} resembles a part label but not a question prompt; it was staged as a suggested-answer heading.`,
          paragraphs: [block.index],
        });
      }
      continue;
    }

    if (
      !marker
      && activeLetter
      && activeLetter.parts.length >= 2
      && activeLetter.parts.every((part) => !part.answer.heading && part.answer.blocks.length === 0)
      && allFormatted(block)
    ) {
      active = activeLetter;
      addAnswer(active, contentBlock(block, "heading"));
      continue;
    }

    const answerTarget = active ?? { answer: rootAnswer, lastParagraph: rootLast };
    addAnswer(answerTarget, contentBlock(block));
  }

  const frozenParts = parts.map(freezePart);
  const rootSuggestedAnswer = answerFrom(rootAnswer);
  const allAnswers = [rootSuggestedAnswer, ...frozenParts.flatMap(function collect(part): SuggestedAnswer[] {
    return [part.suggestedAnswer, ...part.parts.flatMap(collect)].filter((answer): answer is SuggestedAnswer => Boolean(answer));
  })].filter((answer): answer is SuggestedAnswer => Boolean(answer));
  const promptText = [rootPrompt, ...frozenParts.map((part) => part.prompt)].join(" ").toLowerCase();
  const answerHeadings = allAnswers.map((answer) => answer.heading?.text ?? "").join(" ").toLowerCase();
  if ((/\bindividual\b/.test(promptText) && /\bnation\b/.test(answerHeadings)) || (/\bnation\b/.test(promptText) && /\bindividual\b/.test(answerHeadings))) {
    questionWarnings.push({
      code: "prompt_answer_scope_mismatch",
      severity: "warning",
      message: "The prompt and suggested-answer heading use different scopes (individual versus nation). Preserve the source and confirm the association.",
      paragraphs: [entry.block.index, ...allAnswers.flatMap((answer) => answer.heading ? [answer.heading.paragraph] : [])],
    });
  }
  if (!allAnswers.length) questionWarnings.push({ code: "missing_suggested_answer", severity: "warning", message: "No suggested answer was detected for this question." });

  const warnings = [...questionWarnings, ...frozenParts.flatMap((part) => part.warnings)];
  const question: ExtractedTheoryQuestion = {
    sequence,
    sourceNumber: entry.number,
    sourceLabel: entry.label,
    numbering: entry.typed ? "typed" : "word_list",
    section,
    prompt: rootPrompt,
    promptParagraphs: rootPromptParagraphs,
    parts: frozenParts,
    suggestedAnswer: rootSuggestedAnswer,
    warnings,
    unsupported,
    source: { startParagraph: entry.block.index, endParagraph: rootLast },
    reviewStatus: "needs_confirmation",
  };
  attachTheoryRecoverableAssets(question, range);
  question.reviewStatus = question.warnings.some((warning) => warning.severity === "error")
    ? "blocked"
    : question.warnings.some((warning) => warning.severity === "warning")
      ? "needs_attention"
      : "needs_confirmation";
  return question;
}

/** Attach recoverable prompt figures and drop matching unsupported_content errors. */
function attachTheoryRecoverableAssets(question: ExtractedTheoryQuestion, blocks: Block[]) {
  const assets: ExtractedTheoryAsset[] = [];
  const recoveredParagraphs = new Set<number>();
  const flagged = new Set(
    question.warnings
      .filter((warning) => warning.code === "unsupported_content")
      .flatMap((warning) => warning.paragraphs ?? []),
  );
  for (const block of blocks) {
    if (block.kind !== "paragraph" || !block.mediaRefs.length) continue;
    // Answer-sheet blanks never raise unsupported_content now; only stimulus paragraphs remain flagged.
    if (!flagged.has(block.index)) continue;
    for (const ref of block.mediaRefs) {
      const path = ref.target ? (ref.target.startsWith("word/") ? ref.target : `word/${ref.target}`) : "";
      const mime = path ? mimeForMediaPath(path) : "application/octet-stream";
      const recoverable = Boolean(path) && isRecoverableImageMime(mime);
      assets.push({
        key: `${block.index}:${ref.embedId}:${path || ref.embedId}`,
        paragraph: block.index,
        embedId: ref.embedId,
        path: path || ref.embedId,
        mime,
        role: "question",
        alt: `Diagram for Q${question.sourceNumber ?? question.sequence}`,
        recoverable,
      });
      if (recoverable) recoveredParagraphs.add(block.index);
    }
  }
  // Keep unsupported_content until staff attach or confirm a figure for that paragraph.
  // Recoverable embeds are exposed so the review UI can preview or adopt them.
  if (assets.length) question.assets = assets;
  void recoveredParagraphs;
}

export function extractTheory(blocks: Block[], metadataBlocks: Block[] = blocks): TheoryExtractionResult {
  const documentWarnings: TheoryWarning[] = [];
  const mains = findMainQuestions(blocks);
  const mainParagraphs = new Set(mains.map((main) => main.block.index));
  const sectionHeadings = blocks.flatMap((block, index) => {
    if (block.kind !== "paragraph") return [];
    const match = SECTION_HEADING.exec(plain(block));
    if (!match) return [];
    const inlineTitle = plain(block)
      .slice(match[0].length)
      .replace(/^[:.\-–—\s]+/, "")
      .trim();
    const next = blocks.slice(index + 1).find((candidate) => candidate.kind === "paragraph" && Boolean(plain(candidate))) as Paragraph | undefined;
    const titleBlock = !inlineTitle && next && !mainParagraphs.has(next.index) && !SECTION_HEADING.test(plain(next)) && !QUESTION_HEADING.test(next.text)
      ? next
      : null;
    return [{ label: match[1].toUpperCase(), heading: block, inlineTitle: inlineTitle || null, title: titleBlock }];
  });
  const sections: TheorySection[] = sectionHeadings.map(({ label, heading: sectionHeading, inlineTitle, title }, index) => {
    const nextSection = sectionHeadings[index + 1]?.heading.index ?? Number.POSITIVE_INFINITY;
    const nextMain = mains.find((main) => main.block.index > sectionHeading.index && main.block.index < nextSection)?.block.index ?? nextSection;
    const afterHeading = title?.index ?? sectionHeading.index;
    return {
      label,
      title: inlineTitle ?? (title ? plain(title) : null),
      headingParagraph: sectionHeading.index,
      titleParagraph: title?.index ?? null,
      sharedPrompts: blocks
        .filter((block) => block.index > afterHeading && block.index < nextMain)
        .filter((block) => block.kind === "table" || Boolean(plain(block as Paragraph)))
        .map((block) => contentBlock(block)),
    };
  });

  const heading = blocks.find((block): block is Paragraph => block.kind === "paragraph" && THEORY_HEADING.test(plain(block))) ?? null;
  const firstMain = mains[0]?.block.index ?? Number.POSITIVE_INFINITY;
  const firstSection = sectionHeadings[0]?.heading.index ?? firstMain;
  const sharedPrompts = blocks
    .filter((block) => block.index > (heading?.index ?? 0) && block.index < Math.min(firstMain, firstSection))
    .filter((block) => block.kind === "table" || Boolean(plain(block as Paragraph)))
    .map((block) => contentBlock(block));

  if (!mains.length) documentWarnings.push({ code: "ambiguous_boundary", severity: "error", message: "No reliable main theory-question numbering sequence was detected." });
  let previous: number | null = null;
  const questions = mains.map((main, index) => {
    if (previous !== null && main.number !== previous + 1) {
      documentWarnings.push({ code: "numbering_gap", severity: "warning", message: `Main theory numbering jumps from ${previous} to ${main.number}.`, paragraphs: [main.block.index] });
    }
    previous = main.number;
    const nextMain = mains[index + 1]?.block.index ?? Number.POSITIVE_INFINITY;
    const nextSection = sectionHeadings.find(({ heading: sectionHeading }) => sectionHeading.index > main.block.index && sectionHeading.index < nextMain)?.heading.index;
    const end = nextSection ?? nextMain;
    const range = blocks.filter((block) => block.index >= main.block.index && block.index < end);
    const section = [...sectionHeadings].reverse().find(({ heading: sectionHeading }) => sectionHeading.index < main.block.index);
    return parseQuestion(main, range, index + 1, section ? `SECTION ${section.label}${section.title ? ` — ${plain(section.title)}` : ""}` : null);
  });

  return {
    format: "numbered-theory-prototype-v1",
    heading: heading ? { text: plain(heading), paragraph: heading.index } : null,
    paperSuggestions: paperSuggestions(metadataBlocks),
    sections,
    sharedPrompts,
    questions,
    documentWarnings,
    summary: {
      paragraphs: blocks.length,
      questions: questions.length,
      parts: questions.reduce((total, question) => total + countParts(question.parts), 0),
      suggestedAnswers: questions.reduce((total, question) => total + (question.suggestedAnswer ? 1 : 0) + countAnswers(question.parts), 0),
      ambiguousItems: questions.filter((question) => question.warnings.some((warning) => warning.code === "ambiguous_boundary" || warning.code === "prompt_answer_scope_mismatch")).length,
      unsupportedItems: questions.filter((question) => question.unsupported.length > 0).length,
      byStatus: {
        needs_confirmation: questions.filter((question) => question.reviewStatus === "needs_confirmation").length,
        needs_attention: questions.filter((question) => question.reviewStatus === "needs_attention").length,
        blocked: questions.filter((question) => question.reviewStatus === "blocked").length,
      },
    },
  };
}

function countAnswers(parts: TheoryPart[]): number {
  return parts.reduce((total, part) => total + (part.suggestedAnswer ? 1 : 0) + countAnswers(part.parts), 0);
}
