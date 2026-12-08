import type { ImportBatchItemRecord } from "./import-batch-supabase.ts";
import type { ImportWorking, ImportWorkingOption } from "./batch-rules.ts";
import {
  answerKeyMatchKey,
  type AnswerKeyParseResult,
} from "./answer-key.ts";
import {
  matchAnswerKeyToQuestions,
  type AnswerMatchHit,
  type AnswerMatchTarget,
} from "./answer-match.ts";

export type ImportExtractionRepairAction =
  | "merge_previous"
  | "convert_instruction"
  | "exclude"
  | "edit_question_number";

export type ImportExtractionRepairPreview = {
  action: ImportExtractionRepairAction;
  itemId: string;
  sourceNumber: number | null;
  previousItemId?: string;
  questionTextPreview: string;
  notes: string[];
  answerMatch?: AnswerMatchHit | null;
  answerConflict?: boolean;
  displayNumber?: number | null;
};

const uniqOptions = (left: ImportWorkingOption[], right: ImportWorkingOption[]) => {
  const out = [...left];
  for (const option of right) {
    const label = option.label.trim().toUpperCase();
    if (!label) continue;
    if (out.some((row) => row.label.trim().toUpperCase() === label)) continue;
    out.push(option);
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
};

function mergeAssets(a: ImportWorking["assets"], b: ImportWorking["assets"]) {
  const left = a ?? [];
  const right = b ?? [];
  const seen = new Set(left.map((asset) => asset.id));
  const merged = [...left];
  for (const asset of right) {
    if (seen.has(asset.id)) continue;
    merged.push(asset);
    seen.add(asset.id);
  }
  return merged.length ? merged : undefined;
}

/** Pure merge of the current draft into the previous item (draft-only; does not touch extracted). */
export function mergeImportWorkingIntoPrevious(previous: ImportWorking, current: ImportWorking): ImportWorking {
  const blocks = [previous.questionText, current.questionText].map((text) => text.trim()).filter(Boolean);
  const correct =
    (previous.correctOptionLabel ?? "").trim() ||
    (current.correctOptionLabel ?? "").trim() ||
    null;
  const explanation = [previous.explanation, current.explanation]
    .map((text) => (text ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
  return {
    ...previous,
    questionText: blocks.join("\n\n"),
    options: uniqOptions(previous.options, current.options),
    correctOptionLabel: correct,
    explanation: explanation || null,
    assets: mergeAssets(previous.assets, current.assets),
  };
}

export function convertImportTextToInstructionPreamble(previous: ImportWorking, instructionText: string): ImportWorking {
  const block = instructionText.trim();
  const prior = (previous.sectionPreamble ?? "").trim();
  const sectionPreamble = prior ? `${prior}\n\n${block}` : block;
  return { ...previous, sectionPreamble };
}

export function workingQuestionTextWithPreamble(working: ImportWorking): string {
  const preamble = (working.sectionPreamble ?? "").trim();
  if (!preamble) return working.questionText;
  return `${preamble}\n\n${working.questionText}`.trim();
}

export function applyDisplayNumberToWorking(working: ImportWorking, displayNumber: number | null): ImportWorking {
  return { ...working, displayNumber };
}

export function displayNumberForItem(item: Pick<ImportBatchItemRecord, "sourceNumber" | "sequence" | "working">) {
  if (typeof item.working.displayNumber === "number") return item.working.displayNumber;
  return item.sourceNumber ?? item.sequence;
}

export function revalidateItemAnswerMatch(
  parsed: AnswerKeyParseResult | null,
  item: Pick<ImportBatchItemRecord, "id" | "sourceNumber" | "working">,
  paperYear: number | null,
): AnswerMatchHit | null {
  if (!parsed || item.sourceNumber == null) return null;
  const target: AnswerMatchTarget = {
    itemId: item.id,
    sourceNumber: item.sourceNumber,
    exam: null,
    year: paperYear,
    session: null,
    paper: null,
    optionLabels: item.working.options.map((option) => option.label),
    existingAnswer: item.working.correctOptionLabel,
  };
  const summary = matchAnswerKeyToQuestions(parsed, [target]);
  return (
    summary.matched.find((hit) => hit.itemId === item.id) ??
    summary.conflicts.find((hit) => hit.itemId === item.id) ??
    summary.ambiguous.find((hit) => hit.itemId === item.id) ??
    null
  );
}

export function answerMatchWouldChangeWorking(
  working: ImportWorking,
  hit: AnswerMatchHit | null,
): boolean {
  if (!hit || hit.status !== "matched" || !hit.answerLabel) return false;
  const nextLabel = hit.answerLabel.trim().toUpperCase();
  const current = (working.correctOptionLabel ?? "").trim().toUpperCase();
  if (nextLabel !== current) return true;
  const nextExpl = (hit.explanation ?? "").trim();
  const currentExpl = (working.explanation ?? "").trim();
  return Boolean(nextExpl && nextExpl !== currentExpl);
}

export function previewImportExtractionRepair(input: {
  action: ImportExtractionRepairAction;
  item: ImportBatchItemRecord;
  previous?: ImportBatchItemRecord | null;
  displayNumber?: number | null;
  answerKey?: AnswerKeyParseResult | null;
  paperYear?: number | null;
}): { ok: true; preview: ImportExtractionRepairPreview } | { ok: false; code: string } {
  const { item, action } = input;
  if (item.itemKind === "theory") return { ok: false, code: "theory_item" };
  if (item.reviewState === "saved") return { ok: false, code: "saved_locked" };

  if (action === "merge_previous") {
    const previous = input.previous;
    if (!previous || previous.id === item.id) return { ok: false, code: "no_previous" };
    if (previous.reviewState === "saved" || previous.reviewState === "excluded") {
      return { ok: false, code: "previous_locked" };
    }
    const merged = mergeImportWorkingIntoPrevious(previous.working, item.working);
    return {
      ok: true,
      preview: {
        action,
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        previousItemId: previous.id,
        questionTextPreview: workingQuestionTextWithPreamble(merged).slice(0, 600),
        notes: [`Content from Q${displayNumberForItem(item)} merges into Q${displayNumberForItem(previous)}. The false item is excluded.`],
      },
    };
  }

  if (action === "convert_instruction") {
    const previous = input.previous;
    if (!previous || previous.id === item.id) return { ok: false, code: "no_previous" };
    if (previous.reviewState === "saved") return { ok: false, code: "previous_locked" };
    const instruction = item.working.questionText.trim();
    if (!instruction) return { ok: false, code: "empty_instruction" };
    const updated = convertImportTextToInstructionPreamble(previous.working, instruction);
    return {
      ok: true,
      preview: {
        action,
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        previousItemId: previous.id,
        questionTextPreview: workingQuestionTextWithPreamble({
          ...previous.working,
          sectionPreamble: updated.sectionPreamble,
        }).slice(0, 600),
        notes: ["Instruction moves to the preamble of the previous question. The false item is excluded."],
      },
    };
  }

  if (action === "exclude") {
    const snippet = item.working.questionText.trim().slice(0, 200);
    return {
      ok: true,
      preview: {
        action,
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        questionTextPreview: snippet,
        notes: ["Item is marked excluded; source number is kept for audit."],
      },
    };
  }

  if (action === "edit_question_number") {
    const displayNumber = input.displayNumber ?? null;
    if (displayNumber != null && (!Number.isInteger(displayNumber) || displayNumber < 1 || displayNumber > 999)) {
      return { ok: false, code: "invalid_number" };
    }
    const match = revalidateItemAnswerMatch(input.answerKey ?? null, item, input.paperYear ?? null);
    const conflict = match != null && match.status !== "matched";
    return {
      ok: true,
      preview: {
        action,
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        displayNumber,
        questionTextPreview: item.working.questionText.slice(0, 200),
        notes: [
          displayNumber == null
            ? "Display number resets to the original source number."
            : `Display label becomes Q${displayNumber}; source_number ${item.sourceNumber ?? "—"} is unchanged for answer-key matching.`,
        ],
        answerMatch: match,
        answerConflict: conflict,
      },
    };
  }

  return { ok: false, code: "unknown_action" };
}

export function answerKeyEntryKeyForItem(
  item: Pick<ImportBatchItemRecord, "sourceNumber">,
  paperYear: number | null,
) {
  if (item.sourceNumber == null) return null;
  return answerKeyMatchKey({
    exam: null,
    year: paperYear,
    session: null,
    paper: null,
    questionNumber: item.sourceNumber,
  });
}