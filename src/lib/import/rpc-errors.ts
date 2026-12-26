export type RpcErrorLike = { code?: string | null; message?: string | null };

/**
 * Errors that mean "someone else changed or is changing this item; reload and retry by hand".
 * IMPORT_CONFLICT is raised as P0001 since migration 024 (40001 before it); 55P03 is a lock timeout (025).
 */
export function isImportConflictError(error: RpcErrorLike | null | undefined) {
  if (!error) return false;
  return Boolean(error.message?.includes("IMPORT_CONFLICT")) || error.code === "40001";
}

export type ImportSaveError =
  | "permission"
  | "invalid"
  | "conflict"
  | "saveFailed"
  | "answer"
  | "warnings"
  | "duplicate"
  | "paperRequired"
  | "locked"
  | "protected"
  | "paperLink"
  | "notApproved"
  | "scope"
  | "marks"
  | "duplicatePaper"
  | "possiblePaperMatch"
  | "mixedCapacity"
  | "sessionRequired"
  | "notFound"
  | "storageFailed"
  | "busy";

/** Maps a database exception to a specific recoverable message. Unknown failures stay saveFailed. */
export function importSaveError(error: RpcErrorLike | null | undefined): ImportSaveError {
  const message = error?.message ?? "";
  if (error?.code === "55P03") return "busy";
  if (isImportConflictError(error)) return "conflict";
  if (message.includes("IMPORT_ANSWER_NOT_CONFIRMED")) return "answer";
  if (message.includes("IMPORT_OPTIONS_AMBIGUOUS") || message.includes("IMPORT_INVALID_PAYLOAD")) return "invalid";
  if (message.includes("IMPORT_WARNINGS_UNACKNOWLEDGED") || message.includes("IMPORT_BLOCKING_WARNINGS")) return "warnings";
  if (
    message.includes("IMPORT_DUPLICATE_DECISION_REQUIRED")
    || message.includes("IMPORT_LINK_TARGET")
    || message.includes("IMPORT_LINK_CONTENT_MISMATCH")
  ) {
    return "duplicate";
  }
  if (message.includes("IMPORT_PAPER_REQUIRED")) return "paperRequired";
  if (message.includes("IMPORT_PAPER_LINK_CONFLICT")) return "paperLink";
  if (message.includes("IMPORT_MIXED_CAPACITY")) return "mixedCapacity";
  if (message.includes("IMPORT_ITEM_LOCKED")) return "locked";
  if (message.includes("IMPORT_QUESTION_PROTECTED")) return "protected";
  if (message.includes("ADMIN_PERMISSION_DENIED")) return "permission";
  if (message.includes("THEORY_ITEM_NOT_APPROVED")) return "notApproved";
  if (message.includes("THEORY_SCOPE_UNRESOLVED") || message.includes("THEORY_SCOPE_STILL_PRESENT") || message.includes("THEORY_SCOPE_UNCHANGED")) return "scope";
  if (message.includes("THEORY_RESET_SAVED")) return "locked";
  if (message.includes("PAPER_IDENTITY_DUPLICATE")) return "duplicatePaper";
  if (message.includes("PAPER_SESSION_REQUIRED")) return "sessionRequired";
  if (message.includes("THEORY_RUBRIC_MARKS_REQUIRED") || message.includes("THEORY_MARKS_INVALID")) return "marks";
  if (message.includes("PAPER_DUPLICATE")) return "duplicatePaper";
  if (message.includes("IMPORT_ITEM_NOT_FOUND") || message.includes("IMPORT_WARNING_NOT_RESOLVABLE")) return "invalid";
  if (
    message.includes("IMPORT_ASSET_INVALID") ||
    message.includes("IMPORT_ASSET_UNAUTHORIZED") ||
    message.includes("IMPORT_ASSET_MISSING") ||
    message.includes("IMPORT_ASSET_MIME")
  ) {
    return "invalid";
  }
  return "saveFailed";
}
