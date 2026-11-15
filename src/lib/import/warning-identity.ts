/** Stable identity for a warning instance when the same code can appear more than once. */
export function warningInstanceKey(
  warning: { code: string; message?: string; paragraphs?: number[] | null },
  index: number,
  scope = "",
): string {
  const paragraphs = Array.isArray(warning.paragraphs) ? warning.paragraphs.filter((value) => Number.isFinite(value)) : [];
  if (!paragraphs.length && warning.message) {
    const match = /paragraph\s+(\d+)/i.exec(warning.message);
    if (match) paragraphs.push(Number(match[1]));
  }
  const location = paragraphs.length ? `p${paragraphs.join("-")}` : `i${index}`;
  const parts = [scope, warning.code, location].filter(Boolean);
  return parts.join(":");
}
