import { extractEmbeddedAnswersFromPrompt } from "../../content/theory-guide-repair.ts";
import { looksLikeExamInstruction, parseDurationMinutes } from "../exam-instructions.ts";
import { looksLikeTheoryPrompt } from "./content-kinds.ts";
import { runsToRich, type PaperSuggestion, type Severity } from "./extract.ts";
import { isRecoverableImageMime, mimeForMediaPath } from "./media.ts";
import type { Block, Paragraph, Run, Unsupported } from "./wordml.ts";

export type TheoryWarningCode =
  | "ambiguous_boundary"
  | "missing_suggested_answer"
  | "numbering_gap"
  | "prompt_answer_scope_mismatch"
  | "unsupported_content"
  | "answers_embedded_in_prompt"
  | "ambiguous_embedded_answers";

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
  role: "question" | "explanation" | "shared";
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
/** Typed stems such as "1. …", "2.(a) …", "1(a) …", "Q1. …", or "Question 2. …". */
const TYPED_MAIN = /^\s*(?:Q(?:uestion)?\s*)?(\d{1,3})(?:[.)](?:\s+|(?=\([a-h]\)))|(?=\([a-h]\)))(.+)$/i;
/**
 * Compact part paths written on every line, e.g. "5(a)(i) …" or "11(a)(ii)(I) …".
 * The path is read literally, so each line lands at exactly the depth it names.
 */
const COMPACT_PATH =
  /^\s*(?:Q(?:uestion)?\s*)?(\d{1,3})\s*((?:\(\s*(?:[a-h]|[ivx]{1,5}|[IVX]{1,5}|[αβγδ])\s*\)\s*){1,4})(?:[.:]\s*)?(.*)$/;
/** Inline worked answers such as "Answer: …" or "Solution: …" that follow a prompt line. */
const INLINE_ANSWER = /^\s*(?:suggested\s+|model\s+)?(?:answers?|ans|solutions?)\s*:\s*/i;
/** "Answer:" or "Suggested answer:" alone on a line, introducing the worked answer below it. */
const BARE_ANSWER_HEADING = /^(?:suggested\s+|sample\s+)?(?:answers?|solutions?)\s*:$/i;
/** Explicit "QUESTION 2" / "THEORY QUESTION 3" headings used in some WASSCE packs. */
const QUESTION_HEADING = /^\s*(?:THEORY\s+)?QUESTION\s+(\d{1,3})\b(?:\s*[:.\-–—]\s*|\s+|$)/i;
const COMMAND = /\b(discuss|differentiate|define|explain|highlight|identify|justify|list|mention|outline|state|suggest|distinguish|calculate|express|draw|find|determine|solve|write|read|summari[sz]e|describe|prove|simplify|evaluate|construct|address|submit|contribute|compose|narrate|argue)\b/i;
/** Section-level rubric such as "Read the following passage carefully and answer all the questions on it." */
const SECTION_INSTRUCTION =
  /^\s*(?:(?:read|study)\s+the\s+following\b.*\banswer\b.*\bquestions?\b|answer\s+(?:all|one|any|\w+)\s+(?:of\s+the\s+)?questions?\b)/i;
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

function unsupportedParagraphMessage(block: Paragraph) {
  if (block.unsupported.every((item) => item.kind === "image" && item.embedId)) {
    return `Recover or replace the embedded figures at paragraph ${block.index}.`;
  }
  const details = block.unsupported.map((item) => item.detail ?? item.kind);
  return `Review paragraph ${block.index} in Word for missing content (${[...new Set(details)].join(", ")}).`;
}

/**
 * Distinguishes numbered acceptable answers (e.g. `(i) **Discovery of weakness:** The individual...`
 * under `(b) Justify any four reasons...`) from genuine student subquestions (`(i) What is self-identity?`).
 * Also catches plain noun-phrase answer lists under “Describe four ways…” (Social Studies Q1(b) style).
 */
function looksLikeNumberedAnswerItem(markerText: string, parentPrompt: string): boolean {
  const trimmed = markerText.trim();
  if (!trimmed || trimmed.endsWith("?") || COMMAND.test(trimmed)) return false;
  const parentAsksForItems =
    /\b(?:any\s+)?(?:one|two|three|four|five|six|seven|eight|\d+)\s+(?:distinct\s+)?(?:justified\s+)?(?:reasons?|ways?|factors?|points?|functions?|uses?|effects?|causes?|advantages?|disadvantages?|benefits?|characteristics?|features?|methods?|measures?|problems?|solutions?|examples?)\b/i.test(
      parentPrompt,
    );
  const hasBoldHeadingColon = /^\*{1,3}[^*]{3,140}:?\*{1,3}\s*[:—–-]\s*\S|^\*{1,3}[^*]{3,140}:\*{1,3}\s+\S/.test(trimmed);
  if (hasBoldHeadingColon && parentPrompt.trim().length > 10) return true;
  if (parentAsksForItems && trimmed.length >= 45 && /^[A-Z][^:.?!]{3,90}:\s+\S/.test(trimmed)) return true;
  // Plain noun-phrase / short clause answers (no colon) under a capped or “How/Describe…” list parent.
  // Reject short topic labels that end with “;” / “.” (genuine define-this siblings).
  const parentListOpener =
    /^(?:how|describe|explain|justify|outline|discuss|highlight|list|give|name|state)\b/i.test(
      parentPrompt.trim(),
    );
  if (parentAsksForItems || parentListOpener) {
    const plain = trimmed.replace(/\*{1,3}/g, "").replace(/\s+/g, " ").trim();
    if (
      plain.length >= 12 &&
      plain.length <= 220 &&
      /^[A-Z]/.test(plain) &&
      !/[?]/.test(plain) &&
      !/[;.]$/.test(plain) &&
      !COMMAND.test(plain) &&
      !/^(?:what|which|who|where|when|why|how)\b/i.test(plain)
    ) {
      return true;
    }
  }
  return false;
}

