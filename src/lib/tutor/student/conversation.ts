/**
 * Stage C2.1 conversation helpers. Prior AI answers are prompt context only —
 * never teaching evidence and never a citation source.
 */

import { createHash } from "node:crypto";

import type { TutorAnswerResult } from "../answer/types.ts";
import type { TutorRoutableSubject } from "../answer/subject-route.ts";
export { TUTOR_FOLLOW_UP_SHORTCUTS } from "./follow-up-shortcuts.ts";

/** Max prior turns (user+assistant pairs count as two) loaded into the model prompt. */
export const TUTOR_CONVERSATION_CONTEXT_TURN_LIMIT = 8;

/** Max characters of a prior answer kept in the prompt. */
export const TUTOR_CONVERSATION_PRIOR_ANSWER_CHARS = 600;

export type TutorConversationTurnRole = "user" | "assistant";

export type TutorConversationTurn = {
  id: string;
  conversationId: string;
  studentId: string;
  role: TutorConversationTurnRole;
  /** Student wording for this turn (follow-up text for user turns). */
  questionText: string;
  /**
   * Question used for retrieval after short follow-up resolution.
   * Equals questionText for root asks and explicit topic changes.
   */
  retrievalQuestion: string;
  subjectId: string | null;
  subjectSlug: string | null;
  subjectName: string | null;
  parentTurnId: string | null;
  runId: string | null;
  answerText: string | null;
  /** Citation section ids belonging only to this assistant turn. */
  citationIds: string[];
  result: TutorAnswerResult | null;
  /** Monotonic conversation sequence when persisted; omitted in pure memory drafts. */
  seq?: number;
  /** Active regenerated answer version for assistant turns (Stage C2.2). */
  activeVersion?: number | null;
  createdAt: string;
};

