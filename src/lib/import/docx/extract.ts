import { looksLikeExamInstruction } from "../exam-instructions.ts";
import { looksLikeTheoryPrompt } from "./content-kinds.ts";
import { isRecoverableImageMime, mimeForMediaPath } from "./media.ts";
import { placeShapePieces, shapeDiagramIsUsable, synthesizeShapeDiagramSvg } from "./shape-diagram.ts";
import type { Block, Paragraph, Run, Unsupported } from "./wordml.ts";

/**
 * Segments DOCX blocks into objective questions for staff review. Nothing here decides an answer:
 * formatting is reported as evidence and every item still needs a person to confirm it.
 */

export type Severity = "error" | "warning" | "info";

export type WarningCode =
  | "missing_question_text"
  | "too_few_options"
  | "unexpected_option_count"
  | "option_labels_irregular"
  | "statement_labels_irregular"
  | "statement_after_options"
  | "text_between_options"
  | "missing_answer_candidate"
  | "multiple_answer_candidates"
  | "answer_conflict"
  | "ambiguous_answer_restatement"
  | "explicit_answer_not_an_option"
  | "weak_answer_signal"
  | "missing_explanation"
  | "explanation_mismatch_suspected"
  | "explanation_possibly_displaced"
  | "explanation_repeats_question"
  | "explanation_low_overlap"
  | "explanation_style_differs"
  | "explanation_reused"
  | "numbering_gap"
  | "numbering_duplicate"
  | "manual_numbering"
  | "unsupported_content"
  | "orphan_content"
  | "theory_prompt_in_option";

export type ExtractionWarning = {
  code: WarningCode;
  severity: Severity;
  message: string;
  paragraphs?: number[];
  relatedQuestion?: number;
};

export type AnswerEvidence = "bold" | "partial_bold" | "highlight" | "underline" | "colour" | "explicit_answer_line";

export type ExtractedOption = {
  label: string;
  /** Option text in the app's rich-text syntax, without the label. */
  text: string;
  paragraph: number;
  evidence: AnswerEvidence[];
};

export type ExtractedStatement = { label: string; text: string; paragraph: number };

export type AnswerCandidate = {
  status: "candidate" | "missing" | "multiple" | "conflict";
  label: string | null;
  optionIndex: number | null;
  basis: "formatting" | "explicit" | null;
  evidence: string;
};

export type ReviewStatus = "needs_confirmation" | "needs_attention" | "blocked";

export type ExtractedAsset = {
  key: string;
  paragraph: number;
  embedId: string;
  path: string;
  mime: string;
  role: "question" | "explanation" | "shared";
  alt: string;
  recoverable: boolean;
  /** In-memory bytes for synthesised diagrams (SVG) that are not zip media parts. */
  bytes?: Uint8Array;
  /** All source paragraphs merged into this diagram asset. */
  sourceParagraphs?: number[];
};

export type ExtractedQuestion = {
  sequence: number;
  sourceNumber: number | null;
  sourceLabel: string | null;
  numbering: "word_list" | "typed";
  /** Stem only, in rich-text syntax. */
  stem: string;
  statements: ExtractedStatement[];
  /** Stem plus statements, ready for the Question Bank's question_text field. */
  questionText: string;
  options: ExtractedOption[];
  answer: AnswerCandidate;
  explanation: string | null;
  metadata: { topic?: string; difficulty?: string };
  paragraphs: { question: number; all: number[] };
  unsupported: Unsupported[];
  /** Recoverable embeds discovered for this question (bytes resolved later). */
  assets?: ExtractedAsset[];
  warnings: ExtractionWarning[];
  reviewStatus: ReviewStatus;
};

export type PaperSuggestion = {
  field: "exam" | "year" | "subject" | "paper_number" | "paper_type" | "session" | "country" | "duration" | "instructions";
  value: string | null;
  source: "detected" | "missing";
  paragraph?: number;
};

export type ExtractionResult = {
  format: "numbered-objective-v1";
  preamble: { paragraph: number; text: string }[];
  paperSuggestions: PaperSuggestion[];
  questions: ExtractedQuestion[];
  documentWarnings: ExtractionWarning[];
  summary: {
    paragraphs: number;
    questions: number;
    options: number;
    answerCandidates: number;
    missingExplanations: number;
    byStatus: Record<ReviewStatus, number>;
    warningCounts: Partial<Record<WarningCode, number>>;
  };
};

export type ExtractOptions = {
  /** Expected options per question; other counts are flagged, not rejected. */
  expectedOptions?: number;
  /** Formatting treated as an answer candidate. Only bold is used until the client confirms. */
  answerFormatting?: "bold";
};

type Role =
  | { kind: "question"; number: number | null; label: string | null; runs: Run[]; typed: boolean }
  | { kind: "option"; label: string; runs: Run[] }
  | { kind: "statement"; label: string; runs: Run[] }
  | { kind: "answer_line"; label: string; explanationRuns: Run[] }
  | { kind: "explanation_label"; runs: Run[] }
  | { kind: "meta"; key: "topic" | "difficulty"; value: string }
  | { kind: "text"; runs: Run[] }
  | { kind: "empty" };

const TYPED_QUESTION = /^\s*(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.)]\s+/i;
/** Standalone heading such as "Question 1" or "Question 53" whose stem follows on the next paragraph. */
const STANDALONE_QUESTION_HEADING = /^\s*Q(?:uestion)?\s+(\d{1,3})\s*[:.)]?\s*$/i;
const TYPED_OPTION = /^\s*\(?([A-Ha-h])[.)]\s+/;
/** Source sometimes drops the dot: "C individuals changing jobs." — only used once options have started. */
const LOOSE_TYPED_OPTION = /^\s*([A-Ha-h])\s+(?=[a-z])/;
const TYPED_STATEMENT = /^\s*\(?(i{1,3}|iv|vi{0,3}|ix|x|I{1,3}|IV|VI{0,3}|IX|X)[.)]\s+/;
/** "Answer: C", "ANS: D", "ANSWER C", or "correct answer - B". */
const ANSWER_LINE = /^\s*(?:correct\s+)?(?:ans(?:wer)?)\s*[:\-–]?\s*\(?([A-Ha-h])\)?\s*\.?\s*$/i;
/** "Correct Answer: C. faulty" or "Correct Answer: A. Literature (Folktales are part of literature.)". */
const ANSWER_LINE_WITH_TEXT = /^\s*(?:correct\s+)?(?:ans(?:wer)?)\s*[:\-–]\s*\(?([A-Ha-h])\)?[.)]\s+(.+?)\s*$/i;
const ANSWER_WITH_EXPLANATION = /^\s*([A-Ha-h])\s*=\s*(.+?)\s*$/;
/** Structural headings that start a new part, section, or shared passage inside an objective paper. */
const PART_HEADING = /^\s*PART\s+[A-Z0-9]+\b/i;
const SECTION_HEADING = /^\s*SECTION\s+[IVX0-9A-Z]+\b/i;
const SUBSECTION_HEADING = /^\s*(?:SECTION\s+[IVX0-9A-Z]+\b|PART\s+[A-Z0-9]+\b)/i;
const PASSAGE_HEADING = /^\s*(Passage\s+[A-Z0-9]+(?:\s*\((?:Questions?\s*)?(\d{1,3})\s*[–—-]\s*(\d{1,3})\))?)\s*$/i;
/** Inline parenthesised pipe options such as "stem (A. foo | B. bar | C. baz | D. qux) — Correct Answer: A. foo." */
const INLINE_PIPE_OPTIONS =
  /^([\s\S]+?)\s*\(\s*(A[.)]\s+[^|]+\|\s*B[.)]\s+[^|]+(?:\|\s*[C-H][.)]\s+[^|)]+)*)\s*\)(?:\s*[—–-]\s*(?:Correct\s+)?Ans(?:wer)?\s*[:\-–]\s*\(?([A-Ha-h])\)?(?:[.)]\s*([\s\S]*))?)?\s*$/i;
/** Option text that continues into "ANSWER: B EXPLANATION: …" on the same paragraph. */
const INLINE_ANSWER_TAIL = /\s+(?:\*\*)?(?:correct\s+)?(?:ans(?:wer)?)\s*[:\-–]\s*\(?([A-Ha-h])\)?/i;
/** Bare answer letter after choices (e.g. "D." alone when the option text is a drawing/equation). */
const BARE_ANSWER_LETTER = /^\s*\(?([A-Ha-h])\)?\s*[.)]?\s*$/;
const EXPLANATION_LABEL = /^\s*explanation\s*[:\-–]\s*/i;
const META_LINE = /^\s*(topic|difficulty)\s*[:\-–]\s*(.+?)\s*$/i;
const ROMAN_LIST_CORE = /^(I{1,3}|IV|V|VI{0,3}|IX|X)$/i;

/** Word list label rendered as I / II even when numFmt is decimal. */
export function listLabelLooksRoman(label: string) {
  const core = label.replace(/[.)(\s]/g, "");
  return Boolean(core && ROMAN_LIST_CORE.test(core));
}

/**
 * True when a newly classified question should continue the open draft instead of
 * starting a false split (Roman or sub-numbered instructions under an open stem).
 */
