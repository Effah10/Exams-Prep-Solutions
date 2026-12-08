/** Stable identity for a warning instance when the same code can appear more than once. */
export function warningInstanceKey(
  warning: { code: string; message?: string; paragraphs?: number[] | null },
  index: number,
  scope = "",
): string {
  const paragraphs = warningParagraphs(warning);
  const location = paragraphs.length ? `p${paragraphs.join("-")}` : `i${index}`;
  const parts = [scope, warning.code, location].filter(Boolean);
  return parts.join(":");
}

/** Paragraph numbers carried on a warning, including those only mentioned in the message. */
export function warningParagraphs(warning: { message?: string; paragraphs?: number[] | null }) {
  const paragraphs = Array.isArray(warning.paragraphs) ? warning.paragraphs.filter((value) => Number.isFinite(value)) : [];
  if (!paragraphs.length && warning.message) {
    const match = /paragraph\s+(\d+)/i.exec(warning.message);
    if (match) paragraphs.push(Number(match[1]));
  }
  return paragraphs;
}

/** Resolution token for a single unsupported paragraph (or the bare code when no paragraph is known). */
export function unsupportedContentResolutionKey(paragraph?: number | null) {
  return paragraph == null || !Number.isFinite(paragraph) ? "unsupported_content" : `unsupported_content:${paragraph}`;
}

/** Staff chose “Add later” — review may continue, but publication still requires the figure or a blank resolve. */
export function unsupportedContentLaterKey(paragraph?: number | null) {
  return paragraph == null || !Number.isFinite(paragraph) ? "unsupported_later" : `unsupported_later:${paragraph}`;
}

/** True when this paragraph was deferred with Add later (still blocks publish). */
export function isUnsupportedContentDeferred(
  warning: { code: string; message?: string; paragraphs?: number[] | null },
  resolvedWarnings: readonly string[],
) {
  if (warning.code !== "unsupported_content") return false;
  if (isImportWarningResolved(warning, resolvedWarnings)) return false;
  const deferred = new Set(resolvedWarnings);
  const paragraphs = warningParagraphs(warning);
  if (!paragraphs.length) return deferred.has(unsupportedContentLaterKey());
  return paragraphs.every((paragraph) => deferred.has(unsupportedContentLaterKey(paragraph)));
}

/**
 * True when staff resolved this warning instance.
 * Unsupported content can be cleared per paragraph without clearing siblings.
 */
export function isImportWarningResolved(
  warning: { code: string; message?: string; paragraphs?: number[] | null },
  resolvedWarnings: readonly string[],
) {
  const resolved = new Set(resolvedWarnings);
  if (resolved.has(warning.code)) return true;
  if (warning.code !== "unsupported_content") return false;
  const paragraphs = warningParagraphs(warning);
  if (!paragraphs.length) return false;
  return paragraphs.every((paragraph) => resolved.has(unsupportedContentResolutionKey(paragraph)));
}
