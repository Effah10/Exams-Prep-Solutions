import type { TutorExternalCitation } from "../external/types.ts";
import type { TutorCitation, TutorPassage } from "../knowledge/types.ts";
import type { TutorAnswerMode } from "./modes.ts";
import type { TutorRoutableSubject, TutorSubjectSelectionMode } from "./subject-route.ts";

export type TutorAnswerStatus = "answered" | "insufficient_evidence";
export type { TutorAnswerMode };
export type { TutorExternalCitation };
export type { TutorRoutableSubject, TutorSubjectSelectionMode };

/** Model output after validation. Titles and pages come from server metadata, not the model. */
export type TutorAnswerModelPayload = {
  status: TutorAnswerStatus;
  answer: string | null;
  citationIds: string[];
  /** Optional labelled general explanation beside cited source material. */
  supplementaryAnswer?: string | null;
};

export type TutorAnswerCitation = TutorCitation & {
  excerpt: string;
};

export type TutorAnswerResult = {
  status: TutorAnswerStatus;
  /**
   * Stage A modes. `verified_external` is reserved and must not appear unless a
   * configured server search actually returned evidence.
   */
  answerMode: TutorAnswerMode;
  answer: string | null;
  /** Always false. Valid citations do not verify the answer. */
  answerVerified: false;
  citations: TutorAnswerCitation[];
  /** Official web pages retrieved and used for verified_external answers. */
  externalCitations: TutorExternalCitation[];
  syllabusContext: TutorAnswerCitation[];
  /** Extra general explanation when combined with cited source material. */
  supplementaryAnswer: string | null;
  insufficientReason: string | null;
  /** Suspected disagreement between approved passages; does not change sources. */
  contentConflictSuspected: boolean;
  providerCalled: boolean;
  limitations: readonly string[];
  /** Subject used for retrieval after auto-detect or manual choice. */
  resolvedSubject?: TutorRoutableSubject | null;
  /** How the subject was chosen for this ask. */
  subjectSelection?: TutorSubjectSelectionMode | null;
  /** When subject clarification is required, the permitted options to offer. */
  subjectCandidates?: TutorRoutableSubject[];
  /** Stage C2.1 conversation this answer belongs to (server-owned). */
  conversationId?: string | null;
  /** Assistant turn id for this answer when persisted in a conversation. */
  turnId?: string | null;
  /** Parent user turn id when this ask was a follow-up. */
  parentTurnId?: string | null;
  /** Active regenerated answer version (Stage C2.2). */
  activeVersion?: number | null;
  /** Total answer versions available for this turn. */
  versionCount?: number | null;
};

export type TutorAnswerErrorCode =
  | "forbidden"
  | "not_configured"
  | "invalid_scope"
  | "empty_question"
  | "question_too_long"
  | "insufficient_evidence"
  | "in_progress"
  | "unknown_outcome"
  | "busy"
  | "conflict"
  | "limit"
  | "timeout"
  | "rate_limited"
  | "insufficient_balance"
  | "authentication"
  | "unavailable"
  | "invalid_output"
  | "provider_error";

export type TutorAnswerRequest = {
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  question: string;
  /** Stable id for this ask. Retries of the same ask reuse it. */
  operationId?: string | null;
  /**
   * Display name of the resolved academic subject (not UI language).
   * Used to keep model generation inside the selected subject on every path.
   */
  subjectLabel?: string | null;
  /**
   * Prior conversation turns for prompt context only. Never treated as teaching
   * evidence and never copied into citations.
   */
  conversationContext?: {
    priorTurns: { role: string; text: string }[];
    followUpOf?: string | null;
  } | null;
};

export type TutorAnswerEvidence = {
  teaching: TutorPassage[];
  syllabus: TutorPassage[];
  queryTruncated: boolean;
  teachingOmitted: boolean;
};