export function falseSplitQuestionContinuation(
  current: {
    phase: "stem" | "options" | "after";
    options: unknown[];
    explicitAnswer: unknown | null;
    role: Extract<Role, { kind: "question" }>;
  },
  role: Extract<Role, { kind: "question" }>,
  paragraphText: string,
) {
  // Stem phase covers Roman/instruction lines that arrive before any option block.
  if (current.phase !== "stem") return false;
  if (current.options.length > 0 || current.explicitAnswer) return false;
  const currentNumber = current.role.number;
  const nextNumber = role.number;
  if (currentNumber != null && nextNumber != null && nextNumber === currentNumber + 1) return false;
  if (currentNumber != null && nextNumber != null && nextNumber <= currentNumber) return true;
  if (listLabelLooksRoman(role.label ?? "")) return true;
  if (TYPED_STATEMENT.exec(paragraphText)) return true;
  const body = paragraphText.trim();
  if (body && !TYPED_QUESTION.exec(body) && !STANDALONE_QUESTION_HEADING.test(body)) {
    if (currentNumber != null && nextNumber != null && nextNumber < currentNumber) return true;
    if (
      currentNumber != null &&
      nextNumber != null &&
      nextNumber <= 3 &&
      currentNumber >= 10 &&
      body.split(/\s+/).filter(Boolean).length >= 4
    ) {
      return true;
    }
  }
  return false;
}

/** Removes the first `count` characters from a run list, keeping formatting of the remainder. */
function dropChars(runs: Run[], count: number): Run[] {
  const out: Run[] = [];
  let rest = count;
  for (const run of runs) {
    if (rest >= run.text.length) {
      rest -= run.text.length;
      continue;
    }
    out.push({ ...run, text: run.text.slice(rest) });
    rest = 0;
  }
  return out;
}

const hasContent = (s: string) => /[\p{L}\p{N}]/u.test(s);

function classify(p: Paragraph): Role {
  const text = p.text;
  if (!text.trim()) return { kind: "empty" };

  if (p.list) {
    const f = p.list.format;
    if (f === "decimal" || f === "decimalZero") {
      if (p.list.level === 0) {
        const body = text;
        if (listLabelLooksRoman(p.list.label) || TYPED_STATEMENT.exec(body)) {
          return { kind: "statement", label: p.list.label, runs: p.runs };
        }
        return { kind: "question", number: p.list.value, label: p.list.label, runs: p.runs, typed: false };
      }
      return { kind: "statement", label: p.list.label, runs: p.runs };
    }
    if (f === "upperLetter" || f === "lowerLetter") {
      const listLabel = p.list.label.replace(/[.)(\s]/g, "").toUpperCase();
      // Word often continues A–D numbering onto the typed answer line ("B. …"), labelling it E.
      // Prefer the letter written in the paragraph when it disagrees with the list label.
      const typed = TYPED_OPTION.exec(text);
      if (typed) {
        const typedLabel = typed[1].toUpperCase();
        if (typedLabel !== listLabel) {
          return { kind: "option", label: typedLabel, runs: dropChars(p.runs, typed[0].length) };
        }
      }
      return { kind: "option", label: listLabel, runs: p.runs };
    }
    if (f === "upperRoman" || f === "lowerRoman") return { kind: "statement", label: p.list.label, runs: p.runs };
  }

  const answer = ANSWER_LINE.exec(text);
  if (answer) return { kind: "answer_line", label: answer[1].toUpperCase(), explanationRuns: [] };
  const answerWithText = ANSWER_LINE_WITH_TEXT.exec(text);
  if (answerWithText) {
    const rest = answerWithText[2].trim();
    const parenNote = /\(([^()]{8,})\)\s*$/.exec(rest);
    const explanationRuns: Run[] = parenNote
      ? [{ text: parenNote[1].trim(), bold: false, italic: false, underline: false, highlight: null, color: null }]
      : [];
    return { kind: "answer_line", label: answerWithText[1].toUpperCase(), explanationRuns };
  }
  const answerWithExplanation = ANSWER_WITH_EXPLANATION.exec(text);
  if (answerWithExplanation) {
    return {
      kind: "answer_line",
      label: answerWithExplanation[1].toUpperCase(),
      explanationRuns: dropChars(p.runs, text.indexOf("=") + 1),
    };
  }
  const meta = META_LINE.exec(text);
  if (meta) return { kind: "meta", key: meta[1].toLowerCase() as "topic" | "difficulty", value: meta[2] };
  const expl = EXPLANATION_LABEL.exec(text);
  if (expl) return { kind: "explanation_label", runs: dropChars(p.runs, expl[0].length) };

  if (!p.list) {
    const standaloneQ = STANDALONE_QUESTION_HEADING.exec(text);
    if (standaloneQ) {
      return { kind: "question", number: Number(standaloneQ[1]), label: standaloneQ[0].trim(), runs: [], typed: true };
    }
    const q = TYPED_QUESTION.exec(text);
    if (q) return { kind: "question", number: Number(q[1]), label: q[0].trim(), runs: dropChars(p.runs, q[0].length), typed: true };
    const s = TYPED_STATEMENT.exec(text);
    if (s) return { kind: "statement", label: s[0].trim(), runs: dropChars(p.runs, s[0].length) };
    const o = TYPED_OPTION.exec(text.replace(/^([АВСЕН])(?=[.)]\s)/, c => ({ А: "A", В: "B", С: "C", Е: "E", Н: "H" })[c] ?? c));
    if (o) return { kind: "option", label: o[1].toUpperCase(), runs: dropChars(p.runs, o[0].length) };
  }

  const prefix = p.list && p.list.format === "bullet" ? [{ ...p.runs[0], text: "- " } as Run] : [];
  return { kind: "text", runs: [...prefix, ...p.runs] };
}

const allWith = (runs: Run[], pick: (r: Run) => boolean) => {
  const relevant = runs.filter((r) => hasContent(r.text));
  return relevant.length > 0 && relevant.every(pick);
};
const someWith = (runs: Run[], pick: (r: Run) => boolean) => runs.some((r) => hasContent(r.text) && pick(r));

const SCRIPT_CHARS: Record<"superscript" | "subscript", Record<string, string>> = {
  superscript: {
    "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
    "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
    n: "ⁿ", i: "ⁱ",
  },
  subscript: {
    "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
    "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎",
    a: "ₐ", e: "ₑ", o: "ₒ", x: "ₓ", h: "ₕ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", p: "ₚ", s: "ₛ", t: "ₜ",
  },
};

/** Prefer Unicode for chemical charges and indices so formulas stay readable outside math mode. */
function scriptRichText(text: string, script: "superscript" | "subscript") {
  const map = SCRIPT_CHARS[script];
  let out = "";
  for (const char of text) {
    const mapped = map[char];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

/**
 * Converts runs to the app's rich-text syntax. Formatting that covers the whole paragraph is
 * treated as styling (or answer marking) rather than emphasis, so it is not repeated in the text.
 */
export function runsToRich(runs: Run[]): string {
  if (runs.length === 1 && runs[0].text.startsWith(":::eps-table ")) return runs[0].text;
  const wholeBold = allWith(runs, (r) => r.bold);
  const wholeItalic = allWith(runs, (r) => r.italic);
  const wholeUnderline = allWith(runs, (r) => r.underline);
  const groups: { text: string; bold: boolean; italic: boolean; underline: boolean }[] = [];
  for (const run of runs) {
    const escaped = run.text.replace(/\t/g, " ").replace(/\\/g, "\\\\").replace(/\*/g, "\\*");
    let text = escaped;
    if (run.equation) {
      text = `\\(${run.text}\\)`;
    } else if (run.text.trim() && (run.script === "superscript" || run.script === "subscript")) {
      text = scriptRichText(run.text, run.script)
        ?? `\\(${run.script === "superscript" ? "^" : "_"}{${escaped}}\\)`;
    }
    const bold = run.bold && !wholeBold;
    const italic = run.italic && !wholeItalic;
    const underline = run.underline && !wholeUnderline;
    const last = groups[groups.length - 1];
    if (last && last.bold === bold && last.italic === italic && last.underline === underline) last.text += text;
    else groups.push({ text, bold, italic, underline });
  }
  const out = groups
    .map((g) => {
      if ((!g.bold && !g.italic && !g.underline) || !hasContent(g.text)) return g.text;
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(g.text)!;
      const mark = g.bold && g.italic ? "***" : g.bold ? "**" : g.italic ? "*" : "";
      let wrapped = mark ? `${mark}${m[2]}${mark}` : m[2];
      if (g.underline) wrapped = `++${wrapped}++`;
      return `${m[1]}${wrapped}${m[3]}`;
    })
    .join("");
  return out
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .join("\n")
    .trim();
}

const plain = (runs: Run[]) => runs.map((r) => r.text).join("").replace(/\s+/g, " ").trim();

const STOP = new Set(
  "about above after again against also among and another any are because been before being below between both but can cannot could does doing down during each even every following from further have having here into itself just made make many more most much must nor not now only other our out over own same should some such than that the their them then there these they this those through too under until upon very was were what when where which while who whom why will with within without would your".split(" "),
);

/** Crude, deterministic word keys for overlap checks: lower-case, plural-folded, 5-character prefix. */
function keys(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^\p{L}]+/u)) {
    if (raw.length < 4 || STOP.has(raw)) continue;
    const word = raw.endsWith("ies") ? `${raw.slice(0, -3)}y` : raw;
    out.add(word.length >= 5 ? word.slice(0, 5) : word);
  }
  return out;
}

const intersects = (a: Set<string>, b: Set<string>) => [...a].some((k) => b.has(k));

type SharedPassageContext = {
  title: string;
  start: number | null;
  end: number | null;
  indices?: number[];
  paragraphs: Run[][];
};

