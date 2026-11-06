/**
 * Service-role conversation adapter for Stages C2.1–C2.2. Requires migrations 078–079.
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  TutorAnswerVersion,
  TutorConversation,
  TutorConversationStore,
  TutorConversationSummary,
  TutorConversationTurn,
} from "./conversation.ts";

function asConversation(value: unknown): TutorConversation | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.studentId !== "string") return null;
  return {
    id: row.id,
    studentId: row.studentId,
    title: typeof row.title === "string" ? row.title : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : new Date().toISOString(),
  };
}

function asSummary(value: unknown): TutorConversationSummary | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string") return null;
  return {
    id: row.id,
    title: typeof row.title === "string" ? row.title : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : new Date().toISOString(),
  };
}

function asTurn(value: unknown, studentId: string): TutorConversationTurn | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.conversationId !== "string") return null;
  if (row.role !== "user" && row.role !== "assistant") return null;
  if (typeof row.questionText !== "string" || typeof row.retrievalQuestion !== "string") return null;
  const citationIds = Array.isArray(row.citationIds)
    ? row.citationIds.filter((id): id is string => typeof id === "string")
    : [];
  return {
    id: row.id,
    conversationId: row.conversationId,
    studentId: typeof row.studentId === "string" ? row.studentId : studentId,
    role: row.role,
    questionText: row.questionText,
    retrievalQuestion: row.retrievalQuestion,
    subjectId: typeof row.subjectId === "string" ? row.subjectId : null,
    subjectSlug: null,
    subjectName: null,
    parentTurnId: typeof row.parentTurnId === "string" ? row.parentTurnId : null,
    runId: typeof row.runId === "string" ? row.runId : null,
    answerText: typeof row.answerText === "string" ? row.answerText : null,
    citationIds,
    result: null,
    seq: typeof row.seq === "number" ? row.seq : undefined,
    activeVersion: typeof row.activeVersion === "number" ? row.activeVersion : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
  };
}

function asVersion(value: unknown): TutorAnswerVersion | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.turnId !== "string") return null;
  if (typeof row.versionNumber !== "number" || typeof row.answerText !== "string") return null;
  const citationIds = Array.isArray(row.citationIds)
    ? row.citationIds.filter((id): id is string => typeof id === "string")
    : [];
  return {
    id: row.id,
    turnId: row.turnId,
    versionNumber: row.versionNumber,
    runId: typeof row.runId === "string" ? row.runId : null,
    answerText: row.answerText,
    citationIds,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
  };
}

function mapRpcError(message: string): Error {
  if (/TUTOR_FORBIDDEN/i.test(message)) return new Error("TUTOR_FORBIDDEN");
  if (/TUTOR_CONFLICT/i.test(message)) return new Error("TUTOR_CONFLICT");
  if (/TUTOR_STALE_PARENT/i.test(message)) return new Error("TUTOR_STALE_PARENT");
  if (/TUTOR_INVALID/i.test(message)) return new Error("TUTOR_INVALID");
  return new Error(message);
}

export function createSupabaseTutorConversationStore(admin: SupabaseClient): TutorConversationStore {
  return {
    async create(studentId) {
      const { data, error } = await admin.rpc("student_tutor_create_conversation", {
        p_student_id: studentId,
      });
      if (error) throw mapRpcError(error.message);
      const conversation = asConversation(data);
      if (!conversation) throw new Error("TUTOR_UNAVAILABLE");
      return conversation;
    },
    async getOwned(studentId, conversationId) {
      const { data, error } = await admin.rpc("student_tutor_get_conversation", {
        p_student_id: studentId,
        p_conversation_id: conversationId,
      });
      if (error) throw mapRpcError(error.message);
      return asConversation(data);
    },
    async listConversations(studentId, limit = 30) {
      const { data, error } = await admin.rpc("student_tutor_list_conversations", {
        p_student_id: studentId,
        p_limit: limit,
      });
      if (error) throw mapRpcError(error.message);
      const rows = data && typeof data === "object" ? (data as { conversations?: unknown }).conversations : null;
      if (!Array.isArray(rows)) return [];
      return rows.map(asSummary).filter((row): row is TutorConversationSummary => row != null);
    },
    async listTurns(studentId, conversationId, options) {
      const { data, error } = await admin.rpc("student_tutor_list_turns", {
        p_student_id: studentId,
        p_conversation_id: conversationId,
        p_limit: options?.limit ?? 16,
        p_before_seq: options?.beforeSeq ?? null,
      });
      if (error) throw mapRpcError(error.message);
      const payload = data && typeof data === "object" ? (data as { turns?: unknown; hasMore?: unknown }) : null;
      const turns = Array.isArray(payload?.turns) ? payload.turns : [];
      return {
        turns: turns
          .map((turn) => asTurn(turn, studentId))
          .filter((turn): turn is TutorConversationTurn => turn != null)
          .sort((left, right) => (left.seq ?? 0) - (right.seq ?? 0) || left.createdAt.localeCompare(right.createdAt)),
        hasMore: payload?.hasMore === true,
      };
    },
    async appendTurns(studentId, conversationId, turns) {
      const { data, error } = await admin.rpc("student_tutor_append_turns", {
        p_student_id: studentId,
        p_conversation_id: conversationId,
        p_turns: turns.map((turn) => ({
          id: turn.id,
          role: turn.role,
          questionText: turn.questionText,
          retrievalQuestion: turn.retrievalQuestion,
          subjectId: turn.subjectId,
          parentTurnId: turn.parentTurnId,
          runId: turn.runId,
          answerText: turn.answerText,
          citationIds: turn.citationIds,
        })),
      });
      if (error) throw mapRpcError(error.message);
      const saved = data && typeof data === "object" ? (data as { turns?: unknown }).turns : null;
      if (!Array.isArray(saved)) return [];
      return saved
        .map((turn) => asTurn(turn, studentId))
        .filter((turn): turn is TutorConversationTurn => turn != null);
    },
    async appendAnswerVersion(studentId, conversationId, input) {
      const { data, error } = await admin.rpc("student_tutor_append_answer_version", {
        p_student_id: studentId,
        p_conversation_id: conversationId,
        p_assistant_turn_id: input.assistantTurnId,
        p_version_id: input.versionId,
        p_run_id: input.runId,
        p_answer_text: input.answerText,
        p_citation_ids: input.citationIds,
      });
      if (error) throw mapRpcError(error.message);
      const version = asVersion(data);
      if (!version) throw new Error("TUTOR_UNAVAILABLE");
      return version;
    },
    async listAnswerVersions(studentId, assistantTurnId) {
      const { data, error } = await admin.rpc("student_tutor_list_answer_versions", {
        p_student_id: studentId,
        p_assistant_turn_id: assistantTurnId,
      });
      if (error) throw mapRpcError(error.message);
      const payload = data && typeof data === "object" ? (data as { versions?: unknown; activeVersion?: unknown }) : null;
      const versions = Array.isArray(payload?.versions)
        ? payload.versions.map(asVersion).filter((row): row is TutorAnswerVersion => row != null)
        : [];
      return {
        versions,
        activeVersion: typeof payload?.activeVersion === "number" ? payload.activeVersion : null,
      };
    },
    async setActiveAnswerVersion(studentId, assistantTurnId, versionNumber) {
      const { data, error } = await admin.rpc("student_tutor_set_active_answer_version", {
        p_student_id: studentId,
        p_assistant_turn_id: assistantTurnId,
        p_version_number: versionNumber,
      });
      if (error) throw mapRpcError(error.message);
      const row = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
      if (!row || typeof row.turnId !== "string" || typeof row.activeVersion !== "number") {
        throw new Error("TUTOR_UNAVAILABLE");
      }
      return {
        id: `${row.turnId}:${row.activeVersion}`,
        turnId: row.turnId,
        versionNumber: row.activeVersion,
        runId: typeof row.runId === "string" ? row.runId : null,
        answerText: typeof row.answerText === "string" ? row.answerText : "",
        citationIds: Array.isArray(row.citationIds)
          ? row.citationIds.filter((id): id is string => typeof id === "string")
          : [],
        createdAt: new Date().toISOString(),
        activeVersion: row.activeVersion,
      };
    },
    async branchConversation(studentId, sourceConversationId, beforeUserTurnId, newConversationId) {
      const { data, error } = await admin.rpc("student_tutor_branch_conversation", {
        p_student_id: studentId,
        p_source_conversation_id: sourceConversationId,
        p_before_user_turn_id: beforeUserTurnId,
        p_new_conversation_id: newConversationId,
      });
      if (error) throw mapRpcError(error.message);
      const conversation = asConversation(data);
      if (!conversation) throw new Error("TUTOR_UNAVAILABLE");
      return conversation;
    },
  };
}
