/** Maps an upload exception to a safe admin-facing code. The raw message stays in server logs. */
export function classifyImportUploadFailure(error: unknown): "file_too_large" | "theoryStorageUnavailable" | "uploadFailed" | "storageFailed" {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (message === "file_too_large" || /maximum allowed size|payload too large|exceeded the maximum/i.test(message)) return "file_too_large";
  if (/admin_stage_theory_import|schema cache|could not find the function/i.test(message)) return "theoryStorageUnavailable";
  if (
    message === "import_items_create_failed"
    || message === "import_batch_update_failed"
    || message === "objective_section_missing"
    || message === "theory_empty_prompt"
    || message.startsWith("theory_label:")
  ) return "uploadFailed";
  return "storageFailed";
}

export function importFailureRejectionCode(code: ReturnType<typeof classifyImportUploadFailure>) {
  if (code === "file_too_large") return "file_too_large";
  if (code === "theoryStorageUnavailable") return "theory_storage_unavailable";
  if (code === "uploadFailed") return "upload_failed";
  return "storage_failed";
}
