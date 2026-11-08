export function tutorActionCode(message: string) {
  if (message.includes("TUTOR_FORBIDDEN") || message.includes("42501")) return "forbidden";
  if (message.includes("TUTOR_APPROVED_EXISTS")) return "approved_exists";
  if (message.includes("TUTOR_IMMUTABLE")) return "immutable";
  if (message.includes("TUTOR_NOT_FOUND")) return "not_found";
  if (message.includes("TUTOR_BUSY")) return "busy";
  if (message.includes("TUTOR_HELD")) return "held";
  if (message.includes("TUTOR_STALE")) return "stale";
  if (message.includes("TUTOR_PROTECTED")) return "protected";
  if (message.includes("TUTOR_LINKED")) return "linked";
  if (message.includes("TUTOR_REVIEW")) return "review";
  if (message.includes("TUTOR_INCOMPLETE")) return "incomplete";
  if (message.includes("TUTOR_DUPLICATE")) return "duplicate";
  if (message.includes("TUTOR_INVALID")) return "invalid";
  if (message.includes("TUTOR_UNAVAILABLE")) return "unavailable";
  if (/does not exist|PGRST202/i.test(message)) return "unavailable";
  return "generic";
}
