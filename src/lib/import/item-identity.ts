import type { ImportBatchItemRecord, ImportSectionRecord } from "./import-batch-supabase.ts";
import { displayNumberForItem } from "./import-extraction-repair.ts";

export type ImportReviewScope = "all" | "objective" | "theory";

export function itemSourceNumber(item: Pick<ImportBatchItemRecord, "sourceNumber" | "sequence" | "working">) {
  return displayNumberForItem(item);
}

/** Prefer the theory extraction section string (e.g. SECTION A — …). */
export function theorySourceSectionLabel(item: ImportBatchItemRecord): string | null {
  const raw = item.theory?.section?.trim() || item.theoryExtracted?.section?.trim() || "";
  if (!raw) return null;
  const match = /^SECTION\s+([A-Z0-9]+)\b/i.exec(raw);
  if (match) return `SECTION ${match[1].toUpperCase()}`;
  return raw;
}

/** Group key for theory items without a source section; never shown as a heading. */
export const UNSECTIONED_THEORY_KEY = "SECTION";

export function theorySectionKey(item: ImportBatchItemRecord): string {
  return theorySourceSectionLabel(item) ?? UNSECTIONED_THEORY_KEY;
}

/** Labels such as "Theory" or "Essay test" only repeat the item kind. */
const GENERIC_SECTION_LABEL = /^(?:theory|essay|objective|section)(?:\s+(?:questions?|test|section|paper))?$/i;

export function itemKindScope(item: ImportBatchItemRecord): Exclude<ImportReviewScope, "all"> {
  return item.itemKind === "theory" ? "theory" : "objective";
}

export function matchesReviewScope(item: ImportBatchItemRecord, scope: ImportReviewScope) {
  if (scope === "all") return true;
  return itemKindScope(item) === scope;
}

export function formatItemIdentity(
  item: ImportBatchItemRecord,
  t: (key: "itemIdentityObjective" | "itemIdentityTheory" | "itemIdentityTheoryPlain", values?: Record<string, string | number>) => string,
  sections: ImportSectionRecord[] = [],
) {
  const number = itemSourceNumber(item);
  if (item.itemKind === "theory") {
    const section = theorySourceSectionLabel(item);
    if (section) return t("itemIdentityTheory", { section, number });
    const batchSection = sections.find((row) => row.id === item.sectionId);
    const fallback = [batchSection?.sourceLabel, batchSection?.sourceTitle]
      .map((value) => value?.trim() ?? "")
      .find((value) => value && !GENERIC_SECTION_LABEL.test(value));
    if (fallback) return t("itemIdentityTheory", { section: fallback, number });
    return t("itemIdentityTheoryPlain", { number });
  }
  return t("itemIdentityObjective", { number });
}
