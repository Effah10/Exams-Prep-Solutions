import type { TutorLanguageCode, TutorResourceKind } from "./limits.ts";

export type TutorPurpose = "teaching" | "objectives";

export type TutorRetrievalRequest = {
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  /** Null selects every currently approved version in scope. A number never falls back to another version. */
  versionNumber: number | null;
  purpose: TutorPurpose;
  query: string;
};

export type TutorSectionInput = {
  sectionLabel: string;
  pageStart: number | null;
  pageEnd: number | null;
  bodyText: string;
};

export type TutorDraftInput = {
  sourceId: string | null;
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: TutorLanguageCode;
  documentTitle: string;
  resourceKind: TutorResourceKind;
  provenanceLabel: string;
  provenanceNote: string | null;
  sourceUri: string | null;
  sections: TutorSectionInput[];
  /** Null only for the first save of a draft. Later saves must send the current content hash. */
  expectedRevision: string | null;
  /**
   * Required before approving a draft linked to an incomplete PDF extraction.
   * Must be paired with a clear partial-scope label in the provenance note.
   */
  acceptedPartialExtraction?: boolean;
};

/** One stored section used by the in-memory retrieval tests. The database is the live store. */
export type TutorKnowledgeDocument = {
  versionId: string;
  sectionId: string;
  sourceId: string;
  documentTitle: string;
  resourceKind: TutorResourceKind;
  sectionLabel: string;
  sectionOrder: number;
  pageStart: number | null;
  pageEnd: number | null;
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  versionNumber: number;
  provenanceLabel: string;
  status: "draft" | "approved" | "withdrawn";
  bodyText: string;
};

export type TutorPassage = {
  role: "reference";
  untrusted: boolean;
  versionId: string;
  sectionId: string;
  sourceId: string;
  documentTitle: string;
  resourceKind: TutorResourceKind;
  sectionLabel: string;
  sectionOrder: number;
  pageStart: number | null;
  pageEnd: number | null;
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  versionNumber: number;
  provenanceLabel: string;
  overlap: number;
  /** Retrieval cosine when an embedding added this passage. Not answer confidence. */
  similarity?: number | null;
  /** Prompt / citation excerpt. May be clipped around query tokens. Claim grounding uses this text only. */
  text: string;
  /**
   * Unclipped body of the same approved revision, for conflict checks only.
   * Must not widen claim support beyond `text` (what the model and citation show).
   */
  supportText?: string;
  truncated: boolean;
};

export type TutorRetrievalReason =
  | "empty_query"
  | "no_approved_match"
  | "not_entitled"
  | "subject_unavailable"
  | "out_of_scope"
  | "query_too_long";

export type TutorRetrievalPayload = {
  entitled: boolean;
  method: "lexical_overlap_v1";
  semanticSearch: false;
  reason: TutorRetrievalReason | null;
  queryTruncated: boolean;
  matchesOmitted: boolean;
  passages: TutorPassage[];
};

export type TutorCitation = {
  versionId: string;
  sectionId: string;
  documentTitle: string;
  provenanceLabel: string;
  resourceKind: TutorResourceKind;
  sectionLabel: string;
  pageStart: number | null;
  pageEnd: number | null;
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  versionNumber: number;
};

export type TutorInsufficientReason = TutorRetrievalReason | "syllabus_only";

export type TutorResponseContract = {
  /** Citations were found in the requested scope. This does not mean an answer is correct or complete. */
  status: "citations_available" | "insufficient_evidence";
  /** True when the citations belong to the requested scope and kind. This is not verified answer accuracy. */
  citationsMatchScope: boolean;
  citations: TutorCitation[];
  /** Matching syllabus passages. They are not teaching support and are not sent to a model as the answer. */
  syllabusContext: TutorCitation[];
  insufficientReason: TutorInsufficientReason | null;
  answer: null;
  /** Always false. A matching citation does not verify an answer. */
  answerVerified: false;
  retrievalMethod: "lexical_overlap_v1";
  semanticSearch: false;
  limitations: readonly string[];
};

export type TutorEvidenceReference = {
  role: "reference";
  untrusted: boolean;
  text: string;
  citation: TutorCitation;
};

/** Future model input. `system` is fixed. Passage text lives only in `references`. */
export type TutorEvidenceEnvelope = {
  system: string;
  references: TutorEvidenceReference[];
  status: TutorResponseContract["status"];
};

export type TutorPreparedDocumentScope = {
  sectionCount: number | null;
  pageStart: number | null;
  pageEnd: number | null;
  totalPdfPages?: number | null;
  pages?: number[];
  extractedPages?: number[];
  approvedPages?: number[];
  siblingLivePages?: number[];
  /** Pages with empty:N (no selectable text) still needing blank confirm or OCR. */
  emptyPages?: number[];
  /** Visually confirmed blank pages. */
  blankPages?: number[];
  newlyIncludedPages?: number[];
  gapPages?: number[];
  hasUnexplainedGaps?: boolean;
  extractedPreparedComplete?: boolean;
  completePrepared?: boolean;
};

export type TutorApprovalConflict = {
  pageStart: number | null;
  pageEnd: number | null;
  labels: string[];
  sourceIds: string[];
  fields: string[];
};

export type TutorKnowledgeActionResult =
  | { status: "ok"; sourceId: string; versionId: string; versionNumber: number; contentSha256: string; outcome?: string }
  | {
      status: "error";
      code: string;
      outcome?: string;
      detail?: string;
      versionId?: string;
      contentSha256?: string;
      preparedScope?: TutorPreparedDocumentScope | null;
      conflicts?: TutorApprovalConflict[];
    };
