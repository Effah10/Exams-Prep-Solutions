/**
 * Display helpers for the student shell. Pure functions — safe for client and server.
 */

export function studentFirstName(fullName: string | null | undefined, fallback = "Student") {
  const trimmed = fullName?.trim() ?? "";
  if (!trimmed) {
    return fallback;
  }

  return trimmed.split(/\s+/)[0] ?? fallback;
}

export function studentInitials(fullName: string | null | undefined, fallback = "ST") {
  const parts = (fullName?.trim() ?? "").split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return fallback;
  }

  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }

  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
}
