"use server";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { TutorAnswerErrorCode, TutorAnswerResult } from "@/lib/tutor/answer/types";
import {
  filterTutorRoutableSubjects,
  isTutorAutoSubjectSelection,
  type TutorRoutableSubject,
} from "@/lib/tutor/answer/subject-route";
import { decideStudentTutorAccess, type StudentTutorBlock } from "@/lib/tutor/student/access";
import type { TutorAllowanceStatus, TutorConversationSummary } from "@/lib/tutor/student/conversation";
import {
  branchStudentTutorConversation,
  listStudentTutorConversations,
  loadStudentTutorAllowanceStatus,
  loadStudentTutorConversation,
  runStudentTutorAsk,
  setStudentTutorActiveAnswerVersion,
  type StudentTutorConversationEntry,
} from "@/lib/tutor/student/server";

export type StudentTutorActionResult =
  | { status: "ok"; result: TutorAnswerResult; operationId: string | null }
  | { status: "error"; code: TutorAnswerErrorCode | StudentTutorBlock; operationId: string | null };

export type StudentTutorLoadConversationResult =
  | {
      status: "ok";
      conversationId: string;
      title: string | null;
      entries: StudentTutorConversationEntry[];
      hasMore: boolean;
      oldestSeq: number | null;
    }
  | { status: "error"; code: TutorAnswerErrorCode | StudentTutorBlock | "not_found" };

export type StudentTutorListConversationsResult =
  | { status: "ok"; conversations: TutorConversationSummary[] }
  | { status: "error"; code: TutorAnswerErrorCode | StudentTutorBlock };

export type StudentTutorAllowanceResult =
  | { status: "ok"; allowance: TutorAllowanceStatus | null }
  | { status: "error"; code: TutorAnswerErrorCode | StudentTutorBlock };

export type StudentTutorBranchResult =
  | { status: "ok"; conversationId: string; title: string | null; tipTurnId: string | null }
  | { status: "error"; code: TutorAnswerErrorCode | StudentTutorBlock };

export type StudentTutorSetVersionResult =
  | { status: "ok"; entry: StudentTutorConversationEntry }
  | { status: "error"; code: TutorAnswerErrorCode | StudentTutorBlock | "not_found" };

const SUBJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function loadPermittedSubjects(
  client: Awaited<ReturnType<typeof createSupabaseServerClient>>,
): Promise<TutorRoutableSubject[]> {
  const listed = await client.from("subjects").select("id, name, slug").eq("is_active", true).order("display_order");
  if (listed.error || !Array.isArray(listed.data)) return [];
  const rows: TutorRoutableSubject[] = [];
  for (const row of listed.data) {
    const item = row as { id?: unknown; name?: unknown; slug?: unknown };
    if (typeof item.id !== "string" || typeof item.name !== "string" || typeof item.slug !== "string") continue;
    rows.push({ id: item.id, name: item.name, slug: item.slug });
  }
  return filterTutorRoutableSubjects(rows);
}

async function studentAccess(profile: { id: string; isActive: boolean; countryCode: string | null }) {
  const client = await createSupabaseServerClient();
  const entitlement = await client.rpc("student_has_active_entitlement");
  const access = decideStudentTutorAccess({
    env: process.env,
    studentId: profile.id,
    isActive: profile.isActive,
    entitled: entitlement.error == null && entitlement.data === true,
    countryCode: profile.countryCode ?? "",
  });
  return { client, access };
}