type SectionContext = {
  part: string | null;
  section: string | null;
  instructions: string[];
};

type Draft = {
  sequence: number;
  role: Extract<Role, { kind: "question" }>;
  paragraph: number;
  stemRuns: Run[][];
  sectionContext?: SectionContext | null;
  sharedPassage?: { title: string; body: string } | null;
  statements: { label: string; runs: Run[]; paragraph: number; stemOffset: number }[];
  options: { label: string; runs: Run[]; paragraph: number }[];
  explanation: { runs: Run[]; paragraph: number }[];
  explicitAnswer: { label: string; paragraph: number } | null;
  metadata: { topic?: string; difficulty?: string };
  all: number[];
  unsupported: Unsupported[];
  warnings: ExtractionWarning[];
  phase: "stem" | "options" | "after";
};

function warn(target: { warnings: ExtractionWarning[] }, code: WarningCode, severity: Severity, message: string, extra: Partial<ExtractionWarning> = {}) {
  target.warnings.push({ code, severity, message, ...extra });
}

function expectedLabels(kind: "option" | "statement", count: number): string[] {
  const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  return Array.from({ length: count }, (_, i) => (kind === "option" ? String.fromCharCode(65 + i) : roman[i] ?? String(i + 1)));
}

const normaliseLabel = (label: string) => label.replace(/[.)(\s]/g, "").toUpperCase();

