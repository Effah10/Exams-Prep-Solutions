/** Pure helpers for imported theory reference answers shown in setup. */

export type TheoryReferenceReview = {
  suggestionId: string;
  partId: string | null;
  stableKey: string;
  approvalStatus: "approved" | "unapproved";
  plainText: string | null;
  /** True when content exists but the 069 extractor shape would miss it. */
  usesRootBlocks: boolean;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Mirror of theory_auto_suggestion_plain_text after migration 070. */
export function theorySuggestionPlainText(tree: unknown): string | null {
  const root = record(tree);
  if (!root) return null;
  const parts: string[] = [];

  const suggestion = record(root.suggestion);
  const nestedBlocks = Array.isArray(suggestion?.blocks) ? suggestion.blocks : null;
  const rootBlocks = Array.isArray(root.blocks) ? root.blocks : null;
  const blocks = nestedBlocks ?? rootBlocks ?? [];

  for (const block of blocks) {
    const row = record(block);
    const text = typeof row?.text === "string" ? row.text.trim() : "";
    if (text) parts.push(text);
  }

  if (Array.isArray(root.parts)) {
    for (const child of root.parts) {
      const nested = theorySuggestionPlainText(child);
      if (nested) parts.push(nested);
    }
  }

  if (!parts.length) return null;
  return parts.join("\n\n");
}

export function theoryReferenceUsesRootBlocks(tree: unknown): boolean {
  const root = record(tree);
  if (!root) return false;
  const suggestion = record(root.suggestion);
  const hasNested = Array.isArray(suggestion?.blocks);
  const hasRoot = Array.isArray(root.blocks);
  return hasRoot && !hasNested;
}

export function parseTheoryReferenceReview(raw: unknown): TheoryReferenceReview | null {
  const row = record(raw);
  if (!row || typeof row.id !== "string") return null;
  const status = row.approval_status === "approved" || row.approvalStatus === "approved" ? "approved" : "unapproved";
  const working = row.working_content ?? row.workingContent;
  const plainText = theorySuggestionPlainText(working);
  return {
    suggestionId: row.id,
    partId: typeof row.part_id === "string" ? row.part_id : typeof row.partId === "string" ? row.partId : null,
    stableKey: typeof row.stable_key === "string" ? row.stable_key : typeof row.stableKey === "string" ? row.stableKey : "",
    approvalStatus: status,
    plainText,
    usesRootBlocks: theoryReferenceUsesRootBlocks(working),
  };
}
