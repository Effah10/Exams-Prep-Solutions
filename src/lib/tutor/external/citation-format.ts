/** Client-safe citation labels (no Node/PDF imports). */

/** Format page list for UI: "Page 17" / "Pages 12 and 32". */
export function formatCitationPagesLabel(pages: readonly number[] | undefined): string | null {
  if (!pages || pages.length === 0) return null;
  const unique = [...new Set(pages.filter((page) => Number.isInteger(page) && page > 0))].sort((a, b) => a - b);
  if (unique.length === 0) return null;
  if (unique.length === 1) return `Page ${unique[0]}`;
  if (unique.length === 2) return `Pages ${unique[0]} and ${unique[1]}`;
  return `Pages ${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
}