/** Map common Unicode sub/superscript digits so "H₂" aligns with "H2". */
function asciiDigits(text: string) {
  return text.replace(/[₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (ch) => {
    const sub = "₀₁₂₃₄₅₆₇₈₉".indexOf(ch);
    if (sub >= 0) return String(sub);
    const sup = "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(ch);
    return sup >= 0 ? String(sup) : ch;
  });
}

/** Collapse for comparing option text with a later answer restatement (e.g. "1. 20 Ω" vs "1.2Ω"). */
function compactOptionText(text: string) {
  return asciiDigits(text)
    .toLowerCase()
    .replace(/\*+/g, "")
    .replace(/[^a-z0-9\u00c0-\u024f]+/gi, "");
}

function firstLinePlain(text: string) {
  return text.split(/\n/)[0]?.replace(/\*+/g, "").replace(/\s+/g, " ").trim() ?? "";
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * When the answer letter was lost (e.g. inside an equation), recover it only if exactly one
 * option's wording appears as a distinct phrase in the explanation.
 */
function uniqueExplanationOptionMatch(explanation: string, opts: ExtractedOption[]): number | null {
  const hay = asciiDigits(explanation.replace(/\*+/g, "")).replace(/\s+/g, " ").toLowerCase();
  const hits: { index: number; length: number }[] = [];
  for (let i = 0; i < opts.length; i += 1) {
    const opt = asciiDigits(opts[i].text.replace(/\*+/g, ""))
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (opt.length < 2) continue;
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(opt)}(?=[^a-z0-9]|$)`, "i");
    if (re.test(hay)) hits.push({ index: i, length: opt.length });
  }
  if (!hits.length) return null;
  // Drop shorter phrases that are only substrings of a longer matched option (e.g. "0.4" vs "0.04").
  const longest = Math.max(...hits.map((h) => h.length));
  const primary = hits.filter((h) => h.length === longest);
  return primary.length === 1 ? primary[0].index : null;
}

/**
 * True when a candidate option paragraph restates an existing option's text
 * (common WASSCE pattern: A–D choices, then "B. 700 N" + explanation).
 */
function textsAlignAsRestatement(optionText: string, candidateText: string) {
  const opt = asciiDigits(optionText.replace(/\*+/g, "").replace(/\s+/g, " ").trim()).toLowerCase();
  const first = asciiDigits(firstLinePlain(candidateText)).toLowerCase();
  if (!opt || !first) return false;
  if (first === opt || first.startsWith(`${opt} `) || first.startsWith(`${opt}.`) || opt.startsWith(first)) return true;
  const oc = compactOptionText(opt);
  const fc = compactOptionText(first);
  return Boolean(oc && fc && (fc === oc || fc.startsWith(oc) || oc.startsWith(fc)));
}

/** Drop the restated option wording from the start of an answer paragraph; keep the explanation. */
function stripRestatedOptionPrefix(runs: Run[], optionText: string): Run[] {
  const target = compactOptionText(optionText);
  if (!target) return runs;
  let consumed = "";
  let cut = 0;
  for (const run of runs) {
    for (let i = 0; i < run.text.length; i += 1) {
      const ch = run.text[i];
      cut += 1;
      const next = compactOptionText(consumed + ch);
      if (target.startsWith(next)) {
        consumed += ch;
        if (next === target) return dropChars(runs, cut);
        continue;
      }
      // Skip punctuation/space that compactOptionText ignores.
      if (!/[a-z0-9\u00c0-\u024f]/i.test(ch)) continue;
      return runs;
    }
  }
  return dropChars(runs, cut);
}

/**
 * After a complete option list, a typed "B. …" line that restates option B is an answer key,
 * not a fifth choice. Bold alone never decides this — the letter must match an existing option
 * and the text must align with that option.
 */
function answerRestatement(
  draft: Draft,
  role: Extract<Role, { kind: "option" }>,
  expectedOptions: number,
): { kind: "match"; explanationRuns: Run[] } | { kind: "ambiguous" } | null {
  if (draft.options.length < 2) return null;
  const label = normaliseLabel(role.label);
  const matchedIndex = draft.options.findIndex((option) => normaliseLabel(option.label) === label);
  const fullSet = draft.options.length >= expectedOptions;
  const isRepeat = matchedIndex >= 0;

  // New letter after a full A–D set (e.g. E) stays a genuine extra option.
  if (!isRepeat) return fullSet ? null : null;
  // Repeated letter before the list is complete is irregular source structure — keep as option.
  if (!fullSet && draft.phase !== "after") return null;

  const matched = draft.options[matchedIndex];
  const candidatePlain = plain(role.runs);
  if (!textsAlignAsRestatement(plain(matched.runs), candidatePlain)) {
    return fullSet || draft.phase === "after" ? { kind: "ambiguous" } : null;
  }
  const remainder = stripRestatedOptionPrefix(role.runs, plain(matched.runs));
  // Drop a leading newline left after the restated answer line inside the same paragraph.
  const trimmed =
    remainder.length && !hasContent(remainder[0].text) && /^[\s\n]*$/.test(remainder[0].text)
      ? dropChars(remainder, remainder[0].text.length)
      : remainder[0]?.text.startsWith("\n")
        ? dropChars(remainder, 1)
        : remainder;
  return { kind: "match", explanationRuns: trimmed };
}

function looksLikeUnnumberedQuestionStem(text: string) {
  if (!hasContent(text.trim())) return false;
  if (TYPED_QUESTION.exec(text)) return false;
  if (ANSWER_LINE.exec(text)) return false;
  if (EXPLANATION_LABEL.exec(text)) return false;
  if (TYPED_OPTION.exec(text)) return false;
  if (BARE_ANSWER_LETTER.exec(text.trim())) return false;
  return true;
}

/** Distinguish a dropped question number stem from a short explanation sentence. */
function readsLikeObjectiveStem(text: string) {
  if (!looksLikeUnnumberedQuestionStem(text)) return false;
  const trimmed = text.trim();
  if (/\?\s*$/.test(trimmed)) return true;
  if (/\b(except|were|was|is|are|following|below|which|what|how|why|when|where|who)\b/i.test(trimmed)) return true;
  return trimmed.split(/\s+/).filter(Boolean).length >= 8;
}

function peelTrailingStemFromExplanation(draft: Draft): { runs: Run[]; paragraph: number } | null {
  const last = draft.explanation[draft.explanation.length - 1];
  if (!last) return null;
  const text = plain(last.runs);
  if (!readsLikeObjectiveStem(text)) return null;
  return { runs: last.runs, paragraph: last.paragraph };
}

function beginInferredQuestion(
  drafts: Draft[],
  prior: Draft,
  runs: Run[],
  paragraph: number,
  unsupported: Unsupported[],
): Draft {
  const inferred = prior.role.number != null ? prior.role.number + 1 : null;
  const role: Extract<Role, { kind: "question" }> = {
    kind: "question",
    number: inferred,
    label: inferred != null ? String(inferred) : null,
    runs,
    typed: false,
  };
  const draft: Draft = {
    sequence: drafts.length + 1,
    role,
    paragraph,
    stemRuns: [runs],
    statements: [],
    options: [],
    explanation: [],
    explicitAnswer: null,
    metadata: {},
    all: [paragraph],
    unsupported: [...unsupported],
    warnings: [],
    phase: "stem",
  };
  if (inferred == null) {
    warn(draft, "manual_numbering", "info", "A new question started without a typed number after the previous item.");
  } else {
    warn(draft, "manual_numbering", "info", `Question number ${inferred} was inferred because the source omitted the typed prefix.`);
  }
  return draft;
}

export function extractQuestions(blocks: Block[], options: ExtractOptions = {}): ExtractionResult {
  const expectedOptions = options.expectedOptions ?? 4;
  const drafts: Draft[] = [];
  const preamble: { paragraph: number; text: string }[] = [];
  const document = { warnings: [] as ExtractionWarning[] };
  let current: Draft | null = null;
  let pendingAfterOptions: Draft["statements"] = [];
  let activePart: string | null = null;
  let activeSection: string | null = null;
  let sectionInstructions: string[] = [];
  let category: string | null = null;
  let paperDirection: string | null = null;
  let activePassage: SharedPassageContext | null = null;

  for (const [offset, block] of blocks.entries()) {
    if (block.kind === "table") {
      if (activePassage && !current && block.text && !block.unsupported.length) {
        activePassage.indices?.push(block.index);
        const runs = [{ text: block.text, bold: false, italic: false, underline: false, highlight: null, color: null }];
        activePassage.paragraphs.push(runs);
        continue;
      }
      const target = current ?? document;
      if (current) {
        current.unsupported.push(...block.unsupported);
        current.all.push(block.index);
        const runs = [{ text: block.text, bold: false, italic: false, underline: false, highlight: null, color: null }];
        if (current.phase === "after") current.explanation.push({ runs, paragraph: block.index });
        else current.stemRuns.push(runs);
      }
      if (!current || block.unsupported.length) {
        warn(target, "unsupported_content", "error", `Review the table at paragraph ${block.index}. Confirm its association and any missing cell content.`, { paragraphs: [block.index] });
      }
      continue;
    }

    let role = classify(block);
    if (current) {
      let next = offset + 1;
      while (next < blocks.length && blocks[next].kind === "paragraph" && !blocks[next].text.trim()) next++;
      const following = blocks[next];
      const nextRole = following?.kind === "paragraph" ? classify(following) : null;
      if (role.kind === "question" && role.number === 1 && current.phase === "stem"
          && nextRole?.kind === "statement" && normaliseLabel(nextRole.label) === "II") {
        // Document often types Roman I as "1."; keep the I/II/III sequence for staff preview.
        role = { kind: "statement", label: "I", runs: role.runs };
      } else if (role.kind === "question" && !role.typed && current.options.length >= expectedOptions
          && role.number !== (current.role.number ?? 0) + 1 && block.runs.some(r => r.equation)
          && block.text.includes("=") && !block.text.includes("?") && nextRole?.kind !== "option") {
        role = { kind: "explanation_label", runs: block.runs };
      } else if (role.kind === "text" && current.role.number !== null && current.options.length >= expectedOptions) {
        const heading = /^\s*(\d{1,3})\s+(?=[A-Z])/.exec(block.text);
        if (heading && Number(heading[1]) === current.role.number + 1
            && (nextRole?.kind === "statement" || nextRole?.kind === "option" || (following && /^A\s+\S/.test(following.text) && block.text.trimEnd().endsWith("?")))) {
          role = { kind: "question", number: Number(heading[1]), label: heading[1], typed: true, runs: dropChars(block.runs, heading[0].length) };
        }
      }
    }
    // Accept unpunctuated option labels only in a corroborated A, B, C sequence.
    if (current && role.kind === "text" && current.phase !== "after") {
      const loose = /^([A-H])\s+(?=\S)/.exec(block.text);
      const following = blocks[offset + 1];
      if (loose && loose[1] === String.fromCharCode(65 + current.options.length)
          && (current.options.length > 0 || (following && /^B[.)]?\s/.test(following.text)))) {
        role = { kind: "option", label: loose[1], runs: dropChars(block.runs, loose[0].length) };
      }
    }
    if (role.kind === "empty") {
      if (block.unsupported.length) {
        const target = current ?? document;
        if (activePassage && !current) activePassage.indices?.push(block.index);
        if (current) {
          current.unsupported.push(...block.unsupported);
          current.all.push(block.index);
        }
        warn(target, "unsupported_content", "error", `Paragraph ${block.index} contains ${describe(block.unsupported)} with no text.`, { paragraphs: [block.index] });
      }
      continue;
    }

    if (role.kind === "text") {
      const trimmedText = plain(role.runs);
      // Bound a passage by document position as well as printed number. A new
      // option may restart at exactly the same number as the preceding option.
      const boundary = !current || current.phase === "after" || current.options.length >= expectedOptions;
      const range = /^(?=.{1,360}$)(?=.*\b(?:use|study|read|based|apply|refer|following|extract|passage|figure|table|diagram|information|experiment|scenario|data|below)\b)(?!.*\b(?:answers?|solutions?|explanations?|marking)\s*(?:key|scheme|:))(.+?\bquestions?\s+(\d{1,3})\s*(?:to|through|and|[-\u2013\u2014])\s*(\d{1,3})\b.*)$/i.exec(trimmedText);
      const passageMatch = PASSAGE_HEADING.exec(trimmedText) ?? (range && Number(range[2]) <= Number(range[3]) ? range : null);
      if (boundary && /^(prose|drama|poetry)[:.]?$/i.test(trimmedText)) {
        category = trimmedText;
        current = null;
        activeSection = null;
        activePassage = null;
        sectionInstructions = [];
        preamble.push({ paragraph: block.index, text: trimmedText });
        continue;
      }
      if (boundary && /^(?:answer|attempt|choose|select)\b.*\b(?:either|any (?:one )?set|alternative|from each)\b/i.test(trimmedText)) {
        current = null;
        activePassage = null;
        sectionInstructions.push(trimmedText);
        preamble.push({paragraph:block.index,text:trimmedText});
        warn(document, "unsupported_content", "warning", "Confirm the alternative sets and required counts on the draft paper before publication.", {paragraphs:[block.index]});
        continue;
      }
      if (boundary && /^(?:answers?|solutions?|marking scheme|explanations?)(?:\s+key)?\s*[:.]?$/i.test(trimmedText)) {
        activePassage = null;
        sectionInstructions = [];
        if (!current) break;
        current.phase = "after";
        continue;
      }
      if (passageMatch && boundary) {
        current = null;
        activePassage = {
          indices: [block.index],
          title: passageMatch[1].trim(),
          start: passageMatch[2] ? Number(passageMatch[2]) : null,
          end: passageMatch[3] ? Number(passageMatch[3]) : null,
          paragraphs: [],
        };
        continue;
      }
      if (SUBSECTION_HEADING.test(trimmedText) && boundary) {
        current = null;
        activePassage = null;
        sectionInstructions = [];
        if (PART_HEADING.test(trimmedText)) {
          category = null;
          activePart = trimmedText;
          activeSection = null;
        } else if (SECTION_HEADING.test(trimmedText)) {
          activeSection = [category, trimmedText].filter(Boolean).join(" \u00b7 ");
        }
        preamble.push({ paragraph: block.index, text: trimmedText });
        continue;
      }
    }

    if (block.unsupported.length) {
      const target = current && role.kind !== "question" ? current : null;
      const note = { code: "unsupported_content" as const, severity: "error" as const, message: `Paragraph ${block.index} contains ${describe(block.unsupported)} that cannot be imported.`, paragraphs: [block.index] };
      if (role.kind === "question") {
        // Attached once the new draft exists below.
      } else if (target) {
        target.unsupported.push(...block.unsupported);
        target.warnings.push(note);
      } else {
        document.warnings.push(note);
      }
    }

    if (role.kind === "question") {
      if (current && falseSplitQuestionContinuation(current, role, plain(role.runs))) {
        current.all.push(block.index);
        if (block.unsupported.length) {
          current.unsupported.push(...block.unsupported);
          warn(
            current,
            "unsupported_content",
            "error",
            `Paragraph ${block.index} contains ${describe(block.unsupported)} that cannot be imported.`,
            { paragraphs: [block.index] },
          );
        }
        const body = plain(role.runs);
        const typedStatement = TYPED_STATEMENT.exec(body);
        if (typedStatement || listLabelLooksRoman(role.label ?? "")) {
          current.statements.push({
            stemOffset: current.stemRuns.length,
            label: typedStatement?.[1] ?? role.label ?? String(current.statements.length + 1),
            runs: typedStatement ? dropChars(role.runs, typedStatement[0].length) : role.runs,
            paragraph: block.index,
          });
        } else if (role.runs.length) {
          current.stemRuns.push(role.runs);
        } else if (role.label) {
          current.stemRuns.push([
            { text: `${role.label} `, bold: false, italic: false, underline: false, highlight: null, color: null },
          ]);
        }
        continue;
      }
      let sharedPassage: Draft["sharedPassage"] = null;
      if (activePassage) {
        const inRange =
          activePassage.start != null && activePassage.end != null
            ? role.number != null && role.number >= activePassage.start && role.number <= activePassage.end
            : true;
        if (inRange) {
          const body = activePassage.paragraphs.map(runsToRich).filter(Boolean).join("\n\n");
          if (body || activePassage.start != null) {
            sharedPassage = { title: activePassage.title, body };
          }
        } else if (activePassage.end != null && role.number != null && role.number > activePassage.end) {
          activePassage = null;
        }
      }
      const sectionContext: SectionContext | null =
        activePart || activeSection || category || sectionInstructions.length > 0 || paperDirection
          ? { part: activePart, section: activeSection ?? category, instructions: [...(paperDirection ? [paperDirection] : []), ...sectionInstructions] }
          : null;
      current = {
        sequence: drafts.length + 1,
        role,
        paragraph: block.index,
        stemRuns: role.runs.length ? [role.runs] : [],
        sectionContext,
        sharedPassage,
        statements: [],
        options: [],
        explanation: [],
        explicitAnswer: null,
        metadata: {},
        all: [...(sharedPassage ? activePassage?.indices ?? [] : []), block.index],
        unsupported: [...block.unsupported],
        warnings: [],
        phase: "stem",
      };
      if (block.unsupported.length) warn(current, "unsupported_content", "error", `Paragraph ${block.index} contains ${describe(block.unsupported)} that cannot be imported.`, { paragraphs: [block.index] });
      if (pendingAfterOptions.length) {
        current.statements.push(...pendingAfterOptions);
        warn(
          current,
          "statement_after_options",
          "warning",
          "Numbered statements that appeared after the previous question's options were attached here for review.",
          { paragraphs: pendingAfterOptions.map((row) => row.paragraph) },
        );
        pendingAfterOptions = [];
      }
      drafts.push(current);
      continue;
    }

    if (!current) {
      if (role.kind === "text") {
        if (activePassage) {
          activePassage.indices?.push(block.index);
          activePassage.paragraphs.push(role.runs);
        } else if (activePart || activeSection || category) {
          const rich = runsToRich(role.runs);
          if (rich) sectionInstructions.push(rich);
        } else {
          if (/^(?:answer|attempt|choose|select|instructions?[:.])\b/i.test(block.text.trim()) && !/^(?:answer|answers)\s*(?:key|:|scheme)/i.test(block.text.trim())) paperDirection = block.text.trim();
          preamble.push({ paragraph: block.index, text: plain(role.runs) });
        }
      } else warn(document, "orphan_content", "warning", `Paragraph ${block.index} looks like part of a question but appears before the first question.`, { paragraphs: [block.index] });
      continue;
    }

    current.all.push(block.index);
    switch (role.kind) {
      case "option": {
        if (
          current.phase === "after" &&
          normaliseLabel(role.label) === "A" &&
          current.options.length >= expectedOptions
        ) {
          const prelude = answerRestatement(current, role, expectedOptions);
          if (prelude?.kind === "ambiguous" || prelude === null) {
            const peeled = peelTrailingStemFromExplanation(current);
            if (peeled) {
              const prior = current;
              prior.explanation = prior.explanation.filter((entry) => entry.paragraph !== peeled.paragraph);
              current = beginInferredQuestion(drafts, prior, peeled.runs, peeled.paragraph, []);
              drafts.push(current);
            }
          }
        }
        const restatement = answerRestatement(current, role, expectedOptions);
        if (restatement?.kind === "match") {
          current.explicitAnswer = { label: normaliseLabel(role.label), paragraph: block.index };
          current.phase = "after";
          if (hasContent(plain(restatement.explanationRuns))) {
            current.explanation.push({ runs: restatement.explanationRuns, paragraph: block.index });
          }
          break;
        }
        if (restatement?.kind === "ambiguous") {
          // Repeated letter after a full set still names an answer; keep it as evidence even when
          // the following text is not a restatement (common for structure/drawing options).
          current.explicitAnswer = { label: normaliseLabel(role.label), paragraph: block.index };
          warn(
            current,
            "ambiguous_answer_restatement",
            "warning",
            `Paragraph ${block.index} names option ${normaliseLabel(role.label)} after the choices, but the wording does not match that option. Confirm the answer.`,
            { paragraphs: [block.index] },
          );
          current.phase = "after";
          if (hasContent(plain(role.runs))) current.explanation.push({ runs: role.runs, paragraph: block.index });
          break;
        }
        if (current.phase === "after") warn(current, "text_between_options", "warning", `An option appears after the explanation (paragraph ${block.index}).`, { paragraphs: [block.index] });
        const rawOption = role.runs.map((run) => run.text).join("");
        const inline = INLINE_ANSWER_TAIL.exec(rawOption);
        if (inline && inline.index !== undefined && inline.index > 0) {
          // Keep only the option wording before the inline ANSWER marker.
          const cut = inline.index;
          const optionRuns: Run[] = [];
          let seen = 0;
          for (const run of role.runs) {
            if (seen >= cut) break;
            if (seen + run.text.length <= cut) {
              optionRuns.push(run);
              seen += run.text.length;
              continue;
            }
            optionRuns.push({ ...run, text: run.text.slice(0, cut - seen) });
            break;
          }
          current.options.push({ label: role.label, runs: optionRuns, paragraph: block.index });
          current.explicitAnswer = { label: inline[1].toUpperCase(), paragraph: block.index };
          current.phase = "after";
          const afterAnswer = rawOption
            .slice(inline.index + inline[0].length)
            .replace(/^\s*(?:\*\*)?explanation\s*[:\-–]\s*/i, "")
            .replace(/\*\*/g, "")
            .trim();
          if (hasContent(afterAnswer)) {
            current.explanation.push({
              runs: [{ text: afterAnswer, bold: false, italic: false, underline: false, highlight: null, color: null }],
              paragraph: block.index,
            });
          }
          break;
        }
        current.options.push({ label: role.label, runs: role.runs, paragraph: block.index });
        current.phase = "options";
        break;
      }
      case "statement":
        if (current.phase !== "stem") {
          // Statements printed after options usually introduce the next item (for example Q24 then Q25).
          pendingAfterOptions.push({ stemOffset: 0, label: role.label, runs: role.runs, paragraph: block.index });
          break;
        }
        current.statements.push({ stemOffset: current.stemRuns.length, label: role.label, runs: role.runs, paragraph: block.index });
        break;
      case "answer_line":
        current.explicitAnswer = { label: role.label, paragraph: block.index };
        current.phase = "after";
        if (hasContent(plain(role.explanationRuns))) current.explanation.push({ runs: role.explanationRuns, paragraph: block.index });
        break;
      case "meta":
        current.metadata[role.key] = role.value;
        break;
      case "explanation_label":
        current.phase = "after";
        if (hasContent(plain(role.runs))) current.explanation.push({ runs: role.runs, paragraph: block.index });
        break;
      case "text": {
        const bare =
          !current.explicitAnswer &&
          current.options.length >= expectedOptions &&
          BARE_ANSWER_LETTER.exec(plain(role.runs));
        if (bare) {
          const label = bare[1].toUpperCase();
          if (current.options.some((option) => normaliseLabel(option.label) === label)) {
            current.explicitAnswer = { label, paragraph: block.index };
            current.phase = "after";
            break;
          }
        }
        // Recover "C individuals …" once A./B. options have started (missing punctuation in source).
        if (current.phase === "options" && current.options.length > 0 && current.options.length < expectedOptions) {
          const loose = LOOSE_TYPED_OPTION.exec(plain(role.runs));
          if (loose) {
            current.options.push({
              label: loose[1].toUpperCase(),
              runs: dropChars(role.runs, loose[0].length),
              paragraph: block.index,
            });
            break;
          }
        }
        if (current.phase === "stem") {
          const inlinePipe = current.options.length === 0 ? INLINE_PIPE_OPTIONS.exec(plain(role.runs)) : null;
          if (inlinePipe) {
            const plainRun = (text: string): Run => ({
              text,
              bold: false,
              italic: false,
              underline: false,
              highlight: null,
              color: null,
            });
            current.stemRuns.push([plainRun(inlinePipe[1].trim())]);
            for (const segment of inlinePipe[2].split("|")) {
              const optMatch = TYPED_OPTION.exec(segment.trim());
              if (optMatch) {
                current.options.push({
                  label: optMatch[1].toUpperCase(),
                  runs: [plainRun(segment.trim().slice(optMatch[0].length).trim())],
                  paragraph: block.index,
                });
              }
            }
            if (inlinePipe[3]) {
              current.explicitAnswer = { label: inlinePipe[3].toUpperCase(), paragraph: block.index };
              current.phase = "after";
              const parenNote = inlinePipe[4] ? /\(([^()]{8,})\)\s*$/.exec(inlinePipe[4].trim()) : null;
              if (parenNote) {
                current.explanation.push({ runs: [plainRun(parenNote[1].trim())], paragraph: block.index });
              }
            } else {
              current.phase = "options";
            }
            break;
          }
          current.stemRuns.push(role.runs);
        } else {
          if (current.phase === "options" && current.options.length < 2) {
            warn(current, "text_between_options", "warning", `Unlabelled text appears among the options (paragraph ${block.index}).`, { paragraphs: [block.index] });
          }
          current.phase = "after";
          current.explanation.push({ runs: role.runs, paragraph: block.index });
        }
        break;
      }
    }
  }

  if (pendingAfterOptions.length && current) {
    current.statements.push(...pendingAfterOptions);
    warn(current, "statement_after_options", "warning", "A numbered statement appears after the options.", {
      paragraphs: pendingAfterOptions.map((row) => row.paragraph),
    });
    pendingAfterOptions = [];
  }

  const questions = drafts.map((d) => finalise(d, expectedOptions));
  rehomeDiagramBridges(questions, drafts, blocks);
  attachRecoverableAssets(questions, blocks);
  attachShapeDiagrams(questions, blocks);
  crossChecks(questions, drafts);
  numberingChecks(questions);
  for (const q of questions) q.reviewStatus = statusFor(q);

  const warningCounts: Partial<Record<WarningCode, number>> = {};
  for (const w of [...document.warnings, ...questions.flatMap((q) => q.warnings)]) warningCounts[w.code] = (warningCounts[w.code] ?? 0) + 1;

  return {
    format: "numbered-objective-v1",
    preamble,
    paperSuggestions: suggestPaper(preamble),
    questions,
    documentWarnings: document.warnings,
    summary: {
      paragraphs: blocks.length,
      questions: questions.length,
      options: questions.reduce((n, q) => n + q.options.length, 0),
      answerCandidates: questions.filter((q) => q.answer.status === "candidate").length,
      missingExplanations: questions.filter((q) => !q.explanation).length,
      byStatus: {
        needs_confirmation: questions.filter((q) => q.reviewStatus === "needs_confirmation").length,
        needs_attention: questions.filter((q) => q.reviewStatus === "needs_attention").length,
        blocked: questions.filter((q) => q.reviewStatus === "blocked").length,
      },
      warningCounts,
    },
  };
}

function describe(items: Unsupported[]): string {
  const kinds = [...new Set(items.map((u) => u.kind.replace(/_/g, " ")))];
  return kinds.length === 1 ? `a ${kinds[0]}` : `content (${kinds.join(", ")})`;
}

function finalise(d: Draft, expectedOptions: number): ExtractedQuestion {
  const rawStem = d.stemRuns.map(runsToRich).filter(Boolean).join("\n\n");
  const contextBlocks: string[] = [];
  if (d.sectionContext?.part) contextBlocks.push(`**${d.sectionContext.part}**`);
  if (d.sectionContext?.section) contextBlocks.push(`**${d.sectionContext.section}**`);
  if (d.sectionContext?.instructions.length) contextBlocks.push(...d.sectionContext.instructions);
  if (d.sharedPassage) {
    contextBlocks.push(`**${d.sharedPassage.title}**`);
    if (d.sharedPassage.body) contextBlocks.push(d.sharedPassage.body);
  }
  const stemBody =
    rawStem ||
    (d.sharedPassage ? `Choose the word that is most suitable to fill numbered gap ${d.role.number ?? d.sequence}.` : "");
  const stem = [...contextBlocks, stemBody].filter(Boolean).join("\n\n");
  const statements = d.statements.map((s) => ({ label: normaliseLabel(s.label), text: runsToRich(s.runs), paragraph: s.paragraph }));
  const ordered: string[] = [];
  for (let n = 0; n <= d.stemRuns.length; n++) {
    const group = statements.filter((_, i) => d.statements[i].stemOffset === n);
    if (group.length) ordered.push(group.map(s => `${s.label}. ${s.text}`).join("\n"));
    if (n < d.stemRuns.length) ordered.push(runsToRich(d.stemRuns[n]));
  }
  const questionText = statements.length ? [...contextBlocks, ...ordered].filter(Boolean).join("\n\n") : stem;

  const opts: ExtractedOption[] = d.options.map((o) => {
    const evidence: AnswerEvidence[] = [];
    if (allWith(o.runs, (r) => r.bold)) evidence.push("bold");
    else if (someWith(o.runs, (r) => r.bold)) evidence.push("partial_bold");
    if (someWith(o.runs, (r) => r.highlight !== null)) evidence.push("highlight");
    if (allWith(o.runs, (r) => r.underline)) evidence.push("underline");
    if (someWith(o.runs, (r) => r.color !== null)) evidence.push("colour");
    if (d.explicitAnswer && normaliseLabel(o.label) === d.explicitAnswer.label) evidence.push("explicit_answer_line");
    return { label: normaliseLabel(o.label), text: runsToRich(o.runs), paragraph: o.paragraph, evidence };
  });

  const q: ExtractedQuestion = {
    sequence: d.sequence,
    sourceNumber: d.role.number,
    sourceLabel: d.role.label,
    numbering: d.role.typed ? "typed" : "word_list",
    stem,
    statements,
    questionText,
    options: opts,
    answer: { status: "missing", label: null, optionIndex: null, basis: null, evidence: "" },
    explanation: d.explanation.map((e) => runsToRich(e.runs)).filter(Boolean).join("\n\n") || null,
    metadata: d.metadata,
    paragraphs: { question: d.paragraph, all: d.all },
    unsupported: d.unsupported,
    assets: [],
    warnings: d.warnings,
    reviewStatus: "needs_attention",
  };

  // Typed question numbers are a supported source convention. Keep the numbering
  // mode on the extracted audit copy, but do not manufacture a review warning.
  if (!hasContent(stem)) warn(q, "missing_question_text", "error", "No question text was found.", { paragraphs: [d.paragraph] });
  if (opts.length < 2) warn(q, "too_few_options", "error", `Only ${opts.length} option(s) were found; at least two are required.`);
  else if (opts.length !== expectedOptions) warn(q, "unexpected_option_count", "warning", `${opts.length} options were found; ${expectedOptions} were expected.`);

  const labels = opts.map((o) => o.label);
  if (opts.length && labels.join() !== expectedLabels("option", opts.length).join()) {
    warn(q, "option_labels_irregular", "warning", `Option labels read ${labels.join(", ")} instead of ${expectedLabels("option", opts.length).join(", ")}. The source may have restarted or continued a list.`);
  }
  const sLabels = statements.map((s) => s.label);
  if (statements.length && sLabels.join() !== expectedLabels("statement", statements.length).join()) {
    warn(q, "statement_labels_irregular", "warning", `Statement labels read ${sLabels.join(", ")}.`);
  }
  for (const option of opts) {
    if (looksLikeTheoryPrompt(option.text)) {
      warn(
        q,
        "theory_prompt_in_option",
        "warning",
        `Option ${option.label} resembles a theory prompt. Review the option in this objective section, then edit it or confirm that it is a valid multiple-choice answer.`,
        { paragraphs: [option.paragraph] },
      );
    }
  }

  // Answer candidate: explicit line first, then bold formatting. General knowledge is never used.
  const bold = opts.map((o, i) => (o.evidence.includes("bold") ? i : -1)).filter((i) => i >= 0);
  if (d.explicitAnswer) {
    const idx = opts.findIndex((o) => o.label === d.explicitAnswer!.label);
    if (idx < 0) {
      warn(q, "explicit_answer_not_an_option", "error", `The answer line names ${d.explicitAnswer.label}, which is not one of the options.`, { paragraphs: [d.explicitAnswer.paragraph] });
      q.answer = { status: "conflict", label: null, optionIndex: null, basis: null, evidence: `Answer line: ${d.explicitAnswer.label}` };
    } else if (bold.length && !(bold.length === 1 && bold[0] === idx)) {
      warn(q, "answer_conflict", "error", `The answer line says ${d.explicitAnswer.label} but bold formatting marks ${bold.map((i) => opts[i].label).join(", ")}.`, { paragraphs: [d.explicitAnswer.paragraph] });
      q.answer = { status: "conflict", label: null, optionIndex: null, basis: null, evidence: "Answer line and bold formatting disagree" };
    } else {
      q.answer = { status: "candidate", label: opts[idx].label, optionIndex: idx, basis: "explicit", evidence: `Answer line at paragraph ${d.explicitAnswer.paragraph}` };
    }
  } else if (bold.length === 1) {
    const o = opts[bold[0]];
    q.answer = { status: "candidate", label: o.label, optionIndex: bold[0], basis: "formatting", evidence: `Option ${o.label} is the only fully bold option (paragraph ${o.paragraph})` };
  } else if (bold.length > 1) {
    q.answer = { status: "multiple", label: null, optionIndex: null, basis: null, evidence: `Bold options: ${bold.map((i) => opts[i].label).join(", ")}` };
    warn(q, "multiple_answer_candidates", "error", `More than one option is bold (${bold.map((i) => opts[i].label).join(", ")}). Choose the answer manually.`);
  } else {
    const fromExplanation = q.explanation ? uniqueExplanationOptionMatch(q.explanation, opts) : null;
    if (fromExplanation !== null) {
      const o = opts[fromExplanation];
      q.answer = {
        status: "candidate",
        label: o.label,
        optionIndex: fromExplanation,
        basis: "explicit",
        evidence: `Unambiguous option text for ${o.label} appears in the explanation`,
      };
      o.evidence.push("explicit_answer_line");
    } else if (opts.length) {
      warn(q, "missing_answer_candidate", "error", "No option is marked as the answer. Choose the answer manually.");
      const weak = opts.filter((o) => o.evidence.some((e) => e !== "bold"));
      if (weak.length) warn(q, "weak_answer_signal", "info", `Other formatting found on ${weak.map((o) => `${o.label} (${o.evidence.join(", ")})`).join("; ")}. It was not used as an answer.`);
    }
  }

  // Absent explanations are optional for objective items; keep as info so they stay confirmable.
  if (!q.explanation) warn(q, "missing_explanation", "info", "No explanation follows this question.");
  return q;
}

function crossChecks(questions: ExtractedQuestion[], drafts: Draft[]) {
  const answerText = (q: ExtractedQuestion) => (q.answer.optionIndex !== null ? q.options[q.answer.optionIndex].text : "");

  // Style consistency: most explanations share one paragraph style; outliers are worth a look.
  const styleOf = (d: Draft) => {
    const runs = d.explanation.flatMap((e) => e.runs);
    if (!runs.length) return null;
    return `${allWith(runs, (r) => r.bold) ? "b" : ""}${allWith(runs, (r) => r.italic) ? "i" : ""}` || "plain";
  };
  const styles = drafts.map(styleOf);
  const tally = new Map<string, number>();
  for (const s of styles) if (s) tally.set(s, (tally.get(s) ?? 0) + 1);
  const [common, commonCount] = [...tally].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];

  const byExplanation = new Map<string, ExtractedQuestion[]>();
  for (const q of questions) {
    if (!q.explanation) continue;
    const key = q.explanation.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    byExplanation.set(key, [...(byExplanation.get(key) ?? []), q]);
  }
  for (const group of byExplanation.values()) {
    if (group.length < 2) continue;
    for (const q of group) {
      const others = group.filter((o) => o !== q).map((o) => o.sourceNumber ?? o.sequence);
      warn(q, "explanation_reused", "info", `The same explanation also appears under question ${others.join(", ")}.`, { relatedQuestion: others[0] });
    }
  }

  questions.forEach((q, i) => {
    if (common && styles[i] && styles[i] !== common && commonCount >= 3) {
      warn(q, "explanation_style_differs", "info", `The explanation is formatted differently from most others in this document. Confirm it belongs to this question.`, { paragraphs: drafts[i].explanation.map((e) => e.paragraph) });
    }
    if (!q.explanation) return;
    const expl = keys(q.explanation);
    const own = keys(`${q.questionText} ${answerText(q)}`);
    if (intersects(expl, own)) {
      const overlap = [...expl].filter((k) => keys(q.questionText).has(k)).length;
      if (expl.size >= 6 && overlap / expl.size >= 0.8) {
        warn(q, "explanation_repeats_question", "info", "The explanation largely repeats the question wording.");
      }
      return;
    }
    // No shared vocabulary: see whether it instead describes another question's answer.
    let best: ExtractedQuestion | null = null;
    for (const other of questions) {
      if (other === q || other.answer.optionIndex === null) continue;
      const answerKeys = keys(answerText(other));
      if (!answerKeys.size || ![...answerKeys].every((k) => expl.has(k))) continue;
      if (!best || Math.abs(other.sequence - q.sequence) < Math.abs(best.sequence - q.sequence)) best = other;
    }
    if (best) {
      const label = best.sourceNumber ?? best.sequence;
      warn(q, "explanation_mismatch_suspected", "warning", `The explanation does not mention this question's wording or answer, but it matches the answer to question ${label}. It may belong there.`, {
        relatedQuestion: label,
        paragraphs: drafts[q.sequence - 1].explanation.map((e) => e.paragraph),
      });
      if (!best.explanation) {
        warn(best, "explanation_possibly_displaced", "warning", `This question has no explanation, and the explanation under question ${q.sourceNumber ?? q.sequence} appears to describe it.`, { relatedQuestion: q.sourceNumber ?? q.sequence });
      }
    } else {
      warn(q, "explanation_low_overlap", "info", "The explanation shares no key words with the question or its answer. Confirm it is relevant.");
    }
  });
}

