/**
 * Client helpers for the floating Ask AI Tutor control.
 * Question text stays in sessionStorage — never in the URL.
 */

import { studentRoutes } from "@/lib/constants/routes";
import type { TutorAnswerResult } from "@/lib/tutor/answer/types";
import { shouldHideStudentBottomNav } from "@/lib/student/navigation";

export const TUTOR_FAB_POSITION_KEY = "eps-ask-tutor-fab-pos";
export const TUTOR_HANDOFF_KEY = "eps-tutor-conversation-handoff";

export type TutorFabPosition = { left: number; top: number };

export type TutorConversationHandoff = {
  conversationId: string;
  operationId: string | null;
  subjectId: string;
  question: string;
  entries: { question: string; result: TutorAnswerResult }[];
  savedAt: string;
};

export function shouldShowAskTutorFab(pathname: string, tutorIncluded: boolean) {
  if (!tutorIncluded) return false;
  if (pathname.startsWith(studentRoutes.aiTutor) || pathname.startsWith("/dev/student-ai-tutor")) {
    return false;
  }
  // Hide during focused exam / mock / practice sessions (same chrome rule as the bottom nav).
  if (shouldHideStudentBottomNav(pathname)) return false;
  return true;
}

export function clampTutorFabPosition(
  position: TutorFabPosition,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): TutorFabPosition {
  const margin = 12;
  const maxLeft = Math.max(margin, viewport.width - size.width - margin);
  const maxTop = Math.max(margin, viewport.height - size.height - margin);
  return {
    left: Math.min(maxLeft, Math.max(margin, position.left)),
    top: Math.min(maxTop, Math.max(margin, position.top)),
  };
}

export function defaultTutorFabPosition(
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  bottomNavVisible: boolean,
): TutorFabPosition {
  const margin = 16;
  const bottomOffset = bottomNavVisible ? 72 : 24;
  return clampTutorFabPosition(
    {
      left: viewport.width - size.width - margin,
      top: viewport.height - size.height - bottomOffset,
    },
    size,
    viewport,
  );
}

export function readTutorFabPosition(): TutorFabPosition | null {
  try {
    const raw = window.localStorage.getItem(TUTOR_FAB_POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { left?: unknown; top?: unknown };
    if (typeof parsed.left !== "number" || typeof parsed.top !== "number") return null;
    if (!Number.isFinite(parsed.left) || !Number.isFinite(parsed.top)) return null;
    return { left: parsed.left, top: parsed.top };
  } catch {
    return null;
  }
}

export function writeTutorFabPosition(position: TutorFabPosition) {
  try {
    window.localStorage.setItem(TUTOR_FAB_POSITION_KEY, JSON.stringify(position));
  } catch {
    // Position memory is optional UX state.
  }
}

export function writeTutorConversationHandoff(handoff: TutorConversationHandoff) {
  try {
    window.sessionStorage.setItem(TUTOR_HANDOFF_KEY, JSON.stringify(handoff));
  } catch {
    // Handoff is best-effort; conversation id in the URL still opens the thread from the server.
  }
}

export function readTutorConversationHandoff(conversationId: string | null): TutorConversationHandoff | null {
  if (!conversationId) return null;
  try {
    const raw = window.sessionStorage.getItem(TUTOR_HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TutorConversationHandoff;
    if (!parsed || parsed.conversationId !== conversationId) return null;
    if (!Array.isArray(parsed.entries) || typeof parsed.question !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearTutorConversationHandoff() {
  try {
    window.sessionStorage.removeItem(TUTOR_HANDOFF_KEY);
  } catch {
    // ignore
  }
}

/** Stable client operation id so FAB double-submit / retry reuses one allowance unit. */
export function tutorFabOperationId(question: string, subjectId: string) {
  const key = `fab\n${subjectId}\n${question.trim()}`;
  try {
    const raw = window.sessionStorage.getItem("eps-tutor-fab-operation");
    if (raw) {
      const parsed = JSON.parse(raw) as { key?: string; id?: string };
      if (parsed.key === key && typeof parsed.id === "string") return parsed.id;
    }
    const id = crypto.randomUUID();
    window.sessionStorage.setItem("eps-tutor-fab-operation", JSON.stringify({ key, id }));
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

export function tutorConversationHref(conversationId: string) {
  return `${studentRoutes.aiTutor}?c=${encodeURIComponent(conversationId)}`;
}