type Marker = { label: string; level: "letter" | "roman" | "greek"; consumed: number };

function leadingMarkers(text: string): Marker[] {
  const markers: Marker[] = [];
  let offset = 0;
  let rest = text;
  for (let count = 0; count < 3; count += 1) {
    const roman = /^\s*(?:\((i{1,3}|iv|v|vi{0,3}|ix|x)\)|((?:i{1,3}|iv|v|vi{0,3}|ix|x))[.)])\s*/i.exec(rest);
    const letter = /^\s*(?:\(([a-h])\)|([a-h])[.)])\s*/i.exec(rest);
    const greek = /^\s*(?:\(([αβγɣɤδ])\)|([αβγɣɤδ])[.)])\s*/i.exec(rest);
    const match = roman ?? letter ?? greek;
    if (!match) break;
    const label = (match[1] ?? match[2]).toLowerCase();
    const level: Marker["level"] = roman ? "roman" : letter ? "letter" : "greek";
    markers.push({ label, level, consumed: offset + match[0].length });
    offset += match[0].length;
    rest = text.slice(offset);
  }
  return markers;
}

/**
 * "(α) Mendeleev; (β) Linnaeus; (γ) Aristotle" on one line is three sibling parts.
 * Only Greek markers in sequence after the first are split, so other brackets stay intact.
 */
function splitInlineGreek(firstLabel: string, text: string): [string, string][] {
  const order = "αβγδ";
  const pieces = text.split(/\s*\(\s*([αβγδ])\s*\)\s*/);
  if (pieces.length < 3) return [[firstLabel, text]];
  const labels = [firstLabel, ...pieces.filter((_, index) => index % 2 === 1)];
  const inSequence = labels.every((label, index) => index === 0 || order.indexOf(label) === order.indexOf(labels[index - 1]) + 1);
  if (!inSequence) return [[firstLabel, text]];
  return labels.map((label, index) => [label, pieces[index * 2].trim()]);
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

/** Prefer the next free a–h letter when a stem reuses a letter already taken at this level. */
function nextFreeLetterLabel(parts: { label: string }[], preferred: string): string {
  const used = new Set(parts.map((part) => part.label.toLowerCase()));
  if (!used.has(preferred.toLowerCase())) return preferred;
  for (const letter of "abcdefgh") {
    if (!used.has(letter)) return letter;
  }
  return preferred;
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

/**
 * Ranking so real stems beat marking-scheme point numbers.
 * "QUESTION 3" / "Q3. …" outrank bare "3. Promotion of further research".
 * Bare numbers that do not look like theory prompts are ignored (rank 0).
 */
function typedMainRank(remainder: string, kind: "question_heading" | "q_prefix" | "bare"): number {
  if (kind === "question_heading") return 3;
  if (kind === "q_prefix") return 2;
  const startsWithLetterPart = /^\s*\([a-h]\)/i.test(remainder);
  const stripped = remainder
    .replace(/^\s*(?:\(([a-h])\)|([a-h])\.)\s*/i, "")
    .replace(/^\s*(?:\((i{1,3}|iv|v|vi{0,3}|ix|x)\)|((?:i{1,3}|iv|v|vi{0,3}|ix|x))\.)\s*/i, "")
    .trim();
  if (startsWithLetterPart && stripped.length >= 6) return 2;
  if (COMMAND.test(stripped) || looksLikeTheoryPrompt(remainder) || looksLikeTheoryPrompt(stripped)) return 1;
  return 0;
}

function findMainQuestions(blocks: Block[]): MainQuestion[] {
  const family = questionFamily(blocks);
  const byNumber = new Map<number, MainQuestion>();
  const ranks = new Map<number, number>();
  const take = (entry: MainQuestion, rank: number) => {
    if (rank <= 0) return;
    const existing = byNumber.get(entry.number);
    const existingRank = ranks.get(entry.number) ?? 0;
    // "6(a) …" after a "6. Read the passage …" stem is a part of that question, not its start;
    // letting it win would orphan the stem and passage between questions.
    const partOfEarlierStem = (later: MainQuestion, earlier: MainQuestion) =>
      earlier.block.index < later.block.index && COMPACT_PATH.test(later.block.text) && !COMPACT_PATH.test(earlier.block.text);
    if (existing && existingRank >= 1 && partOfEarlierStem(entry, existing)) return;
    if (existing && rank >= 1 && partOfEarlierStem(existing, entry)) {
      byNumber.set(entry.number, entry);
      ranks.set(entry.number, rank);
      return;
    }
    // Higher-quality markers win; same rank keeps earliest so "QUESTION 6" owns the range.
    if (!existing || rank > existingRank || (rank === existingRank && entry.block.index < existing.block.index)) {
      byNumber.set(entry.number, entry);
      ranks.set(entry.number, rank);
    }
  };

  if (family) {
    for (const block of blocks) {
      if (block.kind !== "paragraph" || !family.paragraphs.has(block.index) || !block.list) continue;
      take(
        {
          block,
          number: block.list.value,
          label: block.list.label,
          typed: false,
          promptRuns: block.runs,
        },
        2,
      );
    }
  }

  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    const heading = QUESTION_HEADING.exec(block.text);
    if (heading) {
      take(
        {
          block,
          number: Number(heading[1]),
          label: heading[1],
          typed: true,
          promptRuns: dropChars(block.runs, heading[0].length),
        },
        typedMainRank(plain(block).slice(heading[0].length), "question_heading"),
      );
      continue;
    }
    if (block.list) continue;
    const typed = TYPED_MAIN.exec(block.text);
    if (!typed) continue;
    const hasQPrefix = /^\s*Q(?:uestion)?\s*\d/i.test(block.text);
    take(
      {
        block,
        number: Number(typed[1]),
        label: String(typed[1]),
        typed: true,
        promptRuns: dropChars(block.runs, typed[0].length - typed[2].length),
      },
      typedMainRank(typed[2], hasQPrefix ? "q_prefix" : "bare"),
    );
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
          !/^MODEL\s+ANSWERS?\s*:?\s*$/i.test(plain(block)) &&
          !SECTION_INSTRUCTION.test(plain(block)) &&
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
    const duration = parseDurationMinutes(text);
    if (duration) set("duration", String(duration.minutes), block.index);
    if (looksLikeExamInstruction(text)) {
      const previous = found.get("instructions");
      const joined = previous?.value ? `${previous.value}\n${text}` : text;
      found.set("instructions", { field: "instructions", value: joined.slice(0, 4000), source: "detected", paragraph: previous?.paragraph ?? block.index });
    }
    const paperNumber = /\bpaper\s*(\d+)\b/i.exec(text);
    if (paperNumber) set("paper_number", paperNumber[1], block.index);
    if (/^ENGLISH LANGUAGE\b/i.test(text)) set("subject", "English Language", block.index);
    if (/\bMay\s*\/\s*June\b/i.test(text) || /\bMay\s+June\b/i.test(text)) set("session", "May/June", block.index);
    if (/\bNov(?:ember)?\s*\/\s*Dec(?:ember)?\b/i.test(text)) set("session", "Nov/Dec", block.index);
    if (/\bTHEORY\b/i.test(text) && text.length < 40) set("paper_type", "theory", block.index);
  }
  return fields.map((field) => found.get(field) ?? { field, value: null, source: "missing" });
}

function compactPath(text: string, number: number): { labels: string[]; consumed: number } | null {
  const match = COMPACT_PATH.exec(text);
  if (!match || Number(match[1]) !== number) return null;
  const labels = [...match[2].matchAll(/\(\s*([^)\s]+)\s*\)/g)].map((item) => item[1]);
  if (!/^[a-h]$/.test(labels[0] ?? "")) return null;
  return { labels, consumed: match[0].length - match[3].length };
}

