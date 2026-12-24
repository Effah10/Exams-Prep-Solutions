import { parseExamStructure, structurePosition, type ExamStructure, type StructurePosition } from "../content/exam-structure.ts";
import { stripSharedPassage } from "../content/shared-passages.ts";

export type AttemptPassage = { id: string; kind: string; title: string | null; body: string };

/** Frozen structure and passages of one attempt. Never contains answers or marking data. */
export type AttemptLayout = {
  structure: ExamStructure | null;
  followOnStructure: ExamStructure | null;
  passages: AttemptPassage[];
  questions: Record<string, { passageId: string | null; followOn: boolean }>;
};

export function parseAttemptLayout(raw: unknown): AttemptLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const passages = Array.isArray(row.passages)
    ? row.passages.flatMap((value) => {
        if (!value || typeof value !== "object") return [];
        const item = value as Record<string, unknown>;
        const body = typeof item.body === "string" ? item.body : "";
        if (!item.id || !body.trim()) return [];
        return [{ id: String(item.id), kind: String(item.kind ?? "passage"), title: typeof item.title === "string" && item.title.trim() ? item.title : null, body }];
      })
    : [];
  const questions: AttemptLayout["questions"] = {};
  if (Array.isArray(row.questions)) {
    for (const value of row.questions) {
      if (!value || typeof value !== "object") continue;
      const item = value as Record<string, unknown>;
      if (!item.attemptQuestionId) continue;
      questions[String(item.attemptQuestionId)] = {
        passageId: typeof item.passageId === "string" && item.passageId ? item.passageId : null,
        followOn: item.followOn === true,
      };
    }
  }
  const layout: AttemptLayout = {
    structure: parseExamStructure(row.structure),
    followOnStructure: parseExamStructure(row.followOnStructure),
    passages,
    questions,
  };
  return layout.structure || layout.followOnStructure || passages.length ? layout : null;
}

export type QuestionLayout = {
  position: StructurePosition | null;
  passage: AttemptPassage | null;
  /** True when the previous question showed the same passage. */
  passageContinues: boolean;
};

export function questionLayout(
  layout: AttemptLayout | null | undefined,
  attemptQuestionId: string,
  sourceNumber: number | null,
  previousAttemptQuestionId?: string | null,
): QuestionLayout {
  if (!layout) return { position: null, passage: null, passageContinues: false };
  const entry = layout.questions[attemptQuestionId];
  const structure = entry?.followOn ? layout.followOnStructure : layout.structure;
  const passageId = entry?.passageId ?? null;
  const passage = passageId ? layout.passages.find((item) => item.id === passageId) ?? null : null;
  const previous = previousAttemptQuestionId ? layout.questions[previousAttemptQuestionId] : undefined;
  return {
    position: structurePosition(structure, sourceNumber),
    passage,
    passageContinues: Boolean(passage && previous?.passageId === passage.id),
  };
}

const STRUCTURAL_HEADING = /^\*\*\s*(?:PART|SECTION)\s+[A-Z0-9IVX]+\b[^*\n]*\*\*$/i;

/**
 * Question text without what the layout already shows: the shared passage beside it, and the
 * imported "PART …" / "SECTION …" heading lines that repeat the structure heading above it.
 */
export function questionTextForLayout(text: string, layout: QuestionLayout): string {
  let shown = text;
  if (layout.position) {
    const blocks = shown.split(/\n{2,}/);
    let lead = 0;
    while (lead < blocks.length - 1 && STRUCTURAL_HEADING.test(blocks[lead]!.trim())) lead++;
    if (lead > 0) shown = blocks.slice(lead).join("\n\n");
  }
  const body = layout.passage?.body;
  if (!body || !shown.includes(body)) return shown;
  const stripped = stripSharedPassage(shown, body);
  return stripped.length >= 3 ? stripped : shown;
}

/** Whitespace-delimited word count used for essay guidance; never used for marking. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}