export async function askStudentTutorAction(input: unknown): Promise<StudentTutorActionResult> {
  const { profile } = await requireStudent();
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const operationId = typeof body.operationId === "string" ? body.operationId.trim() : "";
  const rawSubjectId = typeof body.subjectId === "string" ? body.subjectId.trim() : "";
  const question = typeof body.question === "string" ? body.question : "";
  const conversationId =
    typeof body.conversationId === "string" && SUBJECT_ID.test(body.conversationId.trim())
      ? body.conversationId.trim()
      : null;
  const parentTurnId =
    typeof body.parentTurnId === "string" && SUBJECT_ID.test(body.parentTurnId.trim())
      ? body.parentTurnId.trim()
      : null;
  const regenerateAssistantTurnId =
    typeof body.regenerateAssistantTurnId === "string" && SUBJECT_ID.test(body.regenerateAssistantTurnId.trim())
      ? body.regenerateAssistantTurnId.trim()
      : null;
  const auto = isTutorAutoSubjectSelection(rawSubjectId);
  const { client, access } = await studentAccess(profile);
  if (!access.ok) return { status: "error", code: access.reason, operationId: operationId || null };
  if (!SUBJECT_ID.test(operationId)) {
    return { status: "error", code: "invalid_scope", operationId: operationId || null };
  }
  if (!regenerateAssistantTurnId && !auto && !SUBJECT_ID.test(rawSubjectId)) {
    return { status: "error", code: "invalid_scope", operationId };
  }

  const permitted = await loadPermittedSubjects(client);
  if (permitted.length === 0) {
    return { status: "error", code: "invalid_scope", operationId };
  }
  if (!regenerateAssistantTurnId && !auto && !permitted.some((subject) => subject.id === rawSubjectId)) {
    return { status: "error", code: "invalid_scope", operationId };
  }
  if (regenerateAssistantTurnId && !conversationId) {
    return { status: "error", code: "invalid_scope", operationId };
  }

  const asked = await runStudentTutorAsk({
    studentId: profile.id,
    mode: access.mode,
    request: {
      ...access.scope,
      // Auto mode starts without a subject; askStudentTutor resolves before retrieval.
      subjectId: auto || regenerateAssistantTurnId ? "" : rawSubjectId,
      question: regenerateAssistantTurnId ? "" : question,
      operationId,
    },
    subjects: permitted,
    subjectMode: auto || regenerateAssistantTurnId ? "auto" : "manual",
    // Conversation history is loaded server-side by ownership. Client history is ignored.
    conversationId,
    parentTurnId,
    regenerateAssistantTurnId,
  });
  if (!asked.ok) return { status: "error", code: asked.error, operationId: asked.operationId };
  return { status: "ok", result: asked.result, operationId: asked.operationId };
}

/** Ownership-checked conversation restore for /student/ai-tutor?c=… */
export async function loadStudentTutorConversationAction(
  conversationId: unknown,
  options?: { beforeSeq?: unknown },
): Promise<StudentTutorLoadConversationResult> {
  const { profile } = await requireStudent();
  const id = typeof conversationId === "string" ? conversationId.trim() : "";
  if (!SUBJECT_ID.test(id)) return { status: "error", code: "invalid_scope" };
  const beforeSeq =
    typeof options?.beforeSeq === "number" && Number.isInteger(options.beforeSeq) && options.beforeSeq > 0
      ? options.beforeSeq
      : null;
  const { client, access } = await studentAccess(profile);
  if (!access.ok) return { status: "error", code: access.reason };
  const subjects = await loadPermittedSubjects(client);
  try {
    const loaded = await loadStudentTutorConversation({
      studentId: profile.id,
      conversationId: id,
      mode: access.mode,
      scope: access.scope,
      subjects,
      beforeSeq,
    });
    if (!loaded) return { status: "error", code: "not_found" };
    return {
      status: "ok",
      conversationId: loaded.conversationId,
      title: loaded.title,
      entries: loaded.entries,
      hasMore: loaded.hasMore,
      oldestSeq: loaded.oldestSeq,
    };
  } catch {
    return { status: "error", code: "unavailable" };
  }
}

