export type RpcErrorLike = { code?: string | null; message?: string | null };

/**
 * Errors that mean "someone else changed or is changing this item; reload and retry by hand".
 * IMPORT_CONFLICT is raised as P0001 since migration 024 (40001 before it); 55P03 is a lock timeout (025).
 */
export function isImportConflictError(error: RpcErrorLike | null | undefined) {
  if (!error) return false;
  return Boolean(error.message?.includes("IMPORT_CONFLICT")) || error.code === "40001" || error.code === "55P03";
}
