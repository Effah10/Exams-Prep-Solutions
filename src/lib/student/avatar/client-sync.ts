/** Client-side avatar refresh without full branded loaders. */

export const STUDENT_AVATAR_CHANGE_EVENT = "eps-student-avatar-change";

export type StudentAvatarChangeDetail = {
  /** Cache-busted display URL, or null after removal. */
  url: string | null;
};

export function notifyStudentAvatarChanged(url: string | null) {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<StudentAvatarChangeDetail>(STUDENT_AVATAR_CHANGE_EVENT, {
      detail: { url },
    }),
  );
}

export function bustStudentAvatarUrl(baseUrl: string | null | undefined) {
  if (!baseUrl) {
    return null;
  }
  const sep = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${sep}v=${Date.now()}`;
}
