/**
 * Parses separate objective answer / explanation documents.
 * Entries look like: `B = Conservation … SSSCE 1997 Qu 27`
 * Conflicting letters for the same exam/year/question are never auto-resolved.
 */

export type AnswerKeyExam = "SSSCE" | "WASSCE" | "BECE" | "unknown";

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

export function parseAnswerKeyText(chunks: readonly string[]): AnswerKeyParseResult {
  const entries: AnswerKeyEntry[] = [];
  chunks.forEach((raw, sourceIndex) => {
    const sourceText = raw.replace(/\r\n/g, "\n").trim();
    if (!sourceText) return;
    const head = ANSWER_HEAD.exec(sourceText);
    const answerLabel = head?.[1] ? head[1].toUpperCase() : null;
    const body = (head?.[2] ?? sourceText).trim();
    const ref = ENTRY_REF.exec(body) ?? ENTRY_REF.exec(sourceText);
    const examRaw = ref?.[1]?.toUpperCase() ?? null;
    const exam: AnswerKeyExam =
      examRaw === "SSSCE" || examRaw === "WASSCE" || examRaw === "BECE" ? examRaw : "unknown";
    const year = ref?.[2] ? Number(ref[2]) : null;
    const session = ref?.[3]?.trim() || null;
    const questionNumber = ref?.[4] ? Number(ref[4]) : null;
    let explanation = body;
    if (ref) {
      explanation = `${body.slice(0, ref.index)}${body.slice(ref.index + ref[0].length)}`.replace(/\s+/g, " ").trim();
    }
    explanation = explanation.replace(/^[\s\-–—:]+/, "").trim();
    entries.push({
      exam,
      year: Number.isFinite(year) ? year : null,
      session,
      paper: null,
      questionNumber: Number.isFinite(questionNumber) ? questionNumber : null,
      answerLabel,
      explanation,
      sourceText,
      sourceIndex,
    });
  });

  const byKey = new Map<string, AnswerKeyEntry[]>();
  const unmatched: AnswerKeyEntry[] = [];
  for (const entry of entries) {
    if (!entry.answerLabel || entry.questionNumber == null || entry.year == null || entry.exam === "unknown") {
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
