import { splitLabelledDefinitionsAcrossSiblingParts } from "../content/theory-guide-repair.ts";
import { readZip, ZipError, DEFAULT_ZIP_LIMITS, type ZipLimits } from "./docx/zip.ts";
import { readBlocks, type Block } from "./docx/wordml.ts";
import { XmlError } from "./docx/xml.ts";

export type ExtractedTheorySolutionBlock = {
  /** Matched by numeric question number (e.g. Science `Question 1(a)`) when present. */
  questionNumber: number | null;
  /** Matched by named section heading (e.g. `Comprehension 1`, `Comprehension 2`, `Summary`) when present. */
  sectionTitle: string | null;
  part: string | null;
  subpart: string | null;
  rawHeader: string;
  lines: string[];
  text: string;
};

export type TheorySolutionDocxExtraction =
  | {
      status: "ok";
      hasTheoryHeading: boolean;
      solutions: ExtractedTheorySolutionBlock[];
      unassignedLines: string[];
    }
  | { status: "rejected"; code: string; message: string };

export type PaperTheoryPartTarget = {
  key: string;
  label: string | null;
  prompt: string;
  marks: number | null;
};

export type PaperTheoryQuestionTarget = {
  questionId: string;
  sourceNumber: number | null;
  displayOrder: number;
  questionText: string;
  marks: number | null;
  parts: PaperTheoryPartTarget[];
};

export type MatchedTheorySubpart = {
  partKey: string;
  partLabel: string;
  subpartLabel: string | null;
  matchedBy: "explicit_subpart" | "explicit_part" | "content_phrase" | "section_part";
  text: string;
  /** Cap detected from question wording (e.g. "any two" -> 2, "three examples" -> 3). */
  creditCap: number | null;
  /** True when the answer lists acceptable alternatives for ONE response (e.g. `sneaked – went secretly; tiptoed`). */
  isSingleResponseAlternatives: boolean;
};

export type UncertainTheoryMatch = {
  sourceExcerpt: string;
  intendedDestination: string;
  reason: string;
};

export type MatchedTheoryQuestionSolution = {
  questionId: string;
  sourceNumber: number;
  matchedParts: string[];
  matchedSubparts: MatchedTheorySubpart[];
  unresolvedSubparts: { partKey: string; prompt: string }[];
  modelAnswer: string;
  markingPoints: { text: string; marks: number; partKey?: string }[];
  sourceMarksUsed: boolean;
};

export type TheorySolutionMatchReport = {
  matched: MatchedTheoryQuestionSolution[];
  unmatchedSolutions: ExtractedTheorySolutionBlock[];
  uncertainMatches: UncertainTheoryMatch[];
  totalQuestionsMatched: number;
  totalPartsMatched: number;
  totalSubpartsMatched: number;
  totalUnresolvedSubparts: number;
};

const THEORY_BOUNDARY_RE =
  /^(?:section\s+[b2]\b.*\btheory\b|paper\s*2\b.*\b(?:essay|theory)\b|part\s*(?:ii|2)\b.*\btheory\b|theory(?:\s+(?:questions?|answers?|solutions?|section))?)\s*:?$/i;

// Combined-paper named answer section headings (e.g. "Answers to Comprehension 1", "Answers to Summary (Advertisements)")
const NAMED_ANSWER_SECTION_RE =
  /^(?:suggested\s+)?answers?\s+(?:to|for)\s+(.+?)\s*:?$/i;

// Next passage/question section boundary that ends a named answer block in a combined paper
const COMBINED_NEXT_SECTION_RE =
  /^(?:comprehension\s+\d+|summary(?:\s*\([^)]+\))?|questions?\s+(?:to|for|on)\s+(?:comprehension|summary)|part\s+[a-z0-9]+\b|section\s+[ivx0-9]+\b)/i;

// Numeric question headers: "Question 1(a).", "Question2(c)", "Q1(a)(i)", "Question 6"
const SOLUTION_HEADER_RE =
  /^(?:question\s*|q\s*)(\d{1,3})\s*(?:\(\s*([a-h])\s*\))?\s*(?:\(\s*(i{1,3}|iv|v|vi{0,3})\s*\))?\s*[.:)]?\s*(.*)$/i;

const TYPED_PART_LINE_RE = /^\(?([a-h])\)\s*(.*)$/i;
const SUBPART_LINE_RE = /^\(\s*(i{1,3}|iv|v|vi{0,3})\s*\)\s*[.:)]?\s*(.+)$/i;

const HEADING_ONLY_RE =
  /^(?:(?:suggested\s+)?answers?\s+(?:to|for)\s+.+|question\s*\d+(?:\([a-h]\))?(?:\([ivx]+\))?|model\s+answer|marking\s+(?:guide|scheme|points?))\s*[.:]?$/i;

