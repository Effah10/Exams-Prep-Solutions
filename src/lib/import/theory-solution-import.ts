import { readZip, ZipError, DEFAULT_ZIP_LIMITS, type ZipLimits } from "./docx/zip.ts";
import { readBlocks, type Block } from "./docx/wordml.ts";
import { XmlError } from "./docx/xml.ts";

export type ExtractedTheorySolutionBlock = {
  questionNumber: number;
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
  matchedBy: "explicit_subpart" | "explicit_part" | "content_phrase";
  text: string;
};

export type MatchedTheoryQuestionSolution = {
  questionId: string;
  sourceNumber: number;
  matchedParts: string[];
  matchedSubparts: MatchedTheorySubpart[];
  modelAnswer: string;
  markingPoints: { text: string; marks: number }[];
  sourceMarksUsed: boolean;
};

export type TheorySolutionMatchReport = {
  matched: MatchedTheoryQuestionSolution[];
  unmatchedSolutions: ExtractedTheorySolutionBlock[];
  totalQuestionsMatched: number;
  totalPartsMatched: number;
  totalSubpartsMatched: number;
};

const THEORY_BOUNDARY_RE = /^(?:section\s+[b2]\b.*\btheory\b|paper\s*2\b.*\b(?:essay|theory)\b|part\s*(?:ii|2)\b.*\btheory\b|theory(?:\s+(?:questions?|answers?|solutions?|section))?)\s*:?$/i;

// Matches: "Question 1(a).", "Question2(c)", "Q1(a)(i)", "Question 6", "1(a)"
const SOLUTION_HEADER_RE =
  /^(?:question\s*|q\s*)(\d{1,3})\s*(?:\(\s*([a-h])\s*\))?\s*(?:\(\s*(i{1,3}|iv|v|vi{0,3})\s*\))?\s*[.:)]?\s*(.*)$/i;

const SUBPART_LINE_RE = /^\(\s*(i{1,3}|iv|v|vi{0,3})\s*\)\s*[.:)]?\s*(.+)$/i;

const MAX_BYTES = 10 * 1024 * 1024;