export type TutorConversation = {
  id: string;
  studentId: string;
  /** First-question title; null until the first user turn is saved. */
  title: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TutorConversationSummary = {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TutorAnswerVersion = {
  id: string;
  turnId: string;
  versionNumber: number;
  runId: string | null;
  answerText: string;
  citationIds: string[];
  createdAt: string;
};

export type TutorAllowanceStatus = {
  available: boolean;
  reason: "not_entitled" | "limit" | null;
  limit: number | null;
  used: number | null;
  remaining: number | null;
  resetsAt: string | null;
};

export type TutorConversationContextTurn = {
  role: TutorConversationTurnRole;
  questionText: string;
  retrievalQuestion: string;
  answerText: string | null;
  subjectName: string | null;
};

const SHORT_FOLLOW_UP_PATTERNS: RegExp[] = [
  /^(why\??|why\s+did\s+you\b.*|why\s+was\b.*)$/i,
  /^(explain\s+more\s+simply|simpler(\s+please)?|make\s+it\s+simpler)$/i,
  /^(show\s+(me\s+)?another\s+example|give\s+(me\s+)?another\s+example|another\s+example)$/i,
  /^(explain\s+the\s+last\s+step|last\s+step|why\s+that\s+step\??)$/i,
  /^(explain\s+more|more\s+detail|go\s+deeper|continue)$/i,
  /^(what\s+does\s+that\s+mean\??|can\s+you\s+clarify\??|clarify)$/i,
];

/** True when the student message depends on the previous turn rather than starting a new topic. */
export function isShortTutorFollowUp(question: string): boolean {
  const trimmed = question.trim().replace(/\s+/g, " ");
  if (!trimmed || trimmed.length > 120) return false;
  if (SHORT_FOLLOW_UP_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  // Very short interrogatives that clearly refer back.
  if (/^(why|how|and\s+then)\b/i.test(trimmed) && trimmed.split(" ").length <= 12) return true;
  return false;
}

export function resolveTutorFollowUpRetrievalQuestion(input: {
  question: string;
  parentUserQuestion: string | null;
}): { retrievalQuestion: string; shortFollowUp: boolean } {
  const question = input.question.trim();
  const parent = input.parentUserQuestion?.trim() || null;
  if (parent && isShortTutorFollowUp(question)) {
    return { retrievalQuestion: parent, shortFollowUp: true };
  }
  return { retrievalQuestion: question, shortFollowUp: false };
}

/**
 * Replay / same-day identity material. Conversation and parent turn keep identical
 * follow-up wording from colliding across threads.
 */
export function tutorConversationQuestionHashMaterial(input: {
  question: string;
  conversationId: string | null;
  parentTurnId: string | null;
  examPolicyPrefix?: string | null;
}): string {
  const base = `${input.examPolicyPrefix ?? ""}${input.question.toLocaleLowerCase("en")}`;
  const conversationId = input.conversationId?.trim() || "";
  const parentTurnId = input.parentTurnId?.trim() || "";
  if (!conversationId && !parentTurnId) return base;
  return `c2.1:${conversationId}:${parentTurnId}:${base}`;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Stable turn ids for one provider operation. Retries after a lost append response
 * reuse the same ids so the database can return the existing rows without duplicates.
 */
export function tutorTurnIdsForOperation(operationId: string): {
  userTurnId: string;
  assistantTurnId: string;
} {
  const seed = operationId.trim();
  return {
    userTurnId: deterministicUuidFromSeed(`${seed}:user`),
    assistantTurnId: deterministicUuidFromSeed(`${seed}:assistant`),
  };
}

/** Stable answer-version id so regenerate retries reuse one allowance unit. */
export function tutorAnswerVersionIdForOperation(operationId: string): string {
  return deterministicUuidFromSeed(`${operationId.trim()}:answer-version`);
}

/**
 * Regeneration identity material. Distinct from the original ask so retries of a
 * regenerate do not collide with the first answer's run row.
 */
export function tutorRegenerateQuestionHashMaterial(input: {
  question: string;
  conversationId: string;
  assistantTurnId: string;
}): string {
  return `c2.2-regen:${input.conversationId}:${input.assistantTurnId}:${input.question.toLocaleLowerCase("en")}`;
}

function deterministicUuidFromSeed(seed: string): string {
  const bytes = createHash("sha256").update(seed, "utf8").digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function boundTutorConversationContext(
  turns: readonly TutorConversationTurn[],
  limit = TUTOR_CONVERSATION_CONTEXT_TURN_LIMIT,
): TutorConversationContextTurn[] {
  const slice = turns.slice(-Math.max(1, limit));
  return slice.map((turn) => ({
    role: turn.role,
    questionText: turn.questionText,
    retrievalQuestion: turn.retrievalQuestion,
    answerText:
      turn.role === "assistant" && turn.answerText
        ? turn.answerText.slice(0, TUTOR_CONVERSATION_PRIOR_ANSWER_CHARS)
        : null,
    subjectName: turn.subjectName,
  }));
}

export function formatTutorConversationContextForPrompt(
  turns: readonly TutorConversationContextTurn[],
): { priorTurns: { role: string; text: string }[] } | null {
  if (turns.length === 0) return null;
  const priorTurns: { role: string; text: string }[] = [];
  for (const turn of turns) {
    if (turn.role === "user") {
      priorTurns.push({ role: "student", text: turn.questionText });
      continue;
    }
    if (turn.answerText) {
      priorTurns.push({
        role: "tutor",
        text: turn.subjectName ? `[${turn.subjectName}] ${turn.answerText}` : turn.answerText,
      });
    }
  }
  return priorTurns.length > 0 ? { priorTurns } : null;
}

export function pickParentSubjectForFollowUp(input: {
  shortFollowUp: boolean;
  parentSubject: TutorRoutableSubject | null;
  selectionIsAuto: boolean;
}): TutorRoutableSubject | null {
  if (!input.shortFollowUp || !input.parentSubject) return null;
  // Short follow-ups keep the prior resolved subject unless the student manually overrides.
  if (input.selectionIsAuto) return input.parentSubject;
  return null;
}

export type TutorConversationStore = {
  create(studentId: string): Promise<TutorConversation>;
  getOwned(studentId: string, conversationId: string): Promise<TutorConversation | null>;
  listConversations?(studentId: string, limit?: number): Promise<TutorConversationSummary[]>;
  listTurns(
    studentId: string,
    conversationId: string,
    options?: { limit?: number; beforeSeq?: number | null },
  ): Promise<{ turns: TutorConversationTurn[]; hasMore: boolean }>;
  appendTurns(
    studentId: string,
    conversationId: string,
    turns: readonly Omit<TutorConversationTurn, "conversationId" | "studentId" | "createdAt">[],
  ): Promise<TutorConversationTurn[]>;
  appendAnswerVersion?(
    studentId: string,
    conversationId: string,
    input: {
      assistantTurnId: string;
      versionId: string;
      runId: string | null;
      answerText: string;
      citationIds: readonly string[];
    },
  ): Promise<TutorAnswerVersion>;
  listAnswerVersions?(
    studentId: string,
    assistantTurnId: string,
  ): Promise<{ versions: TutorAnswerVersion[]; activeVersion: number | null }>;
  setActiveAnswerVersion?(
    studentId: string,
    assistantTurnId: string,
    versionNumber: number,
  ): Promise<TutorAnswerVersion & { activeVersion: number }>;
  branchConversation?(
    studentId: string,
    sourceConversationId: string,
    beforeUserTurnId: string,
    newConversationId: string,
  ): Promise<TutorConversation>;
};

/** Title shown in Recent chats — first question, truncated, no model call. */
export function titleFromFirstQuestion(question: string, max = 80): string {
  const trimmed = question.trim().replace(/\s+/g, " ");
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}
