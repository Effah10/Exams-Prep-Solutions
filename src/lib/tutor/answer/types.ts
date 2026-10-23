import type { TutorCitation, TutorPassage } from "../knowledge/types.ts";

export type TutorAnswerStatus = "answered" | "insufficient_evidence";

/** Model output after validation. Titles and pages come from server metadata, not the model. */
export type TutorAnswerModelPayload = {
  status: TutorAnswerStatus;
  answer: string | null;
  citationIds: string[];
};

export type TutorAnswerCitation = TutorCitation & {
  excerpt: string;
};

export type TutorAnswerResult = {
  status: TutorAnswerStatus;
  answer: string | null;
  /** Always false. Valid citations do not verify the answer. */
  answerVerified: false;
  citations: TutorAnswerCitation[];
  syllabusContext: TutorAnswerCitation[];
  insufficientReason: string | null;
  providerCalled: boolean;
  limitations: readonly string[];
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
};

export type TutorAnswerEvidence = {
  teaching: TutorPassage[];
  syllabus: TutorPassage[];
  queryTruncated: boolean;
  teachingOmitted: boolean;
};
