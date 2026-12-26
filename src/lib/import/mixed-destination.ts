import type { ImportDocumentKind } from "./batch-rules.ts";

export type ImportDestinationMode = "mixed" | "split";

/**
 * Mixed paper display_order budget (DB check is 1..500).
 * Objective source numbers map 1:1 to display_order.
 * Theory source numbers map to display_order 250 + n.
 */
export const MIXED_OBJECTIVE_SOURCE_MAX = 249;
export const MIXED_THEORY_SOURCE_MAX = 250;
export const MIXED_THEORY_DISPLAY_BASE = 250;

export type DestinationSection = {
  kind: string;
  examPaperId: string | null;
  paperType?: string | null;
};

/**
 * Mixed imports default to one Mixed paper. Existing split links (two different
 * paper ids) stay split. Never invent a mode change when saved links already differ.
 */
export function importDestinationMode(input: {
  documentKind: ImportDocumentKind | null;
  sections: ReadonlyArray<DestinationSection>;
  /** Explicit staff choice stored on the batch summary when present. */
  preference?: ImportDestinationMode | null;
}): ImportDestinationMode {
  if (input.documentKind !== "mixed") return "split";
  const linked = input.sections
    .filter((section) => section.kind === "objective" || section.kind === "theory")
    .map((section) => section.examPaperId)
    .filter((id): id is string => Boolean(id));
  const unique = new Set(linked);
  if (unique.size >= 2) return "split";
  if (unique.size === 1) {
    const paperType = input.sections.find((section) => section.examPaperId === [...unique][0])?.paperType ?? null;
    if (paperType === "mixed") return "mixed";
    // Same id on both sections is treated as shared destination even if type is odd.
    if (linked.length >= 2) return "mixed";
  }
  if (input.preference === "split") return "split";
  return "mixed";
}

/** True when both objective and theory sections already point at the same paper. */
export function importSharesMixedPaper(sections: ReadonlyArray<DestinationSection>): boolean {
  const objective = sections.find((section) => section.kind === "objective")?.examPaperId ?? null;
  const theory = sections.find((section) => section.kind === "theory")?.examPaperId ?? null;
  return Boolean(objective && theory && objective === theory);
}

/** Header / Open paper target: shared Mixed section paper wins over a stale batch Objective link. */
export function importPrimaryPaperId(input: {
  examPaperId: string | null;
  sections: ReadonlyArray<DestinationSection>;
}): string | null {
  if (importSharesMixedPaper(input.sections)) {
    return input.sections.find((section) => section.kind === "objective")?.examPaperId
      ?? input.sections.find((section) => section.kind === "theory")?.examPaperId
      ?? input.examPaperId;
  }
  if (input.examPaperId) return input.examPaperId;
  const linked = [...new Set(input.sections.map((section) => section.examPaperId).filter((id): id is string => Boolean(id)))];
  return linked.length === 1 ? linked[0]! : null;
}

/** True when a printed source number fits the Mixed paper display_order layout. */
export function mixedSourceNumberSupported(kind: "objective" | "theory", sourceNumber: number | null): boolean {
  if (sourceNumber == null) return true;
  if (!Number.isInteger(sourceNumber) || sourceNumber < 1) return false;
  if (kind === "objective") return sourceNumber <= MIXED_OBJECTIVE_SOURCE_MAX;
  return sourceNumber <= MIXED_THEORY_SOURCE_MAX;
}

/** First out-of-range Mixed source number, if any. */
export function mixedImportCapacityViolation(
  items: ReadonlyArray<{ itemKind?: string | null; sourceNumber: number | null }>,
): { kind: "objective" | "theory"; sourceNumber: number } | null {
  for (const item of items) {
    const kind = item.itemKind === "theory" ? "theory" : item.itemKind === "objective" ? "objective" : null;
    if (!kind || item.sourceNumber == null) continue;
    if (!mixedSourceNumberSupported(kind, item.sourceNumber)) {
      return { kind, sourceNumber: item.sourceNumber };
    }
  }
  return null;
}

export type SectionMembershipProgress = {
  paperId: string | null;
  paperTitle: string | null;
  paperType: string | null;
  savedTotal: number;
  savedOnPaper: number;
  missing: number;
  paperTotal: number;
};

/**
 * Count saved items missing from each section's own destination paper.
 * Split imports must not judge theory saves against the objective/batch paper.
 */
export function missingMembershipsByDestination(input: {
  sections: ReadonlyArray<{
    id: string;
    kind: string;
    examPaperId: string | null;
    paperTitle?: string | null;
    paperType?: string | null;
    questionCount?: number | null;
  }>;
  items: ReadonlyArray<{
    sectionId: string | null;
    reviewState: string;
    savedQuestionId: string | null;
  }>;
  /** question_id sets keyed by paper id */
  membersByPaper: Map<string, Set<string>>;
}): {
  overallMissing: number;
  overallSaved: number;
  overallOnPaper: number;
  bySection: SectionMembershipProgress[];
} {
  const bySection: SectionMembershipProgress[] = input.sections.map((section) => {
    const sectionItems = input.items.filter((item) => item.sectionId === section.id);
    const saved = sectionItems.filter((item) => item.reviewState === "saved" && item.savedQuestionId);
    const members = section.examPaperId ? input.membersByPaper.get(section.examPaperId) ?? new Set() : new Set<string>();
    const savedOnPaper = saved.filter((item) => members.has(item.savedQuestionId!)).length;
    return {
      paperId: section.examPaperId,
      paperTitle: section.paperTitle ?? null,
      paperType: section.paperType ?? null,
      savedTotal: saved.length,
      savedOnPaper,
      missing: Math.max(0, saved.length - savedOnPaper),
      paperTotal: section.questionCount ?? members.size,
    };
  });

  // Shared mixed destination: count each saved question once against that paper.
  const sharedId = importSharesMixedPaper(
    input.sections.map((section) => ({ kind: section.kind, examPaperId: section.examPaperId })),
  )
    ? input.sections.find((section) => section.kind === "objective")?.examPaperId ?? null
    : null;

  if (sharedId) {
    const members = input.membersByPaper.get(sharedId) ?? new Set();
    const saved = input.items.filter((item) => item.reviewState === "saved" && item.savedQuestionId);
    const savedOnPaper = saved.filter((item) => members.has(item.savedQuestionId!)).length;
    return {
      overallMissing: Math.max(0, saved.length - savedOnPaper),
      overallSaved: saved.length,
      overallOnPaper: savedOnPaper,
      bySection,
    };
  }

  return {
    overallMissing: bySection.reduce((sum, row) => sum + row.missing, 0),
    overallSaved: bySection.reduce((sum, row) => sum + row.savedTotal, 0),
    overallOnPaper: bySection.reduce((sum, row) => sum + row.savedOnPaper, 0),
    bySection,
  };
}
