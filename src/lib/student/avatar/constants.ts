export const STUDENT_AVATAR_BUCKET = "student-avatars";
export const STUDENT_AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const STUDENT_AVATAR_MAX_DECODED_EDGE = 4096;
export const STUDENT_AVATAR_OUTPUT_EDGE = 512;
export const STUDENT_AVATAR_SIGNED_TTL_SECONDS = 60 * 60;

const AVATAR_PATH_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp$/i;

export function isOwnedAvatarPath(userId: string, path: string | null | undefined): boolean {
  if (!path) {
    return false;
  }
  const match = AVATAR_PATH_RE.exec(path);
  return Boolean(match && match[1].toLowerCase() === userId.toLowerCase());
}

export function buildAvatarObjectPath(userId: string, objectId: string) {
  return `${userId}/${objectId}.webp`;
}

/** True when PostgREST/Postgres indicates profiles.avatar_path is not deployed yet. */
export function isAvatarSchemaMissingError(error: {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
} | null | undefined): boolean {
  if (!error) {
    return false;
  }
  if (error.code === "42703" || error.code === "PGRST204") {
    return true;
  }
  const haystack = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`;
  return /avatar_path/i.test(haystack) && /does not exist|Could not find|schema cache/i.test(haystack);
}