function numberingChecks(questions: ExtractedQuestion[]) {
  const seen = new Map<number, number>();
  let previous: number | null = null;
  for (const q of questions) {
    if (q.sourceNumber === null) continue;
    if (seen.has(q.sourceNumber)) {
      warn(q, "numbering_duplicate", "warning", `Question number ${q.sourceNumber} is used more than once.`, { relatedQuestion: seen.get(q.sourceNumber) });
    } else if (previous !== null && q.sourceNumber !== previous + 1) {
      warn(q, "numbering_gap", "warning", `Numbering jumps from ${previous} to ${q.sourceNumber}.`);
    }
    seen.set(q.sourceNumber, q.sequence);
    previous = q.sourceNumber;
  }
}

const DIAGRAM_BRIDGE = /Use the diagram(?: below)? to answer questions?\s+(\d+)(?:\s*(?:to|[-–])\s*(\d+))?\.?/i;

/** Move “Use the diagram below to answer question N” (and following empty image paras) onto question N. */
function rehomeDiagramBridges(questions: ExtractedQuestion[], drafts: Draft[], blocks: Block[]) {
  const numbers = questions.map(q => q.sourceNumber);
  const byNumber = new Map(questions.filter((q) => q.sourceNumber != null && numbers.indexOf(q.sourceNumber) === numbers.lastIndexOf(q.sourceNumber)).map((q) => [q.sourceNumber!, q]));
  const draftBySeq = new Map(drafts.map((d) => [d.sequence, d]));

  for (const q of questions) {
    if (!q.explanation) continue;
    const lines = q.explanation.split(/\n+/);
    const kept: string[] = [];
    let movedTo: ExtractedQuestion[] = [];
    let bridgeParagraph: number | null = null;
    for (const line of lines) {
      const match = DIAGRAM_BRIDGE.exec(line.trim());
      if (match) {
        const first = Number(match[1]);
        const last = match[2] ? Number(match[2]) : first;
        const targets = last >= first && last - first <= 50
          ? Array.from({ length: last - first + 1 }, (_, offset) => byNumber.get(first + offset)).filter((target): target is ExtractedQuestion => Boolean(target && target !== q))
          : [];
        if (targets.length === last - first + 1) {
          movedTo = targets;
          const prefix = line.trim();
          for (const target of targets) {
            target.stem = [prefix, target.stem].filter(Boolean).join("\n\n");
            target.questionText = [prefix, target.questionText].filter(Boolean).join("\n\n");
          }
          const draft = draftBySeq.get(q.sequence);
          const bridgeLine = draft?.explanation.find((entry) => DIAGRAM_BRIDGE.test(plain(entry.runs)));
          bridgeParagraph = bridgeLine?.paragraph ?? null;
          continue;
        }
        q.warnings.push({ code: "unsupported_content", severity: "error", message: `Diagram question range ${first} to ${last} is ambiguous or incomplete and needs admin review.` });
      }
      kept.push(line);
    }
    if (!movedTo.length) continue;
    q.explanation = kept.map((line) => line.trim()).filter(Boolean).join("\n\n") || null;

    // Empty image paragraphs between the bridge and the target question belong to the target.
    const targetStart = movedTo[0].paragraphs.question;
    const sourceParas = q.paragraphs.all.filter((index) => {
      if (bridgeParagraph != null && index < bridgeParagraph) return false;
      if (index >= targetStart) return false;
      const block = blocks.find((row) => row.index === index);
      if (!block) return false;
      if (block.kind !== "paragraph") return false;
      return !block.text.trim() && block.mediaRefs.length > 0;
    });
    for (const index of sourceParas) {
      q.paragraphs.all = q.paragraphs.all.filter((value) => value !== index);
      for (const target of movedTo) {
        if (!target.paragraphs.all.includes(index)) target.paragraphs.all.push(index);
        target.paragraphs.all.sort((a, b) => a - b);
      }
      const draftFrom = draftBySeq.get(q.sequence);
      const draftsTo = movedTo.map((target) => draftBySeq.get(target.sequence)).filter((draft): draft is Draft => Boolean(draft));
      if (draftFrom && draftsTo.length) {
        const block = blocks.find((row) => row.index === index);
        if (block) {
          draftFrom.unsupported = draftFrom.unsupported.filter((item) => !(item.kind === "image" && block.mediaRefs.some((ref) => ref.embedId === item.embedId)));
          for (const draftTo of draftsTo) {
            draftTo.unsupported.push(...block.unsupported.filter((item) => item.kind === "image"));
            draftTo.all = [...new Set([...draftTo.all, index])].sort((a, b) => a - b);
          }
          draftFrom.all = draftFrom.all.filter((value) => value !== index);
        }
      }
      q.warnings = q.warnings.filter((warning) => !(warning.code === "unsupported_content" && warning.paragraphs?.includes(index)));
      q.unsupported = q.unsupported.filter((item) => {
        const block = blocks.find((row) => row.index === index);
        return !(block && item.kind === "image" && block.mediaRefs.some((ref) => ref.embedId === item.embedId));
      });
      const block = blocks.find((row) => row.index === index);
      for (const target of movedTo) {
        if (block) target.unsupported.push(...block.unsupported.filter((item) => item.kind === "image"));
        if (!target.warnings.some((warning) => warning.code === "unsupported_content" && warning.paragraphs?.includes(index))) target.warnings.push({
          code: "unsupported_content",
          severity: "error",
          message: `Paragraph ${index} contains a image with no text.`,
          paragraphs: [index],
        });
      }
    }
  }
}

