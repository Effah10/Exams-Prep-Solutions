import type { ImportWorkingAsset } from "./batch-rules.ts";
import type { ImportBatchItemRecord } from "./import-batch-supabase.ts";
import { warningParagraphs } from "./warning-identity.ts";

export type UnsupportedField = "question" | "explanation" | "prompt";

export type UnsupportedDestination = {
  sourceNumber: number | null;
  field: UnsupportedField;
  preview: string;
  itemId: string;
  /** Sibling that should own this figure (diagram bridge), when different from the current item. */
  suggestedItemId: string | null;
  suggestedSourceNumber: number | null;
  suggestedField: UnsupportedField | null;
  bridgeText: string | null;
};

const DIAGRAM_BRIDGE = /Use the diagram below to answer question\s+(\d+)\.?/i;

export function diagramBridgeTarget(text: string | null | undefined): number | null {
  if (!text) return null;
  for (const line of text.split(/\n+/)) {
    const match = DIAGRAM_BRIDGE.exec(line.trim());
    if (match) return Number(match[1]);
  }
  return null;
}

export function diagramBridgeLines(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => DIAGRAM_BRIDGE.test(line));
}

function previewOf(text: string | null | undefined, fallback: string) {
  const trimmed = (text ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) return fallback;
  return trimmed.length > 140 ? `${trimmed.slice(0, 137)}…` : trimmed;
}

function fieldFromAsset(asset: ImportWorkingAsset | undefined, itemKind: string | null | undefined): UnsupportedField {
  if (itemKind === "theory") return "prompt";
  if (asset?.role === "explanation") return "explanation";
  return "question";
}

/** Infer where an unsupported paragraph currently sits, and where a diagram bridge says it should go. */
export function resolveUnsupportedDestination(
  item: ImportBatchItemRecord,
  paragraph: number,
  siblings: ImportBatchItemRecord[],
  assets: ImportWorkingAsset[] = item.working.assets ?? [],
): UnsupportedDestination {
  const asset = assets.find((entry) => entry.paragraph === paragraph);
  const field = fieldFromAsset(asset, item.itemKind);
  const workingText =
    field === "prompt"
      ? (item.working as { prompt?: string }).prompt ?? item.working.questionText
      : field === "explanation"
        ? item.working.explanation
        : item.working.questionText;

  const fromExplanation = diagramBridgeTarget(item.working.explanation);
  const fromQuestion = diagramBridgeTarget(item.working.questionText);
  const bridgeTarget = fromExplanation ?? fromQuestion;
  const bridgeText =
    diagramBridgeLines(item.working.explanation)[0] ?? diagramBridgeLines(item.working.questionText)[0] ?? null;

  let suggested: ImportBatchItemRecord | null = null;
  if (bridgeTarget != null && bridgeTarget !== item.sourceNumber) {
    suggested =
      siblings.find(
        (sibling) =>
          sibling.id !== item.id &&
          sibling.itemKind === item.itemKind &&
          sibling.sourceNumber === bridgeTarget &&
          sibling.reviewState !== "saved",
      ) ?? null;
  }

  return {
    sourceNumber: item.sourceNumber,
    field,
    preview: previewOf(workingText, asset?.alt || `Paragraph ${paragraph}`),
    itemId: item.id,
    suggestedItemId: suggested?.id ?? null,
    suggestedSourceNumber: suggested?.sourceNumber ?? (bridgeTarget != null && bridgeTarget !== item.sourceNumber ? bridgeTarget : null),
    suggestedField: suggested || (bridgeTarget != null && bridgeTarget !== item.sourceNumber) ? "question" : null,
    bridgeText,
  };
}

export function unsupportedWarningsForPanel(item: ImportBatchItemRecord) {
  return item.warnings.filter((warning) => warning.code === "unsupported_content" && warning.severity === "error");
}

export function unsupportedParagraphList(warnings: ImportBatchItemRecord["warnings"]) {
  const seen = new Set<number>();
  const paragraphs: number[] = [];
  for (const warning of warnings) {
    for (const paragraph of warningParagraphs(warning)) {
      if (seen.has(paragraph)) continue;
      seen.add(paragraph);
      paragraphs.push(paragraph);
    }
  }
  return paragraphs;
}
