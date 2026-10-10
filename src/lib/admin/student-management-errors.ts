export type StudentManagementError =
  | "forbidden"
  | "invalid"
  | "phone"
  | "school"
  | "not_found"
  | "still_active"
  | "confirmation"
  | "has_history"
  | "blocked"
  | "deletion_pending"
  | "audit_pending"
  | "failed";

// Only the named history exception is learning history. A foreign-key
// failure, including 23503, stays failed so its original text can be shown.
// STUDENT_DELETE_BLOCKED is the shared-record refusal, not a guessed Auth cause.
export function mapStudentManagementError(error: { code?: string | null; message: string }): StudentManagementError {
  const m = error.message;
  if (error.code === "42501" || m.includes("ADMIN_FORBIDDEN")) return "forbidden";
  if (error.code === "P0002" || m.includes("ADMIN_STUDENT_NOT_FOUND")) return "not_found";
  if (m.includes("STUDENT_DELETE_ACTIVE")) return "still_active";
  if (m.includes("STUDENT_DELETE_CONFIRMATION")) return "confirmation";
  if (m.includes("STUDENT_DELETE_HAS_HISTORY")) return "has_history";
  if (m.includes("STUDENT_DELETE_BLOCKED")) return "blocked";
  if (m.includes("STUDENT_DELETE_PENDING")) return "deletion_pending";
  if (m.includes("STUDENT_DELETE_AUDIT")) return "audit_pending";
  if (error.code === "22023" || m.includes("ADMIN_BAD_REQUEST")) return "invalid";
  return "failed";
}