function optionParagraphSet(q: ExtractedQuestion) {
  return new Set(q.options.map((option) => option.paragraph));
}

function shapeParagraphGroups(q: ExtractedQuestion, blocks: Block[]) {
  const optionParas = optionParagraphSet(q);
  const firstOption = q.options.reduce((min, option) => Math.min(min, option.paragraph), Number.POSITIVE_INFINITY);
  const explanationParas = new Set(
    (q.explanation
      ? q.paragraphs.all.filter((index) => Number.isFinite(firstOption) && index > firstOption)
      : []) as number[],
  );
  const inStemWindow = (index: number) =>
    (index < q.paragraphs.question && q.paragraphs.all.includes(index)) || (index > q.paragraphs.question && (!Number.isFinite(firstOption) || index < firstOption) && !optionParas.has(index));

  const groups: { role: ExtractedAsset["role"]; paragraphs: number[] }[] = [];
  let current: { role: ExtractedAsset["role"]; paragraphs: number[] } | null = null;

  for (const block of blocks) {
    if (block.kind !== "paragraph") continue;
    const pieces = block.shapePieces ?? [];
    if (!pieces.length) {
      if (current && block.text.trim()) {
        groups.push(current);
        current = null;
      }
      continue;
    }
    const role: ExtractedAsset["role"] = explanationParas.has(block.index)
      ? "explanation"
      : inStemWindow(block.index)
        ? "question"
        : optionParas.has(block.index)
          ? "question"
          : q.paragraphs.all.includes(block.index)
            ? "question"
            : "question";
    // Only keep shapes that belong to this question's paragraph window or explanation.
    if (!inStemWindow(block.index) && !explanationParas.has(block.index) && !q.paragraphs.all.includes(block.index)) {
      continue;
    }
    if (current && current.role === role && block.index === (current.paragraphs.at(-1) ?? 0) + 1) {
      current.paragraphs.push(block.index);
      continue;
    }
    // Allow empty host paragraphs between shape fragments of the same diagram.
    if (
      current &&
      current.role === role &&
      block.index > (current.paragraphs.at(-1) ?? 0) &&
      blocks
        .filter((row) => row.index > (current!.paragraphs.at(-1) ?? 0) && row.index < block.index)
        .every((row) => row.kind === "paragraph" && !row.text.trim() && !(row.shapePieces?.length) && !row.mediaRefs.length)
    ) {
      current.paragraphs.push(block.index);
      continue;
    }
    if (current) groups.push(current);
    current = { role, paragraphs: [block.index] };
  }
  if (current) groups.push(current);
  return groups;
}

