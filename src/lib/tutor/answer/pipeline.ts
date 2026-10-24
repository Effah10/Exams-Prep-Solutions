/**
 * Tutor answer pipeline: retrieve teaching evidence, call the provider only when needed,
 * validate the structured reply. Pure apart from the provider call.
 */

import type { ProviderUsage, TheoryAssessmentProvider } from "../../ai/theory-assessment/types.ts";
import { TUTOR_RETRIEVAL_LIMITATIONS } from "../knowledge/limits.ts";
import { hashTutorSectionBody } from "../knowledge/embedding.ts";
import { retrieveTutorAnswerEvidence, toCitation } from "../knowledge/retrieve.ts";
import type { TutorKnowledgeDocument, TutorPassage } from "../knowledge/types.ts";
import type { TutorExpansionEvidence } from "./expansion.ts";

import { TUTOR_ANSWER_SYSTEM, buildTutorAnswerUserPrompt } from "./prompt.ts";
import type { TutorEmbeddingHit } from "../knowledge/embedding.ts";
import type { TutorAnswerErrorCode, TutorAnswerRequest, TutorAnswerResult } from "./types.ts";
import { parseTutorAnswerModelOutput } from "./validate.ts";

const UNKNOWN_PROVIDER_DETAILS = new Set(["network error", "request aborted", "response aborted", "AbortError", "TypeError"]);

/** A finished HTTP response is confirmed. A timeout or a dropped connection is unknown. */
export function providerFailureCertainty(errorCode: string, detail?: string): "confirmed" | "unknown" {
  if (errorCode === "timeout") return "unknown";
  if (detail && UNKNOWN_PROVIDER_DETAILS.has(detail)) return "unknown";
  return "confirmed";
}

export type TutorAnswerPipelineOptions = {
  timeoutMs: number;
  maxOutputTokens: number;
};

export type TutorAnswerPipelineOutcome =
  | {
      status: "succeeded";
      providerCalled: boolean;
      result: TutorAnswerResult;
      usage: ProviderUsage | null;
      latencyMs: number | null;
      teachingIds: string[];
      syllabusIds: string[];
    }
  | {
      status: "failed";
      providerCalled: boolean;
      errorCode: TutorAnswerErrorCode;
      /** Confirmed means the provider returned a finished response. Unknown means the call may still have been accepted. */
      certainty: "confirmed" | "unknown";
      usage: ProviderUsage | null;
      latencyMs: number | null;
      detail?: string;
      teachingIds: string[];
      syllabusIds: string[];
      result?: TutorAnswerResult;
    };

function citationFrom(passage: TutorPassage) {
  return { ...toCitation(passage), excerpt: passage.text };
}

function insufficient(reason: string, syllabus: TutorPassage[]): TutorAnswerResult {
  return {
    status: "insufficient_evidence",
    answer: null,
    answerVerified: false,
    citations: [],
    syllabusContext: syllabus.map(citationFrom),
    insufficientReason: reason,
    providerCalled: false,
    limitations: TUTOR_RETRIEVAL_LIMITATIONS,
  };
}

export async function answerFromDocuments(
  documents: readonly TutorKnowledgeDocument[],
  request: TutorAnswerRequest,
  provider: TheoryAssessmentProvider,
  options: TutorAnswerPipelineOptions,
  embeddingHits?: readonly TutorEmbeddingHit[] | null,
  prepared?: TutorExpansionEvidence | null,
): Promise<TutorAnswerPipelineOutcome> {
  const evidence = prepared ?? retrieveTutorAnswerEvidence(documents, {
    countryCode: request.countryCode,
    curriculumCode: request.curriculumCode,
    subjectId: request.subjectId,
    levelCode: request.levelCode,
    languageCode: request.languageCode,
    versionNumber: null,
    purpose: "teaching",
    query: request.question,
  }, embeddingHits, hashTutorSectionBody);

  const teachingIds = evidence.teaching.map((passage) => passage.sectionId);
  const syllabusIds = evidence.syllabus.map((passage) => passage.sectionId);

  if (evidence.reason === "empty_query" || evidence.reason === "query_too_long") {
    return {
      status: "failed",
      providerCalled: false,
      errorCode: evidence.reason === "empty_query" ? "empty_question" : "question_too_long",
      certainty: "confirmed",
      usage: null,
      latencyMs: null,
      teachingIds,
      syllabusIds,
    };
  }

  if (evidence.teaching.length === 0) {
    const reason = evidence.syllabus.length > 0 ? "syllabus_only" : "no_approved_match";
    return {
      status: "succeeded",
      providerCalled: false,
      usage: null,
      latencyMs: null,
      teachingIds,
      syllabusIds,
      result: insufficient(reason, evidence.syllabus),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const started = Date.now();
  try {
    const response = await provider.assess({
      system: TUTOR_ANSWER_SYSTEM,
      user: buildTutorAnswerUserPrompt(request.question, evidence.teaching),
      maxOutputTokens: options.maxOutputTokens,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      const mapped: TutorAnswerErrorCode =
        response.error === "timeout" ||
        response.error === "rate_limited" ||
        response.error === "insufficient_balance" ||
        response.error === "authentication" ||
        response.error === "unavailable"
          ? response.error
          : "provider_error";
      return {
        status: "failed",
        providerCalled: true,
        errorCode: mapped,
        certainty: providerFailureCertainty(mapped, response.detail),
        usage: response.usage,
        latencyMs,
        detail: response.detail,
        teachingIds,
        syllabusIds,
      };
    }

    const parsed = parseTutorAnswerModelOutput(response.content, teachingIds);
    if (!parsed.ok) {
      return {
        status: "failed",
        providerCalled: true,
        errorCode: "invalid_output",
        certainty: "confirmed",
        usage: response.usage,
        latencyMs,
        detail: "model output failed validation",
        teachingIds,
        syllabusIds,
      };
    }

    const byId = new Map(evidence.teaching.map((passage) => [passage.sectionId, passage]));
    if (parsed.value.status === "insufficient_evidence") {
      return {
        status: "succeeded",
        providerCalled: true,
        usage: response.usage,
        latencyMs,
        teachingIds,
        syllabusIds,
        result: {
          ...insufficient("model_insufficient", evidence.syllabus),
          providerCalled: true,
        },
      };
    }

    const citations = parsed.value.citationIds.flatMap((id) => {
      const passage = byId.get(id);
      return passage ? [citationFrom(passage)] : [];
    });

    return {
      status: "succeeded",
      providerCalled: true,
      usage: response.usage,
      latencyMs,
      teachingIds,
      syllabusIds,
      result: {
        status: "answered",
        answer: parsed.value.answer,
        answerVerified: false,
        citations,
        syllabusContext: evidence.syllabus.map(citationFrom),
        insufficientReason: null,
        providerCalled: true,
        limitations: TUTOR_RETRIEVAL_LIMITATIONS,
      },
    };
  } catch (error) {
    return {
      status: "failed",
      providerCalled: true,
      errorCode: "provider_error",
      certainty: providerFailureCertainty("provider_error", error instanceof Error ? error.name : "error"),
      usage: null,
      latencyMs: Date.now() - started,
      detail: error instanceof Error ? error.name : "error",
      teachingIds,
      syllabusIds,
    };
  } finally {
    clearTimeout(timer);
  }
}
