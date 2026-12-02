/**
 * Parses separate objective answer / explanation documents.
 * Supports both multi-paper entries (`B = Conservation … SSSCE 1997 Qu 27`)
 * and single-paper numbered answer sheets (`1. … Hence, A is the correct answer.`).
 * Conflicting letters for the same exam/year/question are never auto-resolved.
 */

export type AnswerKeyExam = "SSSCE" | "WASSCE" | "BECE" | "unknown";

export type AnswerKeyDefaults = {
  exam?: AnswerKeyExam | null;
  year?: number | null;
  session?: string | null;
  paper?: string | null;
};

export type AnswerKeySourceChunk = {
  text: string;
  questionNumber?: number | null;
};

export type AnswerKeyEntry = {
  exam: AnswerKeyExam;
  year: number | null;
  session: string | null;
  paper: string | null;
  questionNumber: number | null;
  answerLabel: string | null;
  explanation: string;
  sourceText: string;
  sourceIndex: number;
};

export type AnswerKeyConflict = {
  key: string;
  entries: AnswerKeyEntry[];
  labels: string[];
};

export type AnswerKeyParseResult = {
  entries: AnswerKeyEntry[];
  conflicts: AnswerKeyConflict[];
  unmatched: AnswerKeyEntry[];
  duplicates: AnswerKeyEntry[];
};

const ENTRY_REF =
  /\b(SSSCE|WASSCE|BECE)\s+((?:19|20)\d{2})(?:\s+(May(?:\/June)?|Nov(?:ember)?\/Dec(?:ember)?|[A-Za-z]+))?\s*(?:Qu\.?|Q\.?|Question)\s*(\d{1,3})\b/i;
const ANSWER_HEAD = /^\s*([A-Ea-e])\s*=\s*([\s\S]+)$/;
const TYPED_NUMBER_HEAD = /^\s*(?:Q(?:uestion)?\s*)?(\d{1,3})[.)]\s+([\s\S]+)$/i;
const EXPLICIT_ANSWER_LINE =
  /(?:^|\n)\s*(?:Correct\s+Answer|Answer|Ans\.?)\s*[:=\-–—]\s*\(?([A-Ea-e])\)?(?:\b|[.)])/gi;
const PROSE_ANSWER_PATTERNS = [
  /\b(?:Hence|Therefore|Thus|So)\s*,?\s*(?:option\s+)?([A-E])\b\s+is\s+(?:the\s+)?correct(?:\s+(?:answer|option))?\b/gi,
  /\b(?:option\s+)?([A-E])\b\s+is\s+the\s+correct\s+(?:answer|option)\b/gi,
  /\bthe\s+correct\s+(?:answer|option)\s+is\s+(?:option\s+)?([A-E])\b/gi,
];
const HEADER_YEAR_SESSION =
  /\b(?:(SSSCE|WASSCE|BECE)\s+)?((?:19|20)\d{2})(?:\s+(May(?:\/June)?|June|Nov(?:ember)?\/Dec(?:ember)?|Nov|Dec))?\b/i;

export function parseAnswerKeyHeaderDefaults(lines: readonly string[]): AnswerKeyDefaults {
  let exam: AnswerKeyExam | null = null;
  let year: number | null = null;
  let session: string | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const match = HEADER_YEAR_SESSION.exec(line);
    if (!match) continue;
    if (!exam && match[1]) {
      const upper = match[1].toUpperCase();
      if (upper === "SSSCE" || upper === "WASSCE" || upper === "BECE") exam = upper;
    }
    if (year == null && match[2]) {
      const parsed = Number(match[2]);
      if (Number.isFinite(parsed)) year = parsed;
    }
    if (!session && match[3]) session = match[3].trim();
  }
  return { exam, year, session, paper: null };
}

export function answerKeyMatchKey(input: {
  exam: string | null | undefined;
  year: number | null | undefined;
  session?: string | null;
  paper?: string | null;
  questionNumber: number | null | undefined;
}) {
  const exam = (input.exam ?? "unknown").trim().toUpperCase() || "UNKNOWN";
  const year = input.year == null ? "?" : String(input.year);
  const session = (input.session ?? "").trim().toLowerCase() || "-";
  const paper = (input.paper ?? "").trim().toLowerCase() || "-";
  const number = input.questionNumber == null ? "?" : String(input.questionNumber);
  return `${exam}|${year}|${session}|${paper}|${number}`;
}