/** Recent chats panel — ownership verified; does not consume allowance. */
export async function listStudentTutorConversationsAction(): Promise<StudentTutorListConversationsResult> {
  const { profile } = await requireStudent();
  const { access } = await studentAccess(profile);
  if (!access.ok) return { status: "error", code: access.reason };
  try {
    const conversations = await listStudentTutorConversations({ studentId: profile.id });
    return { status: "ok", conversations };
  } catch {
    return { status: "error", code: "unavailable" };
  }
}

/** Compact allowance indicator. Null remaining/resetsAt when the backend cannot provide them. */
export async function loadStudentTutorAllowanceAction(): Promise<StudentTutorAllowanceResult> {
  const { profile } = await requireStudent();
  const { access } = await studentAccess(profile);
  if (!access.ok) return { status: "error", code: access.reason };
  try {
    const allowance = await loadStudentTutorAllowanceStatus(profile.id);
    return { status: "ok", allowance };
  } catch {
    return { status: "error", code: "unavailable" };
  }
}

/**
 * Edit question: branch into a new conversation preserving earlier context.
 * Does not consume allowance; the subsequent ask does.
 */
export async function branchStudentTutorConversationAction(input: unknown): Promise<StudentTutorBranchResult> {
  const { profile } = await requireStudent();
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const sourceConversationId =
    typeof body.sourceConversationId === "string" ? body.sourceConversationId.trim() : "";
  const beforeUserTurnId = typeof body.beforeUserTurnId === "string" ? body.beforeUserTurnId.trim() : "";
  const newConversationId =
    typeof body.newConversationId === "string" ? body.newConversationId.trim() : crypto.randomUUID();
  if (
    !SUBJECT_ID.test(sourceConversationId) ||
    !SUBJECT_ID.test(beforeUserTurnId) ||
    !SUBJECT_ID.test(newConversationId)
  ) {
    return { status: "error", code: "invalid_scope" };
  }
  const { access } = await studentAccess(profile);
  if (!access.ok) return { status: "error", code: access.reason };
  try {
    const branched = await branchStudentTutorConversation({
      studentId: profile.id,
      sourceConversationId,
      beforeUserTurnId,
      newConversationId,
    });
    if (!branched) return { status: "error", code: "unavailable" };
    return {
      status: "ok",
      conversationId: branched.conversationId,
      title: branched.title,
      tipTurnId: branched.tipTurnId,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("TUTOR_FORBIDDEN")) return { status: "error", code: "forbidden" };
    if (message.includes("TUTOR_INVALID")) return { status: "error", code: "invalid_scope" };
    return { status: "error", code: "unavailable" };
  }
}

/** Switch answer version without consuming an ask. */
export async function setStudentTutorActiveAnswerVersionAction(
  input: unknown,
): Promise<StudentTutorSetVersionResult> {
  const { profile } = await requireStudent();
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const conversationId = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  const assistantTurnId = typeof body.assistantTurnId === "string" ? body.assistantTurnId.trim() : "";
  const versionNumber = typeof body.versionNumber === "number" ? body.versionNumber : Number.NaN;
  if (!SUBJECT_ID.test(conversationId) || !SUBJECT_ID.test(assistantTurnId) || !Number.isInteger(versionNumber) || versionNumber < 1) {
    return { status: "error", code: "invalid_scope" };
  }
  const { client, access } = await studentAccess(profile);
  if (!access.ok) return { status: "error", code: access.reason };
  const subjects = await loadPermittedSubjects(client);
  try {
    const entry = await setStudentTutorActiveAnswerVersion({
      studentId: profile.id,
      conversationId,
      assistantTurnId,
      versionNumber,
      mode: access.mode,
      scope: access.scope,
      subjects,
    });
    if (!entry) return { status: "error", code: "not_found" };
    return { status: "ok", entry };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("TUTOR_FORBIDDEN")) return { status: "error", code: "forbidden" };
    if (message.includes("TUTOR_INVALID")) return { status: "error", code: "invalid_scope" };
    return { status: "error", code: "unavailable" };
  }
}