/** Merge consecutive shape-only diagram fragments into one SVG asset (or one recovery warning). */
function attachShapeDiagrams(questions: ExtractedQuestion[], blocks: Block[]) {
  const blockByIndex = new Map(blocks.map((block) => [block.index, block]));
  for (const q of questions) {
    const groups = shapeParagraphGroups(q, blocks);
    if (!groups.length) continue;
    const assets = [...(q.assets ?? [])];
    const recovered = new Set<number>();
    const incomplete: { role: ExtractedAsset["role"]; paragraphs: number[] }[] = [];

    for (const group of groups) {
      const pieceGroups = group.paragraphs.map((paragraph) => ({
        paragraph,
        pieces: (blockByIndex.get(paragraph) as Paragraph | undefined)?.shapePieces ?? [],
      }));
      const placed = placeShapePieces(pieceGroups);
      const svg = shapeDiagramIsUsable(placed) ? synthesizeShapeDiagramSvg(placed) : null;
      if (!svg) {
        incomplete.push(group);
        continue;
      }
      const anchor = group.paragraphs[0];
      const path = `synthetic/shape-diagram-p${anchor}.svg`;
      const bytes = new TextEncoder().encode(svg);
      assets.push({
        key: `${anchor}:shape-diagram:${path}`,
        paragraph: anchor,
        embedId: `shape-diagram-p${anchor}`,
        path,
        mime: "image/svg+xml",
        role: group.role,
        alt:
          group.role === "explanation"
            ? `Explanation diagram for Q${q.sourceNumber ?? q.sequence}`
            : `Diagram for Q${q.sourceNumber ?? q.sequence}`,
        recoverable: true,
        bytes,
        sourceParagraphs: [...group.paragraphs],
      });
      for (const paragraph of group.paragraphs) recovered.add(paragraph);
    }

    q.assets = assets;

    if (recovered.size) {
      q.warnings = q.warnings.filter((warning) => {
        if (warning.code !== "unsupported_content") return true;
        const paras = warning.paragraphs ?? [];
        if (!paras.length) return true;
        return !paras.every((paragraph) => recovered.has(paragraph));
      });
      q.unsupported = q.unsupported.filter((item) => {
        if (item.kind !== "image" && item.kind !== "text_box") return true;
        // Shape fragments recovered into an SVG no longer need per-object flags.
        return Boolean(item.embedId);
      });
      // Drop unsupported flags that came only from recovered shape paragraphs.
      const stillFlagged = new Set<number>();
      for (const warning of q.warnings) {
        if (warning.code === "unsupported_content") {
          for (const paragraph of warning.paragraphs ?? []) stillFlagged.add(paragraph);
        }
      }
      if (!stillFlagged.size && !q.unsupported.some((item) => item.kind === "image" || item.kind === "text_box")) {
        q.unsupported = q.unsupported.filter((item) => item.kind !== "image" && item.kind !== "text_box");
      }
    }

    // Collapse leftover shape warnings into one recovery action per incomplete diagram.
    for (const group of incomplete) {
      const related = new Set(group.paragraphs);
      q.warnings = q.warnings.filter((warning) => {
        if (warning.code !== "unsupported_content") return true;
        const paras = warning.paragraphs ?? [];
        return !paras.length || !paras.every((paragraph) => related.has(paragraph));
      });
      const anchor = group.paragraphs[0];
      const last = group.paragraphs[group.paragraphs.length - 1];
      const where = group.role === "explanation" ? "worked explanation" : "question diagram";
      q.warnings.push({
        code: "unsupported_content",
        severity: "error",
        message:
          group.paragraphs.length > 1
            ? `Diagram paragraphs ${anchor}–${last} could not be fully recovered for the ${where}. Paste or upload one cropped screenshot.`
            : `Paragraph ${anchor} contains a diagram object that could not be recovered for the ${where}. Paste or upload one cropped screenshot.`,
        paragraphs: [anchor],
      });
    }
  }
}

