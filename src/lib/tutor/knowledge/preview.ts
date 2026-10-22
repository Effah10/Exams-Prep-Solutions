import { retrieveTutorPassages } from "./retrieve.ts";
import type { TutorKnowledgeDocument, TutorPassage, TutorRetrievalReason, TutorRetrievalRequest } from "./types.ts";

export type TutorDeskPreview = {
  method: "lexical_overlap_v1";
  semanticSearch: false;
  answer: null;
  answerVerified: false;
  reason: TutorRetrievalReason | null;
  matchesOmitted: boolean;
  passages: TutorPassage[];
};

/** Word-overlap preview for the source desk. This is not an answer and not a verification. */
export function previewTutorMatches(documents: readonly TutorKnowledgeDocument[], request: TutorRetrievalRequest): TutorDeskPreview {
  const payload = retrieveTutorPassages(documents, request);
  return {
    method: "lexical_overlap_v1",
    semanticSearch: false,
    answer: null,
    answerVerified: false,
    reason: payload.reason,
    matchesOmitted: payload.matchesOmitted,
    passages: payload.passages,
  };
}