function normalizeText(value: string): string {
  return value
    .replace(/\*\*|\+\+|\*/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function tableToLines(block: Extract<Block, { kind: "table" }>): string[] {
  return block.text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Extracts theory solution blocks appearing AFTER the `THEORY` boundary in an answer DOCX.
 * Objective answer extraction stops at `THEORY`; this function routes the remaining paragraphs.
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
  const theoryIndex = blocks.findIndex(
    (block) => block.kind === "paragraph" && THEORY_BOUNDARY_RE.test(block.text.trim()),
  );
  const startIndex = theoryIndex >= 0 ? theoryIndex + 1 : 0;
  const hasTheoryHeading = theoryIndex >= 0;

  const solutions: ExtractedTheorySolutionBlock[] = [];
  const unassignedLines: string[] = [];
  let current: ExtractedTheorySolutionBlock | null = null;

  const flush = () => {
    if (!current) return;
    current.text = current.lines.join("\n").trim();
    if (current.text || current.part || current.subpart) {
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
        part,
        subpart,
        rawHeader: line,
        lines: remainder ? [remainder] : [],
        text: "",
      };
      continue;
    }

    if (current) {
      const subMatch = line.match(SUBPART_LINE_RE);
      if (subMatch && current.part) {
        // Keep subparts split when explicitly labelled (i), (ii), etc.
        const parentQ: number = current.questionNumber;
        const parentPart: string = current.part;
        if (current.lines.length > 0) flush();
        else current = null;
        current = {
          questionNumber: parentQ,
          part: parentPart,
          subpart: subMatch[1].toLowerCase(),
          rawHeader: `Question ${parentQ}(${parentPart})(${subMatch[1].toLowerCase()})`,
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

function extractDistinctiveKeywords(prompt: string): string[] {
  const stop = new Set([
    "what", "is", "are", "the", "a", "an", "of", "in", "to", "for", "on", "and", "or", "by", "with",
    "state", "define", "explain", "list", "give", "name", "describe", "mention", "two", "three", "four",
    "five", "one", "each", "following", "below", "above", "its", "their", "how", "why", "which", "that",
    "this", "from", "into", "as", "at", "be", "can", "used", "using", "human", "humans", "plant", "plants",
  ]);
  return normalizeText(prompt)
    .split(" ")
    .filter((w) => w.length >= 4 && !stop.has(w));
}

function lineMatchesSubpartPrompt(line: string, prompt: string): boolean {
  const normPrompt = normalizeText(prompt);
  const normLine = normalizeText(line);
  if (!normPrompt || !normLine) return false;

  // Direct phrase containment (e.g., "Root and tuber development: Phosphorus (P)" vs "root and tuber development")
  if (normPrompt.length >= 5 && normLine.includes(normPrompt)) return true;

  // Colon-prefixed key matching (e.g., "Growth: Nitrogen (N)" vs "growth")
  const colonIdx = line.indexOf(":");
  if (colonIdx > 0) {
    const prefix = normalizeText(line.slice(0, colonIdx));
    if (prefix.length >= 4 && (normPrompt === prefix || normPrompt.includes(prefix) || prefix.includes(normPrompt))) {
      return true;
    }
  }

  // Keyword overlap (>= 2 distinctive words, or 1 exact distinctive word for single-term definitions like "What are chromosomes?")
  const keywords = extractDistinctiveKeywords(prompt);
  if (keywords.length >= 2) {
    const hits = keywords.filter((kw) => normLine.includes(kw));
    if (hits.length >= 2) return true;
  } else if (keywords.length === 1 && keywords[0].length >= 5) {
    if (normLine.includes(keywords[0])) return true;
  }
  return false;
}

/**
 * Matches extracted theory solution blocks onto existing paper theory questions
 * strictly by question number, part (`a`–`h`), and subpart (`i`–`v`) — never by list position alone.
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

  const solutionsByQuestion = new Map<number, ExtractedTheorySolutionBlock[]>();
  const unmatchedSolutions: ExtractedTheorySolutionBlock[] = [];

  for (const sol of solutions) {
    if (!byQuestionNumber.has(sol.questionNumber)) {
      unmatchedSolutions.push(sol);
      continue;
    }
    const list = solutionsByQuestion.get(sol.questionNumber) ?? [];
    list.push(sol);
    solutionsByQuestion.set(sol.questionNumber, list);
  }

  const matched: MatchedTheoryQuestionSolution[] = [];
  let totalPartsMatched = 0;
  let totalSubpartsMatched = 0;

  for (const [qNum, qSolutions] of solutionsByQuestion.entries()) {
    const target = byQuestionNumber.get(qNum)!;
    const matchedPartsSet = new Set<string>();
    const matchedSubparts: MatchedTheorySubpart[] = [];
    const sectionsOut: string[] = [];
    const pointsOut: { text: string; marks: number }[] = [];

    const partTargets = target.parts.map((p) => ({
      ...p,
      parsed: parsePartKey(p.key || p.label || ""),
    }));

    for (const sol of qSolutions) {
      if (sol.part && sol.subpart) {
        // Explicit question + part + subpart match
        const exactSub = partTargets.find(
          (p) => p.parsed.part === sol.part && p.parsed.subpart === sol.subpart,
        );
        matchedPartsSet.add(sol.part);
        matchedSubparts.push({
          partKey: exactSub?.key ?? `${sol.part}.${sol.subpart}`,
          partLabel: sol.part,
          subpartLabel: sol.subpart,
          matchedBy: "explicit_subpart",
          text: sol.text,
        });
        sectionsOut.push(`(${sol.part})(${sol.subpart}) ${sol.text}`);
        pointsOut.push({
          text: `(${sol.part})(${sol.subpart}) ${sol.lines[0] ?? sol.text}`.slice(0, 260),
          marks: exactSub?.marks ?? 1,
        });
        continue;
      }

      if (sol.part) {
        // Explicit question + part match (e.g., Question 1(a))
        matchedPartsSet.add(sol.part);
        const childSubparts = partTargets.filter(
          (p) => p.parsed.part === sol.part && p.parsed.subpart !== null,
        );
        const parentPart = partTargets.find(
          (p) => p.parsed.part === sol.part && p.parsed.subpart === null,
        );

        if (childSubparts.length > 0) {
          // Match lines to child subparts by prompt content (never blind index)
          const subBuckets = new Map<string, string[]>();
          let activeSubKey: string | null = null;
          for (const line of sol.lines) {
            const matchedSub = childSubparts.find((sp) => lineMatchesSubpartPrompt(line, sp.prompt));
            if (matchedSub) {
              activeSubKey = matchedSub.key;
              const arr = subBuckets.get(activeSubKey) ?? [];
              arr.push(line);
              subBuckets.set(activeSubKey, arr);
            } else if (activeSubKey) {
              const arr = subBuckets.get(activeSubKey) ?? [];
              arr.push(line);
              subBuckets.set(activeSubKey, arr);
            }
          }

          if (subBuckets.size > 0) {
            for (const sp of childSubparts) {
              const lines = subBuckets.get(sp.key);
              if (!lines?.length) continue;
              const joined = lines.join("\n").trim();
              matchedSubparts.push({
                partKey: sp.key,
                partLabel: sol.part,
                subpartLabel: sp.parsed.subpart,
                matchedBy: "content_phrase",
                text: joined,
              });
              pointsOut.push({
                text: `(${sol.part})(${sp.parsed.subpart}) ${lines[0]}`.slice(0, 260),
                marks: sp.marks ?? 1,
              });
            }
          } else {
            // Attach at the matched part level without guessing subparts
            matchedSubparts.push({
              partKey: parentPart?.key ?? sol.part,
              partLabel: sol.part,
              subpartLabel: null,
              matchedBy: "explicit_part",
              text: sol.text,
            });
            pointsOut.push({
              text: `(${sol.part}) ${sol.lines[0] ?? sol.text}`.slice(0, 260),
              marks: parentPart?.marks ?? Math.max(1, childSubparts.length),
            });
          }
        } else {
          matchedSubparts.push({
            partKey: parentPart?.key ?? sol.part,
            partLabel: sol.part,
            subpartLabel: null,
            matchedBy: "explicit_part",
            text: sol.text,
          });
          pointsOut.push({
            text: `(${sol.part}) ${sol.lines[0] ?? sol.text}`.slice(0, 260),
            marks: parentPart?.marks ?? 2,
          });
        }

        sectionsOut.push(`(${sol.part})\n${sol.text}`);
        continue;
      }

      // Question-only header (e.g. "Question 6" for Q6(d) without "(d)" printed):
      // Match ONLY lines that explicitly match a subpart prompt phrase (never by list position).
      const unmatchedParts = partTargets.filter(
        (p) => p.parsed.part && !matchedPartsSet.has(p.parsed.part) && p.parsed.subpart !== null,
      );
      const phraseHits: { sp: (typeof partTargets)[number]; line: string }[] = [];
      for (const line of sol.lines) {
        const hit = unmatchedParts.find((sp) => lineMatchesSubpartPrompt(line, sp.prompt));
        if (hit) phraseHits.push({ sp: hit, line });
      }

      if (phraseHits.length > 0) {
        const inferredPart = phraseHits[0].sp.parsed.part!;
        matchedPartsSet.add(inferredPart);
        for (const { sp, line } of phraseHits) {
          matchedSubparts.push({
            partKey: sp.key,
            partLabel: inferredPart,
            subpartLabel: sp.parsed.subpart,
            matchedBy: "content_phrase",
            text: line,
          });
          pointsOut.push({
            text: `(${inferredPart})(${sp.parsed.subpart}) ${line}`.slice(0, 260),
            marks: sp.marks ?? 1,
          });
        }
        sectionsOut.push(`(${inferredPart})\n${sol.text}`);
      } else {
        unmatchedSolutions.push(sol);
      }
    }

    if (sectionsOut.length > 0) {
      totalPartsMatched += matchedPartsSet.size;
      totalSubpartsMatched += matchedSubparts.length;
      const hasSourceMarks = partTargets.some((p) => p.marks != null && p.marks > 0);
      matched.push({
        questionId: target.questionId,
        sourceNumber: qNum,
        matchedParts: Array.from(matchedPartsSet).sort(),
        matchedSubparts,
        modelAnswer: sectionsOut.join("\n\n").trim(),
        markingPoints: pointsOut,
        sourceMarksUsed: hasSourceMarks,
      });
    }
  }

  return {
    matched,
    unmatchedSolutions,
    totalQuestionsMatched: matched.length,
    totalPartsMatched,
    totalSubpartsMatched,
  };
}