function attachRecoverableAssets(questions: ExtractedQuestion[], blocks: Block[]) {
  const blockByIndex = new Map(blocks.map((block) => [block.index, block]));
  for (const q of questions) {
    const assets: ExtractedAsset[] = [];
    const recoveredParagraphs = new Set<number>();
    const optionParas = optionParagraphSet(q);
    const firstOption = q.options.reduce((min, option) => Math.min(min, option.paragraph), Number.POSITIVE_INFINITY);
    for (const index of q.paragraphs.all) {
      const block = blockByIndex.get(index);
      if (!block?.mediaRefs.length) continue;
      // A figure between the stem and the first option belongs to the question, even when
      // an explanation exists later. Only figures after the options are explanation material.
      // "Use the diagram below to answer question(s) N" stays a shared diagram.
      const afterOptions = Number.isFinite(firstOption) && index > firstOption && !optionParas.has(index);
      const beforeOptions = !optionParas.has(index) && (!Number.isFinite(firstOption) || index < firstOption);
      const bridge = DIAGRAM_BRIDGE.test(q.stem) && beforeOptions;
      const role: ExtractedAsset["role"] = q.explanation != null && afterOptions
        ? "explanation"
        : bridge
          ? "shared"
          : "question";
      for (const ref of block.mediaRefs) {
        const path = ref.target ? (ref.target.startsWith("word/") ? ref.target : `word/${ref.target}`) : "";
        const mime = path ? mimeForMediaPath(path) : "application/octet-stream";
        const recoverable = Boolean(path) && isRecoverableImageMime(mime);
        assets.push({
          key: `${index}:${ref.embedId}:${path || ref.embedId}`,
          paragraph: index,
          embedId: ref.embedId,
          path: path || ref.embedId,
          mime,
          role,
          alt: role === "explanation" ? `Explanation figure for Q${q.sourceNumber ?? q.sequence}` : `Diagram for Q${q.sourceNumber ?? q.sequence}`,
          recoverable,
        });
        if (recoverable) recoveredParagraphs.add(index);
      }
    }
    q.assets = assets;
    if (!recoveredParagraphs.size) continue;
    // Clear image unsupported_content only when every image embed on that paragraph is recoverable.
    q.warnings = q.warnings.filter((warning) => {
      if (warning.code !== "unsupported_content") return true;
      const paras = warning.paragraphs ?? [];
      if (!paras.length) return true;
      return !paras.every((paragraph) => recoveredParagraphs.has(paragraph));
    });
    q.unsupported = q.unsupported.filter((item) => !(item.kind === "image" && item.embedId && assets.some((asset) => asset.embedId === item.embedId && asset.recoverable)));
  }
}

function statusFor(q: ExtractedQuestion): ReviewStatus {
  if (q.warnings.some((w) => w.code === "missing_question_text" || w.code === "too_few_options" || w.code === "unsupported_content")) return "blocked";
  if (q.warnings.some((w) => w.severity !== "info")) return "needs_attention";
  return "needs_confirmation";
}

/** Metadata hints from the document heading. Every value still needs confirmation. */
function suggestPaper(preamble: { paragraph: number; text: string }[]): PaperSuggestion[] {
  const found = new Map<PaperSuggestion["field"], PaperSuggestion>();
  const set = (field: PaperSuggestion["field"], value: string, paragraph: number) => {
    if (!found.has(field)) found.set(field, { field, value, source: "detected", paragraph });
  };
  for (const { paragraph, text } of preamble) {
    const exam = /\b(WASSCE|BECE|NECO|SSCE|GCE|WAEC)\b/i.exec(text);
    if (exam) set("exam", exam[1].toUpperCase(), paragraph);
    const year = /\b(19|20)\d{2}\b/.exec(text);
    if (year) set("year", year[0], paragraph);
    const session = /\b(May\s*\/\s*June|Nov(?:ember)?\s*\/\s*Dec(?:ember)?|private|school candidates?)\b/i.exec(text);
    if (session) set("session", session[1], paragraph);
    const type = /\b(objective(?: test)?|theory|essay|practical)\b/i.exec(text);
    if (type) set("paper_type", type[1], paragraph);
    const duration = /\b(\d+\s*(?:hours?|hrs?|minutes?|mins?))\b/i.exec(text);
    if (duration) set("duration", duration[1], paragraph);
    if (looksLikeExamInstruction(text)) {
      const previous = found.get("instructions");
      const joined = previous?.value ? `${previous.value}\n${text}` : text;
      found.set("instructions", { field: "instructions", value: joined.slice(0, 4000), source: "detected", paragraph: previous?.paragraph ?? paragraph });
    }
    const subject = /^([A-Z][A-Z &,'-]{3,}?)\s+(\d)\s*$/.exec(text.trim());
    if (subject) {
      set("subject", subject[1].trim(), paragraph);
      set("paper_number", subject[2], paragraph);
    }
  }
  const fields: PaperSuggestion["field"][] = ["exam", "year", "session", "subject", "paper_number", "paper_type", "country", "duration", "instructions"];
  return fields.map((field) => found.get(field) ?? { field, value: null, source: "missing" });
}
