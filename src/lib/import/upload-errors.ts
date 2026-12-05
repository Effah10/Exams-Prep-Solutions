/** Maps an upload exception to a safe admin-facing code. The raw message stays in server logs. */
export function classifyImportUploadFailure(
  error: unknown,
): "file_too_large" | "theoryStorageUnavailable" | "theoryStructureInvalid" | "uploadFailed" | "storageFailed" {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (message === "file_too_large" || /maximum allowed size|payload too large|exceeded the maximum/i.test(message)) {
    return "file_too_large";
  }
  if (/admin_stage_theory_import|schema cache|could not find the function/i.test(message)) {
    return "theoryStorageUnavailable";
  }
  if (
    message === "THEORY_INVALID_TREE"
    || message === "THEORY_TREE_TOO_DEEP"
    || message === "THEORY_MARKS_INVALID"
    || message === "theory_section_required"
    || message === "theory_empty_prompt"
    || message.startsWith("theory_label:")
    || /THEORY_INVALID_TREE|THEORY_TREE_TOO_DEEP|THEORY_MARKS_INVALID/i.test(message)
  ) {
    return "theoryStructureInvalid";
  }
  if (
    message === "import_items_create_failed"
    || message === "import_batch_update_failed"
    || message === "objective_section_missing"
  ) {
    return "uploadFailed";
  }
  // RLS / network / bucket errors from private storage stay storageFailed.
  if (
    /row-level security|storage|bucket|not found|jwt|network|fetch failed|ECONNREFUSED|ENOTFOUND/i.test(message)
  ) {
    return "storageFailed";
  }
  // Unknown staging/batch failures are upload failures — never pretend storage failed.
  return "uploadFailed";
}

export function importFailureRejectionCode(code: ReturnType<typeof classifyImportUploadFailure>) {
  if (code === "file_too_large") return "file_too_large";
  if (code === "theoryStorageUnavailable") return "theory_storage_unavailable";
  if (code === "theoryStructureInvalid") return "theory_structure_invalid";
  if (code === "uploadFailed") return "upload_failed";
  return "storage_failed";
}

export type ImportFailureStage = "storage" | "parse" | "batch" | "stage" | "review";

export function describeImportFailureStage(stage: ImportFailureStage | undefined) {
  if (stage === "storage") return "while uploading to private storage";
  if (stage === "parse") return "while reading the document";
  if (stage === "batch") return "while creating the import batch";
  if (stage === "stage") return "while opening the document for review";
  if (stage === "review") return "while opening Review";
  return "during import";
}