const MAX_BYTES = 10 * 1024 * 1024;

export function isHeadingOnlyTheoryAnswer(text: string): boolean {
  const clean = text.replace(/\*\*|\+\+|\*/g, "").trim();
  if (!clean) return true;
  const nonEmptyLines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (nonEmptyLines.length === 0) return true;
  return nonEmptyLines.every((line) => HEADING_ONLY_RE.test(line));
}

function normalizeText(value: string): string {
  return value
    .replace(/\*\*|\+\+|\*/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function stemToken(word: string): string {
  if (word.length <= 5) return word;
  return word.replace(/(?:ing|ed|es|s)$/, "").slice(0, 7);
}

function tableToLines(block: Extract<Block, { kind: "table" }>): string[] {
  return block.text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function extractListPartLetter(block: Extract<Block, { kind: "paragraph" }>): string | null {
  const lbl = block.list?.label?.trim() ?? "";
  const m = lbl.match(/^\(?([a-h])[.)]$/i);
  return m ? m[1].toLowerCase() : null;
}

function extractListSubpartRoman(block: Extract<Block, { kind: "paragraph" }>): string | null {
  const lbl = block.list?.label?.trim() ?? "";
  const m = lbl.match(/^\(?(i{1,3}|iv|v|vi{0,3})[.)]$/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Extracts theory solution blocks from either:
 *  - a separate answer DOCX (paragraphs after `THEORY`, e.g. `2024 June.docx`), OR
 *  - a combined question+answer DOCX (named answer sections such as `Answers to Comprehension 1`,
 *    `Answers to Comprehension 2`, `Answers to Summary (Advertisements)` without requiring `THEORY`).
 * Resolves Word list numbering, typed labels, and paragraphs continuing across page breaks.
 * Headings only set context and never become model answers.
 */
export function extractTheorySolutionsFromDocx(
  input: Uint8Array,
  options: { limits?: ZipLimits } = {},
): TheorySolutionDocxExtraction {
  if (input.byteLength > MAX_BYTES) {
    return { status: "rejected", code: "file_too_large", message: "The document is larger than 10 MB." };
  }
  let blocks: Block[];
  try {
    const zip = readZip(input, options.limits ?? DEFAULT_ZIP_LIMITS);
    const document = zip.text("word/document.xml");
    if (!document) {
      return { status: "rejected", code: "not_docx", message: "The package has no Word document part." };
    }
    if (zip.has("word/vbaProject.bin")) {
      return { status: "rejected", code: "macro_document", message: "Macro-enabled documents are not accepted." };
    }
    blocks = readBlocks({
      document,
      styles: zip.text("word/styles.xml"),
      numbering: zip.text("word/numbering.xml"),
    });
  } catch (error) {
    if (error instanceof ZipError) return { status: "rejected", code: error.code, message: error.message };
    if (error instanceof XmlError) return { status: "rejected", code: "malformed_xml", message: error.message };
    return { status: "rejected", code: "unreadable", message: "The document could not be read." };
  }

  return extractTheorySolutionsFromBlocks(blocks);
}

export function extractTheorySolutionsFromBlocks(blocks: readonly Block[]): TheorySolutionDocxExtraction {
  const solutions: ExtractedTheorySolutionBlock[] = [];
  const unassignedLines: string[] = [];

  // Pass 1: Detect named answer sections (e.g. "Answers to Comprehension 1", "Answers to Summary (Advertisements)")
  const namedAnswerIndices: number[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    if (b.kind === "paragraph" && NAMED_ANSWER_SECTION_RE.test(b.text.trim())) {
      namedAnswerIndices.push(i);
    }
  }

  if (namedAnswerIndices.length > 0) {
    for (const startIdx of namedAnswerIndices) {
      const headingBlock = blocks[startIdx];
      if (headingBlock.kind !== "paragraph") continue;
      const headingText = headingBlock.text.trim();
      const headingMatch = headingText.match(NAMED_ANSWER_SECTION_RE);
      const sectionTitle = (headingMatch?.[1] ?? headingText).trim();

      let current: ExtractedTheorySolutionBlock | null = null;
      const flushNamed = () => {
        if (!current) return;
        current.text = current.lines.join("\n").trim();
        if (current.text && !isHeadingOnlyTheoryAnswer(current.text)) {
          solutions.push(current);
        }
        current = null;
      };

      for (let i = startIdx + 1; i < blocks.length; i += 1) {
        const b = blocks[i];
        if (b.kind === "table") {
          const tLines = tableToLines(b);
          if (current) current.lines.push(...tLines);
          continue;
        }

        const rawLine = b.text.trim();
        if (!rawLine) continue;

        // Stop this answer section when the next passage, question section, or answer section begins
        if (
          NAMED_ANSWER_SECTION_RE.test(rawLine) ||
          (!b.list && COMBINED_NEXT_SECTION_RE.test(rawLine))
        ) {
          break;
        }

        const listPart = extractListPartLetter(b);
        const listSub = extractListSubpartRoman(b);
        const typedPartMatch = !listPart ? rawLine.match(TYPED_PART_LINE_RE) : null;
        const partLetter = listPart ?? (typedPartMatch ? typedPartMatch[1].toLowerCase() : null);
        const lineAfterPart = listPart ? rawLine : typedPartMatch ? typedPartMatch[2].trim() : rawLine;

        if (partLetter) {
          flushNamed();
          const inlineSub = lineAfterPart.match(SUBPART_LINE_RE);
          if (inlineSub) {
            current = {
              questionNumber: null,
              sectionTitle,
              part: partLetter,
              subpart: inlineSub[1].toLowerCase(),
              rawHeader: `${sectionTitle} (${partLetter})(${inlineSub[1].toLowerCase()})`,
              lines: [inlineSub[2].trim()],
              text: "",
            };
          } else {
            current = {
              questionNumber: null,
              sectionTitle,
              part: partLetter,
              subpart: null,
              rawHeader: `${sectionTitle} (${partLetter})`,
              lines: lineAfterPart ? [lineAfterPart] : [],
              text: "",
            };
          }
          continue;
        }

        const subMatch = listSub
          ? ([rawLine, listSub, rawLine] as const)
          : rawLine.match(SUBPART_LINE_RE);
        if (subMatch && current?.part) {
          const parentPart: string = current.part;
          flushNamed();
          current = {
            questionNumber: null,
            sectionTitle,
            part: parentPart,
            subpart: subMatch[1].toLowerCase(),
            rawHeader: `${sectionTitle} (${parentPart})(${subMatch[1].toLowerCase()})`,
            lines: [subMatch[2].trim()],
            text: "",
          };
          continue;
        }

        if (current) {
          current.lines.push(rawLine);
        } else {
          unassignedLines.push(rawLine);
        }
      }
      flushNamed();
    }

    if (solutions.length > 0) {
      return { status: "ok", hasTheoryHeading: false, solutions, unassignedLines };
    }
  }

  // Pass 2: Separate answer DOCX with `THEORY` boundary + `Question N(a)` headers
  const theoryIndex = blocks.findIndex(
    (block) => block.kind === "paragraph" && THEORY_BOUNDARY_RE.test(block.text.trim()),
  );
  const startIndex = theoryIndex >= 0 ? theoryIndex + 1 : 0;
  const hasTheoryHeading = theoryIndex >= 0;

  let current: ExtractedTheorySolutionBlock | null = null;
  const flush = () => {
    if (!current) return;
    current.text = current.lines.join("\n").trim();
    if (current.text && !isHeadingOnlyTheoryAnswer(current.text)) {
      solutions.push(current);
    }
    current = null;
  };

  for (let i = startIndex; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.kind === "table") {
      const tLines = tableToLines(block);
      if (current) current.lines.push(...tLines);
      else unassignedLines.push(...tLines);
      continue;
    }

    const line = block.text.trim();
    if (!line) continue;

    const headerMatch = line.match(SOLUTION_HEADER_RE);
    if (headerMatch) {
      flush();
      const questionNumber = Number(headerMatch[1]);
      const part = headerMatch[2] ? headerMatch[2].toLowerCase() : null;
      const subpart = headerMatch[3] ? headerMatch[3].toLowerCase() : null;
      const remainder = (headerMatch[4] ?? "").trim();
      current = {
        questionNumber,
        sectionTitle: null,
        part,
        subpart,
        rawHeader: line,
        lines: remainder ? [remainder] : [],
        text: "",
      };
      continue;
    }

    if (current) {
      const listPart = extractListPartLetter(block);
      if (listPart && !current.part) {
        const parentQ: number | null = current.questionNumber;
        flush();
        current = {
          questionNumber: parentQ,
          sectionTitle: null,
          part: listPart,
          subpart: null,
          rawHeader: `Question ${parentQ ?? ""}(${listPart})`,
          lines: [line],
          text: "",
        };
        continue;
      }

      const subMatch = line.match(SUBPART_LINE_RE);
      if (subMatch && current.part) {
        const parentQ: number | null = current.questionNumber;
        const parentPart: string = current.part;
        if (current.lines.length > 0) flush();
        else current = null;
        current = {
          questionNumber: parentQ,
          sectionTitle: null,
          part: parentPart,
          subpart: subMatch[1].toLowerCase(),
          rawHeader: `Question ${parentQ ?? ""}(${parentPart})(${subMatch[1].toLowerCase()})`,
          lines: [subMatch[2].trim()],
          text: "",
        };
        continue;
      }
      current.lines.push(line);
    } else {
      unassignedLines.push(line);
    }
  }
  flush();

  return { status: "ok", hasTheoryHeading, solutions, unassignedLines };
}

function parsePartKey(key: string): { part: string | null; subpart: string | null } {
  const clean = key.replace(/[()]/g, "").trim().toLowerCase();
  const segments = clean.split(/[.\s]+/).filter(Boolean);
  const part = segments[0] && /^[a-h]$/.test(segments[0]) ? segments[0] : null;
  const subpart = segments[1] && /^(i{1,3}|iv|v|vi{0,3})$/.test(segments[1]) ? segments[1] : null;
  return { part, subpart };
}

/**
 * Detects an explicit quantity cap from a prompt (e.g., "list any four features" -> 4,
 * "state three precautions" -> 3, "give two ways" -> 2, "in two sentences" -> 2).
 */
export function detectPromptQuantityCap(prompt: string): number | null {
  const lower = prompt.toLowerCase();
  const wordsToNum: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
  };
  const m =
    lower.match(
      /\b(?:any\s+)?(one|two|three|four|five|six|\d+)\s+(?:examples?|features?|reasons?|ways?|points?|uses?|precautions?|effects?|eects?|sentences?|noble\s+gases?|factors?|differences?|characteristics?|functions?|properties?|causes?|methods?|advantages?|disadvantages?|applications?|signs?|indications?|steps?|stages?|types?|kinds?|parts?|items?|measures?)\b/,
    ) ?? lower.match(/\bany\s+(one|two|three|four|five|six|\d+)\b/);
  if (!m) return null;
  const n = wordsToNum[m[1]] ?? Number(m[1]);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? n : null;
}

/**
 * Detects vocabulary/synonym alternative lines like `sneaked – went secretly; tiptoed`
 * or `sprouting: growing` — these are acceptable alternatives for ONE response (1 award).
 */
export function isVocabularyAlternativeAnswer(text: string): boolean {
  const clean = text.trim();
  if (!clean || clean.includes("\n")) return false;
  return /^[\p{L}\s'"-]{2,40}\s*(?:[–—-]|:\s*)\s*[^.]{2,120}$/u.test(clean);
}

const KEYWORD_STOP = new Set([
  "what", "is", "are", "the", "a", "an", "of", "in", "to", "for", "on", "and", "or", "by", "with",
  "state", "define", "explain", "list", "give", "name", "describe", "mention", "two", "three", "four",
  "five", "one", "each", "following", "below", "above", "its", "their", "how", "why", "which", "that",
  "this", "from", "into", "as", "at", "be", "can", "used", "using", "human", "humans", "plant", "plants",
  "term", "terms", "briefly", "meaning", "mean", "called", "known", "was", "were", "when", "does",
]);

function extractDistinctiveStems(prompt: string): string[] {
  return Array.from(
    new Set(
      normalizeText(prompt)
        .split(" ")
        .filter((w) => w.length >= 3 && !KEYWORD_STOP.has(w))
        .map(stemToken),
    ),
  );
}

function scoreLineForSubpartPrompt(line: string, prompt: string): number {
  const normPrompt = normalizeText(prompt);
  const normLine = normalizeText(line);
  if (!normPrompt || !normLine) return 0;

  let score = 0;

  // Direct phrase containment (strongest signal, e.g. "Root and tuber development: Phosphorus (P)")
  if (normPrompt.length >= 5 && normLine.includes(normPrompt)) {
    score += 10;
  }

  // Colon-prefixed key matching (e.g. "Growth: Nitrogen (N)" or "(α) Hydrogen: It is used...")
  const strippedGreekLine = line.replace(/^\s*\((?:α|β|γ|δ)\)\s*/i, "");
  const colonIdx = strippedGreekLine.indexOf(":");
  if (colonIdx > 0 && colonIdx <= 65) {
    const prefix = normalizeText(strippedGreekLine.slice(0, colonIdx));
    if (prefix.length >= 4 && (normPrompt === prefix || normPrompt.includes(prefix) || prefix.includes(normPrompt))) {
      score += 8;
    }
  }

  // Formula / calculation signals (e.g. "20 g of NaOH", "speed = 2.0 x 10^2")
  if (/\b(?:calculate|determine|speed|distance|molar|mol|naoh|20\s*g|500\s*cm|1800\s*s)\b/i.test(prompt)) {
    if (/(?:=|mol|molar|naoh|20\s*g|speed|distance|1800|rearrang|given\s+speed)/i.test(line)) {
      score += 6;
    }
  }
  if (/\((?:α|β|γ)\)/.test(line) && /(?:following\s+(?:terms|organic\s+compounds)|associated\s+with)/i.test(prompt)) {
    score += 6;
  }

  // Stemmed keyword overlap
  const promptStems = extractDistinctiveStems(prompt);
  const lineStems = new Set(normLine.split(" ").map(stemToken));
  let stemHits = 0;
  for (const st of promptStems) {
    if (lineStems.has(st) || (st.length >= 5 && normLine.includes(st))) {
      stemHits += 1;
    }
  }

  // Handle common OCR/DOCX typo "aects" <-> "affects"
  if (prompt.toLowerCase().includes("aects") && normLine.includes("affect")) {
    stemHits += 2;
  }

  if (promptStems.length === 1 && stemHits === 1 && promptStems[0].length >= 5) {
    score += 4;
  } else if (stemHits >= 2) {
    score += stemHits * 3;
  } else if (stemHits === 1 && promptStems.length <= 2 && promptStems[0].length >= 5) {
    score += 3;
  }

  // Definition prompt tie-breaker ("What is X?" / "Define X" vs "X refers to / is a / is the ...")
  if (/^(?:what\s+(?:is|are)|define)\b/i.test(prompt.trim()) && /\b(?:refers\s+to|is\s+(?:a|an|the)|are\s+(?:a|an|the)?)\b/i.test(line)) {
    score += 3;
  }

  return score;
}

function matchTargetBySectionTitle(
  sectionTitle: string,
  questions: readonly PaperTheoryQuestionTarget[],
): PaperTheoryQuestionTarget | null {
  const normSec = normalizeText(sectionTitle);
  if (!normSec) return null;

  // Match "Comprehension 1" -> question whose text contains "Comprehension 1"
  const compMatch = normSec.match(/comprehension\s+(\d+)/);
  if (compMatch) {
    const num = compMatch[1];
    const exact = questions.find((q) => new RegExp(`comprehension\\s+${num}\\b`, "i").test(q.questionText));
    if (exact) return exact;
  }

  // Match "Summary (Advertisements)" or "Summary" -> prefer a question whose own section is Summary
  // (never match a "Comprehension 1" question merely because it carries the banner "COMPREHENSION & SUMMARY")
  if (/\bsummary\b/.test(normSec)) {
    const summaryOnly = questions.find(
      (q) =>
        /\bsummary\b/i.test(q.questionText) &&
        !/\bcomprehension\s+\d+\b/i.test(q.questionText),
    );
    if (summaryOnly) return summaryOnly;
    const exact = questions.find((q) => /\bsummary\b/i.test(q.questionText));
    if (exact) return exact;
  }

  // Fallback: match distinctive section title words inside questionText
  const words = normSec.split(" ").filter((w) => w.length >= 4);
  if (words.length > 0) {
    const exact = questions.find((q) => {
      const qt = normalizeText(q.questionText);
      return words.every((w) => qt.includes(w));
    });
    if (exact) return exact;
  }

  return null;
}

/**
 * Matches extracted theory solution blocks onto existing paper theory questions
 * strictly by section title, question number, part (`a`–`h`), and subpart (`i`–`v`) —
 * never by list position alone.
 */
export function matchTheorySolutionsToPaperQuestions(
  solutions: readonly ExtractedTheorySolutionBlock[],
  questions: readonly PaperTheoryQuestionTarget[],
): TheorySolutionMatchReport {
  const byQuestionNumber = new Map<number, PaperTheoryQuestionTarget>();
  for (const q of questions) {
    if (q.sourceNumber != null && q.sourceNumber > 0) {
      byQuestionNumber.set(q.sourceNumber, q);
    }
  }

  const solutionsByQuestionId = new Map<string, { target: PaperTheoryQuestionTarget; sols: ExtractedTheorySolutionBlock[] }>();
  const unmatchedSolutions: ExtractedTheorySolutionBlock[] = [];
  const uncertainMatches: UncertainTheoryMatch[] = [];

  for (const sol of solutions) {
    let target: PaperTheoryQuestionTarget | null = null;
    if (sol.sectionTitle) {
      target = matchTargetBySectionTitle(sol.sectionTitle, questions);
    } else if (sol.questionNumber != null) {
      target = byQuestionNumber.get(sol.questionNumber) ?? null;
    }

    if (!target) {
      unmatchedSolutions.push(sol);
      uncertainMatches.push({
        sourceExcerpt: `${sol.rawHeader}: ${sol.text}`.slice(0, 220),
        intendedDestination: sol.sectionTitle
          ? `${sol.sectionTitle}${sol.part ? ` (${sol.part})` : ""}`
          : `Question ${sol.questionNumber ?? "?"}${sol.part ? `(${sol.part})` : ""}`,
        reason: "no_matching_question_on_paper",
      });
      continue;
    }

    const entry = solutionsByQuestionId.get(target.questionId) ?? { target, sols: [] };
    entry.sols.push(sol);
    solutionsByQuestionId.set(target.questionId, entry);
  }

  const matched: MatchedTheoryQuestionSolution[] = [];
  let totalPartsMatched = 0;
  let totalSubpartsMatched = 0;
  let totalUnresolvedSubparts = 0;

  for (const { target, sols } of solutionsByQuestionId.values()) {
    const matchedPartsSet = new Set<string>();
    const matchedSubparts: MatchedTheorySubpart[] = [];
    const matchedPartKeys = new Set<string>();
    const sectionsOut: string[] = [];
    const pointsOut: { text: string; marks: number; partKey?: string }[] = [];

    const partTargets = target.parts.map((p) => ({
      ...p,
      parsed: parsePartKey(p.key || p.label || ""),
    }));
    const leafParts = partTargets.filter(
      (p) => !partTargets.some((other) => other.key !== p.key && other.key.startsWith(`${p.key}.`)),
    );

    const groupedPartText = new Map<string, string[]>();

    for (const sol of sols) {
      if (sol.part && sol.subpart) {
        // Explicit question/section + part + subpart match (e.g. Comprehension 1(e)(i))
        const exactSub = partTargets.find(
          (p) => p.parsed.part === sol.part && p.parsed.subpart === sol.subpart,
        );
        const parentLeaf = !exactSub
          ? leafParts.find((p) => p.parsed.part === sol.part && p.parsed.subpart === null)
          : null;
        const partKey = exactSub?.key ?? `${sol.part}.${sol.subpart}`;
        matchedPartsSet.add(sol.part);
        matchedPartKeys.add(partKey);
        if (parentLeaf) matchedPartKeys.add(parentLeaf.key);
        const isVocab = isVocabularyAlternativeAnswer(sol.text);
        const cap = exactSub ? detectPromptQuantityCap(exactSub.prompt) : null;
        matchedSubparts.push({
          partKey,
          partLabel: sol.part,
          subpartLabel: sol.subpart,
          matchedBy: "explicit_subpart",
          text: sol.text,
          creditCap: cap,
          isSingleResponseAlternatives: isVocab,
        });
        const arr = groupedPartText.get(sol.part) ?? [];
        arr.push(`(${sol.subpart}) ${sol.text}`);
        groupedPartText.set(sol.part, arr);
        pointsOut.push({
          text: `(${sol.part})(${sol.subpart}) ${sol.text}`.slice(0, 280),
          marks: exactSub?.marks ?? 1,
          partKey,
        });
        continue;
      }

      if (sol.part) {
        matchedPartsSet.add(sol.part);
        const childSubparts = leafParts.filter(
          (p) => p.parsed.part === sol.part && p.parsed.subpart !== null,
        );
        const parentPart = partTargets.find(
          (p) => p.parsed.part === sol.part && p.parsed.subpart === null,
        );

        if (childSubparts.length > 0) {
          // Assign each solution line to the HIGHEST-SCORING child subpart by content (never blind index)
          const subBuckets = new Map<string, string[]>();
          let activeSubKey: string | null = null;
          for (const line of sol.lines) {
            let bestKey: string | null = null;
            let bestScore = 0;
            for (const sp of childSubparts) {
              const sc = scoreLineForSubpartPrompt(line, sp.prompt);
              if (sc > bestScore) {
                bestScore = sc;
                bestKey = sp.key;
              }
            }
            if (bestKey && bestScore >= 3) {
              activeSubKey = bestKey;
              const arr = subBuckets.get(activeSubKey) ?? [];
              arr.push(line);
              subBuckets.set(activeSubKey, arr);
            } else if (activeSubKey) {
              const arr = subBuckets.get(activeSubKey) ?? [];
              arr.push(line);
              subBuckets.set(activeSubKey, arr);
            }
          }

          // Prefer explicit labelled-definition split when every sibling label is present
          // (e.g. "Political Independence: … Economic Independence: …"), even if scoring
          // dumped the whole block onto one child.
          {
            const labelled = splitLabelledDefinitionsAcrossSiblingParts(
              sol.text,
              childSubparts.map((sp) => ({ key: sp.key, prompt: sp.prompt, marks: sp.marks })),
            );
            if (labelled.ok && labelled.assignments.length === childSubparts.length) {
              subBuckets.clear();
              for (const assignment of labelled.assignments) {
                subBuckets.set(assignment.partKey, [assignment.excerpt]);
              }
            }
          }

          for (const sp of childSubparts) {
            const lines = subBuckets.get(sp.key);
            if (!lines?.length) continue;
            const joined = lines.join("\n").trim();
            const cap = detectPromptQuantityCap(sp.prompt);
            const isVocab = isVocabularyAlternativeAnswer(joined);
            matchedPartKeys.add(sp.key);
            matchedSubparts.push({
              partKey: sp.key,
              partLabel: sol.part,
              subpartLabel: sp.parsed.subpart,
              matchedBy: "content_phrase",
              text: joined,
              creditCap: cap,
              isSingleResponseAlternatives: isVocab,
            });
            const m = sp.marks ?? (cap != null ? cap : 2);
            pointsOut.push({
              text: `(${sol.part})(${sp.parsed.subpart}) ${lines.join(" — ")}`.slice(0, 280),
              marks: m,
              partKey: sp.key,
            });
          }

          // Any child subpart still unmatched in this part is surfaced explicitly as unresolved (never faked!)
          if (subBuckets.size === 0) {
            uncertainMatches.push({
              sourceExcerpt: `${sol.rawHeader}: ${sol.text}`.slice(0, 220),
              intendedDestination: `Q${target.sourceNumber ?? target.displayOrder}(${sol.part})`,
              reason: "could_not_split_subparts_confidently",
            });
          }
        } else {
          const partKey = parentPart?.key ?? sol.part;
          const cap = parentPart ? detectPromptQuantityCap(parentPart.prompt) : null;
          const isVocab = isVocabularyAlternativeAnswer(sol.text);
          matchedPartKeys.add(partKey);
          matchedSubparts.push({
            partKey,
            partLabel: sol.part,
            subpartLabel: null,
            matchedBy: sol.sectionTitle ? "section_part" : "explicit_part",
            text: sol.text,
            creditCap: cap,
            isSingleResponseAlternatives: isVocab,
          });
          pointsOut.push({
            text: `(${sol.part}) ${sol.text}`.slice(0, 280),
            marks: parentPart?.marks ?? (cap != null ? cap : 2),
            partKey,
          });
        }

        const arr = groupedPartText.get(sol.part) ?? [];
        arr.push(sol.text);
        groupedPartText.set(sol.part, arr);
        continue;
      }

      // Question-only header (e.g. "Question 6" for Q6(d) without "(d)" printed):
      // Match ONLY lines that strongly match a subpart prompt phrase (never by list position).
      const unmatchedLeaves = leafParts.filter(
        (p) => p.parsed.part && !matchedPartsSet.has(p.parsed.part) && p.parsed.subpart !== null,
      );
      const phraseHits: { sp: (typeof partTargets)[number]; line: string }[] = [];
      for (const line of sol.lines) {
        let best: (typeof partTargets)[number] | null = null;
        let bestScore = 0;
        for (const sp of unmatchedLeaves) {
          const sc = scoreLineForSubpartPrompt(line, sp.prompt);
          if (sc > bestScore) {
            bestScore = sc;
            best = sp;
          }
        }
        if (best && bestScore >= 4) {
          phraseHits.push({ sp: best, line });
        }
      }

      if (phraseHits.length > 0) {
        const inferredPart = phraseHits[0].sp.parsed.part!;
        matchedPartsSet.add(inferredPart);
        const arr = groupedPartText.get(inferredPart) ?? [];
        for (const { sp, line } of phraseHits) {
          matchedPartKeys.add(sp.key);
          matchedSubparts.push({
            partKey: sp.key,
            partLabel: inferredPart,
            subpartLabel: sp.parsed.subpart,
            matchedBy: "content_phrase",
            text: line,
            creditCap: detectPromptQuantityCap(sp.prompt),
            isSingleResponseAlternatives: isVocabularyAlternativeAnswer(line),
          });
          arr.push(`(${sp.parsed.subpart}) ${line}`);
          pointsOut.push({
            text: `(${inferredPart})(${sp.parsed.subpart}) ${line}`.slice(0, 280),
            marks: sp.marks ?? 1,
            partKey: sp.key,
          });
        }
        groupedPartText.set(inferredPart, arr);
      } else {
        unmatchedSolutions.push(sol);
        uncertainMatches.push({
          sourceExcerpt: `${sol.rawHeader}: ${sol.text}`.slice(0, 220),
          intendedDestination: `Q${target.sourceNumber ?? target.displayOrder}`,
          reason: "missing_part_label",
        });
      }
    }

    for (const partLetter of Array.from(groupedPartText.keys()).sort()) {
      const blockLines = groupedPartText.get(partLetter) ?? [];
      if (blockLines.length > 0) {
        sectionsOut.push(`(${partLetter})\n${blockLines.join("\n")}`);
      }
    }

    const unresolvedSubparts = leafParts
      .filter((leaf) => !matchedPartKeys.has(leaf.key))
      .map((leaf) => ({ partKey: leaf.key, prompt: leaf.prompt }));

    if (sectionsOut.length > 0) {
      totalPartsMatched += matchedPartsSet.size;
      totalSubpartsMatched += matchedSubparts.length;
      totalUnresolvedSubparts += unresolvedSubparts.length;
      const hasSourceMarks = partTargets.some((p) => p.marks != null && p.marks > 0);
      matched.push({
        questionId: target.questionId,
        sourceNumber: target.sourceNumber ?? target.displayOrder,
        matchedParts: Array.from(matchedPartsSet).sort(),
        matchedSubparts,
        unresolvedSubparts,
        modelAnswer: sectionsOut.join("\n\n").trim(),
        markingPoints: pointsOut,
        sourceMarksUsed: hasSourceMarks,
      });
    }
  }

  return {
    matched,
    unmatchedSolutions,
    uncertainMatches,
    totalQuestionsMatched: matched.length,
    totalPartsMatched,
    totalSubpartsMatched,
    totalUnresolvedSubparts,
  };
}

export type SolutionCompatibilityConflict = {
  questionLabel: string;
  destinationPrompt: string;
  solutionExcerpt: string;
  sharedKeywords: number;
};

export type SolutionCompatibilityResult = {
  status: "compatible" | "ambiguous" | "mismatch";
  paperTitle: string;
  pairedCount: number;
  matchedWithOverlap: number;
  conflicts: SolutionCompatibilityConflict[];
};

/**
 * Pre-write content-compatibility check comparing extracted solution text
 * against the destination paper's question prompts across several questions.
 * Numbers, labels, and filenames alone are insufficient — prevents attaching
 * e.g. a Science solution DOCX onto a Social Studies paper.
 */
export function assessSolutionFileCompatibility(
  solutions: readonly ExtractedTheorySolutionBlock[],
  questions: readonly PaperTheoryQuestionTarget[],
  paperTitle: string,
): SolutionCompatibilityResult {
  const byQuestionNumber = new Map<number, PaperTheoryQuestionTarget>();
  for (const q of questions) {
    if (q.sourceNumber != null && q.sourceNumber > 0) {
      byQuestionNumber.set(q.sourceNumber, q);
    }
  }

  const paired = new Map<string, { target: PaperTheoryQuestionTarget; sols: ExtractedTheorySolutionBlock[] }>();
  for (const sol of solutions) {
    let target: PaperTheoryQuestionTarget | null = null;
    if (sol.sectionTitle) {
      target = matchTargetBySectionTitle(sol.sectionTitle, questions);
    } else if (sol.questionNumber != null) {
      target = byQuestionNumber.get(sol.questionNumber) ?? null;
    }
    if (!target) continue;
    const entry = paired.get(target.questionId) ?? { target, sols: [] };
    entry.sols.push(sol);
    paired.set(target.questionId, entry);
  }

  const conflicts: SolutionCompatibilityConflict[] = [];
  let matchedWithOverlap = 0;

  for (const { target, sols } of paired.values()) {
    const destText = [target.questionText, ...target.parts.map((p) => p.prompt)]
      .filter(Boolean)
      .join(" ");
    const solText = sols.map((s) => `${s.rawHeader} ${s.text}`).join(" ");

    const destStems = new Set(extractDistinctiveStems(destText));
    const solStems = new Set(extractDistinctiveStems(solText));
    let shared = 0;
    for (const st of destStems) {
      if (solStems.has(st)) shared += 1;
    }
    const denom = Math.max(1, Math.min(destStems.size, solStems.size));
    const overlapRatio = shared / denom;

    if (shared >= 2 || overlapRatio >= 0.15) {
      matchedWithOverlap += 1;
    } else {
      const qNum = target.sourceNumber ?? target.displayOrder;
      const firstPrompt = target.parts.find((p) => p.prompt.trim().length > 10)?.prompt || target.questionText;
      const firstSol = sols[0];
      conflicts.push({
        questionLabel: `Q${qNum}`,
        destinationPrompt: firstPrompt.replace(/\s+/g, " ").trim().slice(0, 180),
        solutionExcerpt: `${firstSol?.rawHeader ?? ""}: ${firstSol?.text ?? ""}`.replace(/\s+/g, " ").trim().slice(0, 180),
        sharedKeywords: shared,
      });
    }
  }

  const pairedCount = paired.size;
  if (pairedCount === 0) {
    return {
      status: "mismatch",
      paperTitle,
      pairedCount: 0,
      matchedWithOverlap: 0,
      conflicts: [],
    };
  }

  const overallRatio = matchedWithOverlap / pairedCount;
  const status: SolutionCompatibilityResult["status"] =
    (pairedCount >= 2 && overallRatio < 0.25) || (pairedCount === 1 && matchedWithOverlap === 0)
      ? "mismatch"
      : pairedCount >= 2 && overallRatio < 0.55
        ? "ambiguous"
        : "compatible";

  return {
    status,
    paperTitle,
    pairedCount,
    matchedWithOverlap,
    conflicts: conflicts.slice(0, 4),
  };
}