function cleanExplanation(text: string): string {
  return text
    .replace(/\u200b/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .replace(/^[\s\-–—:]+/, "")
    .trim();
}

function extractAnswerLabelFromBody(body: string): { label: string | null; ambiguous: boolean } {
  const plain = body.replace(/[*_]+/g, "");
  const found = new Set<string>();
  for (const match of plain.matchAll(EXPLICIT_ANSWER_LINE)) {
    if (match[1]) found.add(match[1].toUpperCase());
  }
  if (found.size > 0) {
    return found.size === 1 ? { label: [...found][0], ambiguous: false } : { label: null, ambiguous: true };
  }
  for (const pattern of PROSE_ANSWER_PATTERNS) {
    for (const match of plain.matchAll(pattern)) {
      if (match[1]) found.add(match[1].toUpperCase());
    }
  }
  if (found.size === 1) return { label: [...found][0], ambiguous: false };
  if (found.size > 1) return { label: null, ambiguous: true };
  return { label: null, ambiguous: false };
}

export function isUsableAnswerKeyEntry(entry: AnswerKeyEntry): boolean {
  if (!entry.answerLabel || entry.questionNumber == null) return false;
  if (entry.year != null) return true;
  if (entry.exam !== "unknown") return true;
  return true;
}

export function parseAnswerKeyText(
  chunks: readonly (string | AnswerKeySourceChunk)[],
  options: { defaults?: AnswerKeyDefaults } = {},
): AnswerKeyParseResult {
  const defaults = options.defaults ?? {};
  const entries: AnswerKeyEntry[] = [];

  chunks.forEach((rawChunk, sourceIndex) => {
    const raw = typeof rawChunk === "string" ? rawChunk : rawChunk.text;
    const explicitNumber = typeof rawChunk === "string" ? null : (rawChunk.questionNumber ?? null);
    const sourceText = raw.replace(/\r\n/g, "\n").trim();
    if (!sourceText) return;

    let working = sourceText;
    let questionNumber: number | null = explicitNumber;
    let answerLabel: string | null = null;

    const typedNum = questionNumber == null ? TYPED_NUMBER_HEAD.exec(working) : null;
    if (typedNum) {
      questionNumber = Number(typedNum[1]);
      working = typedNum[2].trim();
    }

    const head = ANSWER_HEAD.exec(working);
    if (head?.[1]) {
      answerLabel = head[1].toUpperCase();
      working = head[2].trim();
    }

    const ref = ENTRY_REF.exec(working) ?? ENTRY_REF.exec(sourceText);
    const examRaw = ref?.[1]?.toUpperCase() ?? null;
    const exam: AnswerKeyExam =
      examRaw === "SSSCE" || examRaw === "WASSCE" || examRaw === "BECE"
        ? examRaw
        : (defaults.exam ?? "unknown");
    const year = ref?.[2] ? Number(ref[2]) : (defaults.year ?? null);
    const session = ref?.[3]?.trim() || defaults.session || null;
    if (ref?.[4]) questionNumber = Number(ref[4]);

    let ambiguousLabel = false;
    if (!answerLabel) {
      const extracted = extractAnswerLabelFromBody(working);
      answerLabel = extracted.label;
      ambiguousLabel = extracted.ambiguous;
    }

    let explanation = working;
    if (ref) {
      const refInWorking = ENTRY_REF.exec(working);
      if (refInWorking) {
        explanation = `${working.slice(0, refInWorking.index)}${working.slice(refInWorking.index + refInWorking[0].length)}`;
      }
    }
    explanation = cleanExplanation(explanation);

    entries.push({
      exam,
      year: year != null && Number.isFinite(year) ? year : null,
      session,
      paper: defaults.paper ?? null,
      questionNumber: questionNumber != null && Number.isFinite(questionNumber) ? questionNumber : null,
      answerLabel: ambiguousLabel ? null : answerLabel,
      explanation,
      sourceText,
      sourceIndex,
    });
  });

  const byKey = new Map<string, AnswerKeyEntry[]>();
  const unmatched: AnswerKeyEntry[] = [];
  for (const entry of entries) {
    if (!entry.answerLabel || entry.questionNumber == null) {
      unmatched.push(entry);
      continue;
    }
    const key = answerKeyMatchKey(entry);
    const list = byKey.get(key) ?? [];
    list.push(entry);
    byKey.set(key, list);
  }

  const conflicts: AnswerKeyConflict[] = [];
  const duplicates: AnswerKeyEntry[] = [];
  for (const [key, group] of byKey) {
    const labels = [...new Set(group.map((item) => item.answerLabel).filter(Boolean) as string[])];
    if (labels.length > 1) {
      conflicts.push({ key, entries: group, labels });
      continue;
    }
    if (group.length > 1) duplicates.push(...group.slice(1));
  }

  return { entries, conflicts, unmatched, duplicates };
}

/** Prefer already-segmented DOCX extractions; fall back to blank-line chunks for PDF text. */
export function chunkAnswerKeySource(texts: readonly string[]): string[] {
  if (texts.length > 1) return texts.map((text) => text.trim()).filter(Boolean);
  const single = texts[0] ?? "";
  return single
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}