/** True when this question's parts are written as compact paths ("1(a) …", "5(b)(ii) …"). */
function usesCompactPaths(entry: MainQuestion, range: Block[]): boolean {
  return range.some((block) => block.kind === "paragraph" && compactPath(block.text, entry.number) !== null);
}

/**
 * Deterministic parse for compact-path questions. Every labelled line names its full
 * path, so parts are placed by that path instead of guessed from command verbs.
 * Missing intermediate levels (e.g. "5(a)" when only "5(a)(i)" is written) become
 * grouping parts without their own text.
 */
function parseCompactQuestion(
  entry: MainQuestion,
  range: Block[],
  sequence: number,
  section: string | null,
): ExtractedTheoryQuestion {
  const questionWarnings: TheoryWarning[] = [];
  const unsupported: Unsupported[] = [];
  const rootAnswer: MutableAnswer = { heading: null, blocks: [] };
  const parts: MutablePart[] = [];
  let rootPrompt = "";
  const rootPromptParagraphs: number[] = [];
  let rootLast = entry.block.index;
  let current: MutablePart | null = null;
  let currentPath: string[] = [];
  let answering = false;

  const target = () => current ?? { answer: rootAnswer, lastParagraph: rootLast };
  /** "(b) …" or "(ii) …" without the question number continues from the current path. */
  const relativePath = (markers: Marker[]): string[] | null => {
    const depth = { letter: 0, roman: 1, greek: 2 }[markers[0].level];
    if (depth > currentPath.length) return null;
    return [...currentPath.slice(0, depth), ...markers.map((marker) => marker.label)];
  };
  const pushAnswer = (block: TheoryContentBlock) => {
    const into = target();
    into.answer.blocks.push(block);
    into.lastParagraph = block.paragraph;
  };
  const appendPrompt = (text: string, paragraph: number) => {
    if (current) {
      current.prompt = current.prompt ? `${current.prompt}\n${text}` : text;
      current.promptParagraphs.push(paragraph);
      current.lastParagraph = paragraph;
    } else {
      rootPrompt = rootPrompt ? `${rootPrompt}\n${text}` : text;
      rootPromptParagraphs.push(paragraph);
    }
  };
  const placePart = (labels: string[], prompt: string, paragraph: number) => {
    let siblings = parts;
    let node: MutablePart | null = null;
    labels.forEach((label, depth) => {
      const leaf = depth === labels.length - 1;
      const existing = siblings.find((part) => part.label.toLowerCase() === label.toLowerCase());
      if (existing && leaf && existing.prompt.trim()) {
        questionWarnings.push({
          code: "ambiguous_boundary",
          severity: "warning",
          message: `Paragraph ${paragraph} repeats the part label ${entry.number}(${labels.join(")(")}). Confirm whether it continues the earlier part.`,
          paragraphs: [existing.firstParagraph, paragraph],
        });
      }
      node = existing ?? newPart(label, "", paragraph);
      if (!existing) siblings.push(node);
      siblings = node.parts;
    });
    const leaf = node as MutablePart | null;
    if (!leaf) return;
    if (prompt.trim()) {
      leaf.prompt = leaf.prompt.trim() ? `${leaf.prompt}\n${prompt}` : prompt;
      if (!leaf.promptParagraphs.includes(paragraph)) leaf.promptParagraphs.push(paragraph);
    }
    leaf.lastParagraph = paragraph;
    current = leaf;
    currentPath = labels;
  };

  for (const block of range) {
    rootLast = block.index;
    if (block.kind === "table") {
      unsupported.push(...block.unsupported);
      const tableText = String(block.text ?? "").trim();
      if (block.unsupported.length || !tableText) {
        questionWarnings.push({
          code: "unsupported_content",
          severity: "error",
          message: `Review table at paragraph ${block.index}. Some cell content or merges could not be reproduced.`,
          paragraphs: [block.index],
        });
      }
      if (answering) pushAnswer(contentBlock(block));
      else if (tableText) appendPrompt(`\n${tableText}\n`, block.index);
      continue;
    }

    unsupported.push(...block.unsupported);
    if (block.unsupported.length) {
      questionWarnings.push({ code: "unsupported_content", severity: "error", message: unsupportedParagraphMessage(block), paragraphs: [block.index] });
    }

    if (!plain(block)) {
      if (block.mediaRefs.length && answering) {
        pushAnswer(contentBlock(block, "list_item"));
      } else if (block.mediaRefs.length) {
        const holder = current as MutablePart | null;
        if (holder) {
          holder.promptParagraphs.push(block.index);
          holder.lastParagraph = block.index;
        } else {
          rootPromptParagraphs.push(block.index);
        }
      }
      continue;
    }

    const path = compactPath(block.text, entry.number);
    if (path) {
      answering = false;
      placePart(path.labels, runsToRich(dropChars(block.runs, path.consumed)), block.index);
      continue;
    }

    const markers = leadingMarkers(block.text);
    const resumesParts = !answering || (markers[0]?.level === "letter" && (COMMAND.test(block.text) || /\?/.test(block.text)));
    const relative = markers.length && resumesParts ? relativePath(markers) : null;
    if (relative) {
      answering = false;
      placePart(relative, runsToRich(dropChars(block.runs, markers.at(-1)!.consumed)), block.index);
      continue;
    }

    const inlineAnswer = INLINE_ANSWER.exec(block.text);
    if (inlineAnswer) {
      answering = true;
      pushAnswer(contentBlock(block, "paragraph", dropChars(block.runs, inlineAnswer[0].length)));
      continue;
    }

    if (answering) {
      pushAnswer(contentBlock(block));
      continue;
    }

    const typed = block.index === entry.block.index ? TYPED_MAIN.exec(block.text) : null;
    appendPrompt(runsToRich(typed ? dropChars(block.runs, typed[0].length - typed[2].length) : block.runs), block.index);
  }

  const frozenParts = parts.map(freezePart);
  const rootSuggestedAnswer = answerFrom(rootAnswer);
  const hasAnswer = Boolean(rootSuggestedAnswer) || frozenParts.some(function answered(part): boolean {
    return Boolean(part.suggestedAnswer) || part.parts.some(answered);
  });
  if (!hasAnswer) {
    questionWarnings.push({ code: "missing_suggested_answer", severity: "warning", message: "No suggested answer was detected for this question." });
  }

  const question: ExtractedTheoryQuestion = {
    sequence,
    sourceNumber: entry.number,
    sourceLabel: entry.label,
    numbering: "typed",
    section,
    prompt: rootPrompt,
    promptParagraphs: rootPromptParagraphs,
    parts: frozenParts,
    suggestedAnswer: rootSuggestedAnswer,
    warnings: questionWarnings,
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
  /** True after an explicit SUGGESTED SOLUTION heading; later command-led letters stay as answers. */
  let explicitAnswerSection = false;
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
      const tableBody = contentBlock(block);
      const tableText = String(block.text ?? "").trim();
      unsupported.push(...block.unsupported);
      if (block.unsupported.length || !tableText) {
        questionWarnings.push({
          code: "unsupported_content",
          severity: "error",
          message: `Review table at paragraph ${block.index}. Some cell content or merges could not be reproduced.`,
          paragraphs: [block.index],
        });
      }
      if (answerMode) {
        addAnswer(active ?? { answer: rootAnswer, lastParagraph: rootLast }, tableBody);
      } else if (tableText) {
        // Student stimulus: keep a readable table in the question prompt.
        const tableBlock = `\n\n${tableText}\n`;
        if (active) {
          active.prompt = `${active.prompt || ""}${tableBlock}`.trim();
          active.promptParagraphs.push(block.index);
          active.lastParagraph = block.index;
        } else {
          rootPrompt = `${rootPrompt || ""}${tableBlock}`.trim();
          rootPromptParagraphs.push(block.index);
        }
      }
      continue;
    }
    if (!plain(block)) {
      unsupported.push(...block.unsupported);
      if (block.mediaRefs.length && answerMode) {
        addAnswer(active ?? { answer: rootAnswer, lastParagraph: rootLast }, contentBlock(block, "list_item"));
      } else if (block.mediaRefs.length && active) {
        active.promptParagraphs.push(block.index);
        active.lastParagraph = block.index;
      } else if (block.mediaRefs.length) {
        rootPromptParagraphs.push(block.index);
      }
      if (block.unsupported.length) {
        questionWarnings.push({ code: "unsupported_content", severity: "error", message: unsupportedParagraphMessage(block), paragraphs: [block.index] });
      }
      continue;
    }
    unsupported.push(...block.unsupported);
    if (block.unsupported.length) {
      questionWarnings.push({ code: "unsupported_content", severity: "error", message: unsupportedParagraphMessage(block), paragraphs: [block.index] });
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

    const answerHeadingText = plain(block).trim();
    const inlineAnswer = INLINE_ANSWER.exec(block.text);
    if (inlineAnswer && plain(block).length > inlineAnswer[0].trim().length) {
      // "Answer: …" on its own line is the worked answer to the prompt above, never student text.
      answerMode = true;
      const target = active ?? { answer: rootAnswer, lastParagraph: rootLast };
      target.answer.blocks.push(contentBlock(block, "paragraph", dropChars(block.runs, inlineAnswer[0].length)));
      target.lastParagraph = block.index;
      continue;
    }
    if (/^SUGGESTED\s+SOLUTION\b/i.test(answerHeadingText)) {
      answerMode = true;
      explicitAnswerSection = true;
      addAnswer(active ?? { answer: rootAnswer, lastParagraph: rootLast }, contentBlock(block, "heading"));
      continue;
    }
    // "Model Answer:" is a per-part heading in some science papers. It must not
    // lock the rest of the question the way SUGGESTED SOLUTION does, or later
    // lettered parts collapse into the previous answer.
    if (/^MODEL\s+ANSWERS?\s*:?\s*$/i.test(answerHeadingText) || (BARE_ANSWER_HEADING.test(answerHeadingText) && (rootPrompt.trim() || parts.length > 0))) {
      answerMode = true;
      if (activeLetter && activeLetter.parts.length > 1) active = activeLetter;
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
      const duplicateLabel = parts.some((part) => part.label === marker.label);
      // Word-list letters after a real part (e.g. Akan group names) are marking points, not new parts.
      // Stems such as "Describe … each of the following:" or "… under:" introduce their parts.
      const stemIntroducesParts =
        /\bthe\s+following\b|\bunder\s*:|[:;]\s*$/i.test(rootPrompt.trim()) &&
        !rootAnswer.heading &&
        !rootAnswer.blocks.length &&
        parts.every((part) => !part.answer.heading && !part.answer.blocks.length && part.parts.length === 0);
      const listAnswerAfterPart =
        fromList &&
        !COMMAND.test(markerText) &&
        !looksLikeTheoryPrompt(markerText) &&
        !stemIntroducesParts &&
        (parts.length > 0 || Boolean(rootPrompt.trim() && COMMAND.test(rootPrompt)));
      if ((!fromList && looksLikeAnswerHeading) || listAnswerAfterPart || (duplicateLabel && !COMMAND.test(markerText))) {
        answerMode = true;
      } else {
        // A second "(c) Define…" stem is a real part; remap the letter so staging keys stay unique.
        const label = nextFreeLetterLabel(parts, marker.label);
        activeLetter = newPart(label, markerText, block.index);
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
      if (!existing && activeLetter.prompt.trim() && looksLikeNumberedAnswerItem(markerText, activeLetter.prompt)) {
        answerMode = true;
        active = activeLetter;
        addAnswer(activeLetter, contentBlock(block, "paragraph", workingRuns));
        continue;
      }
      if (!existing && (!answerMode || !targetHasAnswer || COMMAND.test(markerText) || !allFormatted(block))) {
        const prefix = /^(?:state|list|give|name|mention|identify|describe|explain|calculate)\.?$/i.test(activeLetter.prompt.trim())
          ? activeLetter.prompt.trim().replace(/\.$/, "") : "";
        const child = newPart(marker.label, prefix ? `${prefix} ${markerText}` : markerText, block.index);
        activeLetter.parts.push(child);
        active = child;
        continue;
      }
    }

    if (marker?.level === "greek" && !answerMode) {
      const parent = (active && active !== activeLetter && activeLetter?.parts.includes(active))
        ? active
        : (activeLetter?.parts.at(-1) as MutablePart | undefined) ?? activeLetter;
      if (parent) {
        for (const [label, text] of splitInlineGreek(marker.label, markerText)) {
          parent.parts.push(newPart(label, text, block.index));
        }
        continue;
      }
    }

    if (marker?.level === "letter" && answerMode) {
      // After inferred marking points (not SUGGESTED SOLUTION), a new lettered
      // stem resumes parts. Science papers put "Model Answer:" between (a) and
      // (b) without a command verb on the next stem ("A 100 W heater… Calculate").
      const resumesParts =
        !explicitAnswerSection &&
        (COMMAND.test(markerText) ||
          looksLikeTheoryPrompt(markerText) ||
          /[?]/.test(markerText) ||
          /\b(?:calculate|find|determine|what|which|why|how|give|name|describe)\b/i.test(markerText) ||
          markerText.trim().length >= 25);
      if (resumesParts) {
        answerMode = false;
        const label = nextFreeLetterLabel(parts, marker.label);
        activeLetter = newPart(label, markerText, block.index);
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

  for (const part of parts) {
    const prefix = part.prompt.trim().replace(/\.$/, "");
    if (prefix && part.parts.length && part.parts.every((child) => child.prompt.startsWith(`${prefix} `))) {
      part.prompt = "";
    }
    const answer = part.answer;
    if (!/^model answers?\s*:?$/i.test(answer.heading?.text.trim() ?? "") ||
        part.parts.length < 2 || part.parts.some((child) => child.answer.heading || child.answer.blocks.length)) continue;
    // Unnumbered model answers can name each subpart verbatim in separate headings.
    // Split only when every child has a unique heading and the headings cover the whole answer.
    const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const headings = part.parts.map((child) => answer.blocks.flatMap((block, index) => {
      const heading = normalize(block.text);
      return /:\s*$/.test(block.text) && heading.split(" ").length >= 3 &&
        ` ${normalize(child.prompt)} `.includes(` ${heading} `) ? [index] : [];
    }));
    const starts = headings.map(([index]) => index);
    if (headings.some((indices) => indices.length !== 1) || starts[0] !== 0 ||
        starts.some((start, index) => index > 0 && start <= starts[index - 1])) continue;
    part.parts.forEach((child, index) => {
      const [heading, ...blocks] = answer.blocks.slice(starts[index], starts[index + 1]);
      child.answer = { heading, blocks };
    });
    part.answer = { heading: null, blocks: [] };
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

  // Peel clear Title: explanation blocks that landed in the student prompt (Q8-style).
  // Ambiguous passage/case-study cases stay for review without stripping genuine instructions.
  let finalPrompt = rootPrompt;
  let finalSuggestedAnswer = rootSuggestedAnswer;
  if (!rootSuggestedAnswer && !frozenParts.some((part) => part.suggestedAnswer)) {
    const embedded = extractEmbeddedAnswersFromPrompt(rootPrompt);
    if (embedded.ok) {
      finalPrompt = embedded.retainedPrompt;
      const answerLines = embedded.answers.map((a, idx) => `${idx + 1}. ${a.heading}: ${a.body}`);
      finalSuggestedAnswer = {
        heading: null,
        blocks: answerLines.map((text, idx) => ({
          kind: "paragraph" as const,
          text,
          paragraph: rootPromptParagraphs[0] ?? entry.block.index,
          listLabel: String(idx + 1),
          unsupported: [],
        })),
        source: {
          startParagraph: rootPromptParagraphs[0] ?? entry.block.index,
          endParagraph: rootLast,
        },
      };
      questionWarnings.push({
        code: "answers_embedded_in_prompt",
        severity: "warning",
        message: `Moved ${embedded.answers.length} embedded explanation(s) out of the student prompt into the suggested answer.`,
        paragraphs: rootPromptParagraphs,
      });
      // Drop the earlier missing-answer warning now that we recovered one.
      for (let i = questionWarnings.length - 1; i >= 0; i -= 1) {
        if (questionWarnings[i].code === "missing_suggested_answer") questionWarnings.splice(i, 1);
      }
    } else if (embedded.reason === "ambiguous") {
      questionWarnings.push({
        code: "ambiguous_embedded_answers",
        severity: "warning",
        message: "Possible answers inside the prompt — review before changing the student question.",
        paragraphs: rootPromptParagraphs,
      });
    }
  }

  const warnings = [...questionWarnings, ...frozenParts.flatMap((part) => part.warnings)];
  const question: ExtractedTheoryQuestion = {
    sequence,
    sourceNumber: entry.number,
    sourceLabel: entry.label,
    numbering: entry.typed ? "typed" : "word_list",
    section,
    prompt: finalPrompt,
    promptParagraphs: rootPromptParagraphs,
    parts: frozenParts,
    suggestedAnswer: finalSuggestedAnswer,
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

/** Collect paragraph indexes covered by a suggested-answer span. */
function answerParagraphs(answer: SuggestedAnswer | null, into: Set<number>) {
  if (!answer) return;
  if (answer.heading) into.add(answer.heading.paragraph);
  for (const block of answer.blocks) into.add(block.paragraph);
}

/** Attach recoverable prompt figures and suggested-solution diagrams. */
function attachTheoryRecoverableAssets(question: ExtractedTheoryQuestion, blocks: Block[]) {
  const assets: ExtractedTheoryAsset[] = [];
  const flagged = new Set(
    question.warnings
      .filter((warning) => warning.code === "unsupported_content")
      .flatMap((warning) => warning.paragraphs ?? []),
  );
  const answerParas = new Set<number>();
  answerParagraphs(question.suggestedAnswer, answerParas);
  const walkParts = (parts: TheoryPart[]) => {
    for (const part of parts) {
      answerParagraphs(part.suggestedAnswer, answerParas);
      walkParts(part.parts);
    }
  };
  walkParts(question.parts);

  for (const block of blocks) {
    if (block.kind !== "paragraph" || !block.mediaRefs.length) continue;
    const isAnswer = answerParas.has(block.index);
    // Stimulus figures raise unsupported_content; solution diagrams sit in answer spans.
    if (!isAnswer && !flagged.has(block.index)) continue;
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
        role: isAnswer ? "explanation" : "question",
        alt: isAnswer
          ? `Solution figure for Q${question.sourceNumber ?? question.sequence}`
          : `Diagram for Q${question.sourceNumber ?? question.sequence}`,
        recoverable,
      });
    }
  }
  // Keep unsupported_content until staff attach/adopt or reprocess materialises the figure.
  if (assets.length) question.assets = assets;
}

const PASSAGE_SUBSECTION_HEADING = /^\s*(Comprehension(?:\s+\d+)?|Summary(?:\s+\d+)?)\s*$/i;
const PASSAGE_QUESTIONS_HEADING = /^\s*Questions?\s+(?:to|on|for)\s+/i;
const PASSAGE_ANSWERS_HEADING = /^\s*(?:Suggested\s+)?Answers?\s+(?:to|on|for)\s+/i;
const PASSAGE_SECTION_HEADING = /^\s*COMPREHENSION(?:\s*(?:&|AND)\s*SUMMARY)?\s*$/i;

function parsePassagePartList(blocks: Block[]): MutablePart[] {
  const parts: MutablePart[] = [];
  let activeLetter: MutablePart | null = null;
  let active: MutablePart | null = null;

  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    const raw = plain(block);
    if (!raw) continue;
    const fromList = listMarker(block);
    const fromText = leadingMarkers(block.text);
    const markers = fromList ? [fromList, ...fromText.filter((m) => m.level !== fromList.level)] : fromText;

    if (markers.length > 0) {
      const consumed = fromText.at(-1)?.consumed ?? 0;
      const body = consumed ? runsToRich(dropChars(block.runs, consumed)) : runsToRich(block.runs);
      const letter = markers.find((m) => m.level === "letter");
      const roman = markers.find((m) => m.level === "roman");
      const greek = markers.find((m) => m.level === "greek");

      if (letter) {
        activeLetter = newPart(letter.label, roman ? "" : body, block.index);
        parts.push(activeLetter);
        if (roman) {
          const child = newPart(roman.label, body, block.index);
          activeLetter.parts.push(child);
          active = child;
        } else {
          active = activeLetter;
        }
      } else if (roman && activeLetter) {
        const child = newPart(roman.label, body, block.index);
        activeLetter.parts.push(child);
        active = child;
      } else if (roman) {
        const fallback = newPart(roman.label, body, block.index);
        parts.push(fallback);
        active = fallback;
      } else if (greek) {
        const parent = (active && active !== activeLetter && activeLetter?.parts.includes(active))
          ? active
          : (activeLetter?.parts.at(-1) as MutablePart | undefined) ?? activeLetter;
        if (parent) {
          parent.parts.push(newPart(greek.label, body, block.index));
        }
      }
      continue;
    }

    const rich = runsToRich(block.runs);
    if (active && rich) {
      active.prompt = active.prompt ? `${active.prompt}\n${rich}` : rich;
      active.promptParagraphs.push(block.index);
      active.lastParagraph = block.index;
    }
  }
  return parts;
}

function attachPassageAnswers(parts: MutablePart[], answerHeading: Paragraph, answerBlocks: Block[]): MutableAnswer {
  const rootAnswer: MutableAnswer = { heading: contentBlock(answerHeading, "heading"), blocks: [] };
  const parsedAnswers = parsePassagePartList(answerBlocks);
  const byLetter = new Map(parts.map((part) => [part.label.toLowerCase(), part]));

  for (const ans of parsedAnswers) {
    const target = byLetter.get(ans.label.toLowerCase());
    if (!target) {
      if (ans.prompt) {
        rootAnswer.blocks.push({
          kind: "list_item",
          text: `${ans.label}) ${ans.prompt}`,
          paragraph: ans.firstParagraph,
          listLabel: `${ans.label})`,
          unsupported: [],
        });
      }
      continue;
    }
    if (ans.prompt) {
      target.answer.blocks.push({
        kind: "paragraph",
        text: ans.prompt,
        paragraph: ans.firstParagraph,
        listLabel: null,
        unsupported: [],
      });
    }
    for (const sub of ans.parts) {
      const subTarget = target.parts.find((p) => p.label.toLowerCase() === sub.label.toLowerCase());
      if (subTarget) {
        subTarget.answer.blocks.push({
          kind: "paragraph",
          text: sub.prompt,
          paragraph: sub.firstParagraph,
          listLabel: null,
          unsupported: [],
        });
      } else {
        target.answer.blocks.push({
          kind: "list_item",
          text: `(${sub.label}) ${sub.prompt}`,
          paragraph: sub.firstParagraph,
          listLabel: `(${sub.label})`,
          unsupported: [],
        });
      }
    }
  }
  return rootAnswer;
}

function extractPassageTheory(blocks: Block[], metadataBlocks: Block[]): TheoryExtractionResult | null {
  const headings = blocks.filter(
    (block): block is Paragraph => block.kind === "paragraph" && PASSAGE_SUBSECTION_HEADING.test(plain(block)),
  );
  if (!headings.length) return null;

  const topHeading =
    blocks.find((block): block is Paragraph => block.kind === "paragraph" && PASSAGE_SECTION_HEADING.test(plain(block))) ?? null;
  const questions: ExtractedTheoryQuestion[] = [];

  headings.forEach((subsectionHeading, index) => {
    const nextHeadingIndex = headings[index + 1]?.index ?? Number.POSITIVE_INFINITY;
    const range = blocks.filter((block) => block.index >= subsectionHeading.index && block.index < nextHeadingIndex);
    const qHeading = range.find((block): block is Paragraph => block.kind === "paragraph" && PASSAGE_QUESTIONS_HEADING.test(plain(block))) ?? null;
    const aHeading = range.find((block): block is Paragraph => block.kind === "paragraph" && PASSAGE_ANSWERS_HEADING.test(plain(block))) ?? null;

    const passageEnd = qHeading?.index ?? aHeading?.index ?? nextHeadingIndex;
    const passageParagraphs = range.filter(
      (block): block is Paragraph =>
        block.kind === "paragraph" && block.index > subsectionHeading.index && block.index < passageEnd && Boolean(plain(block)),
    );
    const title = plain(subsectionHeading);
    const promptLines = [`**${title}**`, ...passageParagraphs.map((p) => runsToRich(p.runs)).filter(Boolean)];
    const promptParagraphs = [subsectionHeading.index, ...passageParagraphs.map((p) => p.index)];

    const questionBlocks = qHeading
      ? range.filter((block) => block.index > qHeading.index && block.index < (aHeading?.index ?? nextHeadingIndex))
      : [];
    const mutableParts = parsePassagePartList(questionBlocks);

    let rootAnswer: MutableAnswer = { heading: null, blocks: [] };
    if (aHeading) {
      const answerBlocks = range.filter((block) => block.index > aHeading.index);
      rootAnswer = attachPassageAnswers(mutableParts, aHeading, answerBlocks);
    }

    const parts = mutableParts.map(freezePart);
    const warnings: TheoryWarning[] = [];
    const hasAnyAnswer =
      rootAnswer.blocks.length > 0 ||
      parts.some((p) => p.suggestedAnswer !== null || p.parts.some((sub) => sub.suggestedAnswer !== null));
    if (!hasAnyAnswer) {
      warnings.push({
        code: "missing_suggested_answer",
        severity: "info",
        message: "No suggested answer was detected for this section.",
        paragraphs: [subsectionHeading.index],
      });
    }

    const lastParagraph = range.at(-1)?.index ?? subsectionHeading.index;
    questions.push({
      sequence: index + 1,
      sourceNumber: index + 1,
      sourceLabel: title,
      numbering: "typed",
      section: topHeading ? plain(topHeading) : null,
      prompt: promptLines.join("\n\n"),
      promptParagraphs,
      parts,
      suggestedAnswer: answerFrom(rootAnswer),
      warnings,
      unsupported: [],
      source: { startParagraph: subsectionHeading.index, endParagraph: lastParagraph },
      reviewStatus: "needs_confirmation",
    });
  });

  const byStatus: Record<ExtractedTheoryQuestion["reviewStatus"], number> = {
    needs_confirmation: 0,
    needs_attention: 0,
    blocked: 0,
  };
  let partsTotal = 0;
  let suggestedAnswers = 0;
  for (const question of questions) {
    byStatus[question.reviewStatus] += 1;
    partsTotal += countParts(question.parts);
    const countAns = (list: TheoryPart[]): number =>
      list.reduce((sum, part) => sum + (part.suggestedAnswer ? 1 : 0) + countAns(part.parts), 0);
    suggestedAnswers += (question.suggestedAnswer ? 1 : 0) + countAns(question.parts);
  }

  return {
    format: "numbered-theory-prototype-v1",
    heading: topHeading ? { text: plain(topHeading), paragraph: topHeading.index } : null,
    paperSuggestions: paperSuggestions(metadataBlocks),
    sections: [],
    sharedPrompts: [],
    questions,
    documentWarnings: [],
    summary: {
      paragraphs: blocks.length,
      questions: questions.length,
      parts: partsTotal,
      suggestedAnswers,
      ambiguousItems: 0,
      unsupportedItems: 0,
      byStatus,
    },
  };
}

export function extractTheory(blocks: Block[], metadataBlocks: Block[] = blocks): TheoryExtractionResult {
  const documentWarnings: TheoryWarning[] = [];
  const mains = findMainQuestions(blocks);
  if (!mains.length) {
    const passageResult = extractPassageTheory(blocks, metadataBlocks);
    if (passageResult) return passageResult;
  }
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
    const sectionTitle = section?.inlineTitle || (section?.title ? plain(section.title) : null);
    const sectionLabel = section ? `SECTION ${section.label}${sectionTitle ? ` — ${sectionTitle}` : ""}` : null;
    return usesCompactPaths(main, range)
      ? parseCompactQuestion(main, range, index + 1, sectionLabel)
      : parseQuestion(main, range, index + 1, sectionLabel);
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
