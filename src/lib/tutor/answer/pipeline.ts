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

import type { TutorExternalSearchOutcome } from "../external/search.ts";
import type { TutorExternalCitation } from "../external/types.ts";
import {
  assessAnswerClaimSupport,
  buildTutorGroundingDiagnostics,
  canReturnVerifiedExternal,
  classifyTutorQuestion,
  logTutorGroundingDiagnostics,
  passagesRelevantToQuestion,
  resolveTutorAnswerMode,
  stripUnvalidatedApprovedSourceAttribution,
  suspectTeachingConflict,
  TUTOR_CLAIM_SUPPORT_LIMITATION,
  TUTOR_EXTERNAL_SEARCH_DISABLED,
  type TutorClaimSupportAssessment,
  type TutorExternalSearchState,
} from "./modes.ts";
import {
  TUTOR_ANSWER_SYSTEM,
  TUTOR_EXTERNAL_SYSTEM,
  TUTOR_SUPPLEMENTARY_SYSTEM,
  buildTutorAnswerUserPrompt,
  buildTutorExternalUserPrompt,
  buildTutorSupplementaryUserPrompt,
} from "./prompt.ts";
import type { TutorEmbeddingHit } from "../knowledge/embedding.ts";
import type { TutorAnswerErrorCode, TutorAnswerRequest, TutorAnswerResult } from "./types.ts";
import { parseTutorAnswerModelOutput } from "./validate.ts";

const UNKNOWN_PROVIDER_DETAILS = new Set(["network error", "request aborted", "response aborted", "AbortError", "TypeError"]);
const CONFLICT_NOTE =
  "Suspected disagreement between approved teaching passages. Flagged for review; approved sources were not changed.";
const EXTERNAL_NOTE =
  "Official web excerpts are reference material only. Automated checks do not guarantee factual accuracy or that rules are current.";

/** A finished HTTP response is confirmed. A timeout or a dropped connection is unknown. */
export function providerFailureCertainty(errorCode: string, detail?: string): "confirmed" | "unknown" {
  if (errorCode === "timeout") return "unknown";
  if (detail && UNKNOWN_PROVIDER_DETAILS.has(detail)) return "unknown";
  return "confirmed";
}

export type TutorAnswerPipelineOptions = {
  timeoutMs: number;
  maxOutputTokens: number;
  /** Allowlist pilot may request a labelled general explanation when notes are missing or insufficient. */
  allowSupplementary?: boolean;
  /**
   * When true, exam_policy questions may run the injected external search runner.
   * Ordinary learning supplementary answers must not trigger search.
   */
  allowExternalSearch?: boolean;
  /** Injected Stage B2 runner (mocked in tests). Absent means search stays off. */
  runExternalSearch?: () => Promise<TutorExternalSearchOutcome>;
  /** Reserved state for mode resolution after a real search returns evidence. */
  externalSearch?: TutorExternalSearchState;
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

function limitationsFor(input: {
  conflict?: boolean;
  sourceSupported?: boolean;
  verifiedExternal?: boolean;
}): readonly string[] {
  const notes: string[] = [...TUTOR_RETRIEVAL_LIMITATIONS];
  if (input.sourceSupported || input.verifiedExternal) notes.push(TUTOR_CLAIM_SUPPORT_LIMITATION);
  if (input.verifiedExternal) notes.push(EXTERNAL_NOTE);
  if (input.conflict) notes.push(CONFLICT_NOTE);
  return notes;
}

function insufficient(
  reason: string,
  syllabus: TutorPassage[],
  extras?: { providerCalled?: boolean; conflict?: boolean },
): TutorAnswerResult {
  return {
    status: "insufficient_evidence",
    answerMode: "insufficient_evidence",
    answer: null,
    answerVerified: false,
    citations: [],
    externalCitations: [],
    syllabusContext: syllabus.map(citationFrom),
    supplementaryAnswer: null,
    insufficientReason: reason,
    contentConflictSuspected: extras?.conflict === true,
    providerCalled: extras?.providerCalled === true,
    limitations: limitationsFor({ conflict: extras?.conflict === true }),
    resolvedSubject: null,
    subjectSelection: null,
    subjectCandidates: [],
  };
}

function succeededResult(input: {
  answer: string;
  citations: TutorAnswerResult["citations"];
  externalCitations?: TutorExternalCitation[];
  syllabus: TutorPassage[];
  supplementaryAnswer: string | null;
  usedSupplementary: boolean;
  claimsSupported: boolean;
  conflict: boolean;
  providerCalled: boolean;
  externalSearch: TutorExternalSearchState;
}): TutorAnswerResult {
  const externalCitations = input.externalCitations ?? [];
  let answerMode = resolveTutorAnswerMode({
    status: "answered",
    citationCount: input.citations.length,
    usedSupplementary: input.usedSupplementary,
    claimsSupported: input.claimsSupported,
    externalCitationCount: externalCitations.length,
    externalSearch: input.externalSearch,
  });
  // Never surface verified_external without a configured search that returned evidence.
  if (answerMode === "verified_external" && !canReturnVerifiedExternal(input.externalSearch)) {
    answerMode = "insufficient_evidence";
  }
  return {
    status: "answered",
    answerMode,
    answer: input.answer,
    answerVerified: false,
    citations: input.citations,
    externalCitations,
    syllabusContext: input.syllabus.map(citationFrom),
    supplementaryAnswer: input.supplementaryAnswer,
    insufficientReason: null,
    contentConflictSuspected: input.conflict,
    providerCalled: input.providerCalled,
    limitations: limitationsFor({
      conflict: input.conflict,
      sourceSupported: answerMode === "source_supported",
      verifiedExternal: answerMode === "verified_external",
    }),
    resolvedSubject: null,
    subjectSelection: null,
    subjectCandidates: [],
  };
}

/** Conservative demotion when citations exist but claims are not fully grounded, or passages conflict. */
function demoteUngroundedAnswer(input: {
  answer: string;
  modelSupplementary: string | null;
  syllabus: TutorPassage[];
  conflict: boolean;
  allowSupplementary: boolean;
  providerCalled: boolean;
  externalSearch: TutorExternalSearchState;
  usage: ProviderUsage | null;
  latencyMs: number | null;
  teachingIds: string[];
  syllabusIds: string[];
  modelCitationCount: number;
  validatedCitationCount: number;
  claimSupport: TutorClaimSupportAssessment | null;
}): TutorAnswerPipelineOutcome {
  logTutorGroundingDiagnostics(
    buildTutorGroundingDiagnostics({
      modelCitationCount: input.modelCitationCount,
      validatedCitationCount: input.validatedCitationCount,
      claimSupport: input.claimSupport,
      conflict: input.conflict,
      demoted: true,
    }),
  );
  // Citations did not validate: never keep approved-manual attribution in the surfaced text.
  const answer = stripUnvalidatedApprovedSourceAttribution(input.answer);
  if (input.allowSupplementary) {
    const rawSupplementary = input.modelSupplementary?.trim() ? input.modelSupplementary.trim() : null;
    const supplementaryAnswer = rawSupplementary
      ? stripUnvalidatedApprovedSourceAttribution(rawSupplementary)
      : null;
    return {
      status: "succeeded",
      providerCalled: input.providerCalled,
      usage: input.usage,
      latencyMs: input.latencyMs,
      teachingIds: input.teachingIds,
      syllabusIds: input.syllabusIds,
      result: succeededResult({
        // Keep any model-split supplementary text distinct from the main explanation.
        answer,
        citations: [],
        syllabus: input.syllabus,
        supplementaryAnswer,
        usedSupplementary: true,
        claimsSupported: false,
        conflict: input.conflict,
        providerCalled: input.providerCalled,
        externalSearch: input.externalSearch,
      }),
    };
  }
  return {
    status: "succeeded",
    providerCalled: input.providerCalled,
    usage: input.usage,
    latencyMs: input.latencyMs,
    teachingIds: input.teachingIds,
    syllabusIds: input.syllabusIds,
    result: insufficient("insufficient_passage_support", input.syllabus, {
      providerCalled: input.providerCalled,
      conflict: input.conflict,
    }),
  };
}

async function callProvider(
  provider: TheoryAssessmentProvider,
  options: TutorAnswerPipelineOptions,
  system: string,
  user: string,
): Promise<
  | { ok: true; content: string; usage: ProviderUsage | null; latencyMs: number }
  | { ok: false; errorCode: TutorAnswerErrorCode; certainty: "confirmed" | "unknown"; usage: ProviderUsage | null; latencyMs: number; detail?: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const started = Date.now();
  try {
    const response = await provider.assess({
      system,
      user,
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
        ok: false,
        errorCode: mapped,
        certainty: providerFailureCertainty(mapped, response.detail),
        usage: response.usage,
        latencyMs,
        detail: response.detail,
      };
    }
    return { ok: true, content: response.content, usage: response.usage, latencyMs };
  } catch (error) {
    return {
      ok: false,
      errorCode: "provider_error",
      certainty: providerFailureCertainty("provider_error", error instanceof Error ? error.name : "error"),
      usage: null,
      latencyMs: Date.now() - started,
      detail: error instanceof Error ? error.name : "error",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function answerSupplementary(
  request: TutorAnswerRequest,
  provider: TheoryAssessmentProvider,
  options: TutorAnswerPipelineOptions,
  syllabus: TutorPassage[],
  conflict: boolean,
  priorUsage: ProviderUsage | null,
  priorLatency: number | null,
  externalSearch: TutorExternalSearchState,
): Promise<TutorAnswerPipelineOutcome> {
  const called = await callProvider(
    provider,
    options,
    TUTOR_SUPPLEMENTARY_SYSTEM,
    buildTutorSupplementaryUserPrompt(request.question, request.subjectLabel, request.conversationContext),
  );
  const teachingIds: string[] = [];
  const syllabusIds = syllabus.map((passage) => passage.sectionId);
  const usage = mergeUsage(priorUsage, called.ok ? called.usage : called.usage);
  const latencyMs = (priorLatency ?? 0) + (called.ok ? called.latencyMs : called.latencyMs);
  if (!called.ok) {
    return {
      status: "failed",
      providerCalled: true,
      errorCode: called.errorCode,
      certainty: called.certainty,
      usage,
      latencyMs,
      detail: called.detail,
      teachingIds,
      syllabusIds,
    };
  }
  const parsed = parseTutorAnswerModelOutput(called.content, [], { allowEmptyCitations: true });
  if (!parsed.ok) {
    return {
      status: "failed",
      providerCalled: true,
      errorCode: "invalid_output",
      certainty: "confirmed",
      usage,
      latencyMs,
      detail: `model output failed validation:${parsed.reason}`,
      teachingIds,
      syllabusIds,
    };
  }
  if (parsed.value.status === "insufficient_evidence") {
    return {
      status: "succeeded",
      providerCalled: true,
      usage,
      latencyMs,
      teachingIds,
      syllabusIds,
      result: insufficient("model_insufficient", syllabus, { providerCalled: true, conflict }),
    };
  }
  return {
    status: "succeeded",
    providerCalled: true,
    usage,
    latencyMs,
    teachingIds,
    syllabusIds,
    result: succeededResult({
      answer: parsed.value.answer ?? "",
      citations: [],
      syllabus,
      supplementaryAnswer: null,
      usedSupplementary: true,
      claimsSupported: false,
      conflict,
      providerCalled: true,
      externalSearch,
    }),
  };
}

function mergeUsage(left: ProviderUsage | null, right: ProviderUsage | null): ProviderUsage | null {
  if (!left && !right) return null;
  return {
    inputTokens: (left?.inputTokens ?? 0) + (right?.inputTokens ?? 0),
    outputTokens: (left?.outputTokens ?? 0) + (right?.outputTokens ?? 0),
    cachedInputTokens: (left?.cachedInputTokens ?? 0) + (right?.cachedInputTokens ?? 0),
  };
}

/** Whether this request may start a metered provider call for a supplementary explanation. */
export function tutorMayAttemptSupplementary(
  request: TutorAnswerRequest,
  options: Pick<TutorAnswerPipelineOptions, "allowSupplementary">,
): boolean {
  if (!options.allowSupplementary) return false;
  return classifyTutorQuestion(request.question, request.subjectId) === "learning";
}

export async function answerFromDocuments(
  documents: readonly TutorKnowledgeDocument[],
  request: TutorAnswerRequest,
  provider: TheoryAssessmentProvider,
  options: TutorAnswerPipelineOptions,
  embeddingHits?: readonly TutorEmbeddingHit[] | null,
  prepared?: TutorExpansionEvidence | null,
): Promise<TutorAnswerPipelineOutcome> {
  const externalSearch = options.externalSearch ?? TUTOR_EXTERNAL_SEARCH_DISABLED;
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
  const conflict = suspectTeachingConflict(evidence.teaching);
  const kind = classifyTutorQuestion(request.question, request.subjectId);
  const allowSupplementary = options.allowSupplementary === true && kind === "learning";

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

  if (kind === "exam_policy") {
    // Never fall back to a general AI guess for examination policies.
    if (!options.allowExternalSearch || !options.runExternalSearch) {
      return {
        status: "succeeded",
        providerCalled: false,
        usage: null,
        latencyMs: null,
        teachingIds,
        syllabusIds,
        result: insufficient("exam_policy_unavailable", evidence.syllabus, { conflict }),
      };
    }
    const external = await options.runExternalSearch();
    if (external.status !== "verified_external") {
      return {
        status: "succeeded",
        providerCalled: false,
        usage: null,
        latencyMs: null,
        teachingIds,
        syllabusIds,
        result: insufficient(external.reason, evidence.syllabus, { conflict }),
      };
    }

    const externalIds = external.citations.map((_, index) => `ext-${index}`);
    const called = await callProvider(
      provider,
      options,
      TUTOR_EXTERNAL_SYSTEM,
      buildTutorExternalUserPrompt(
        request.question,
        external.citations.map((citation, index) => ({
          id: `ext-${index}`,
          text: citation.excerpt,
          url: citation.url,
        })),
      ),
    );
    if (!called.ok) {
      return {
        status: "failed",
        providerCalled: true,
        errorCode: called.errorCode,
        certainty: called.certainty,
        usage: called.usage,
        latencyMs: called.latencyMs,
        detail: called.detail,
        teachingIds,
        syllabusIds,
      };
    }
    const parsed = parseTutorAnswerModelOutput(called.content, externalIds, { allowEmptyCitations: false });
    if (!parsed.ok || parsed.value.status === "insufficient_evidence" || !parsed.value.answer) {
      return {
        status: "succeeded",
        providerCalled: true,
        usage: called.usage,
        latencyMs: called.latencyMs,
        teachingIds,
        syllabusIds,
        result: insufficient("external_no_official_evidence", evidence.syllabus, {
          providerCalled: true,
          conflict,
        }),
      };
    }
    const used = new Set(parsed.value.citationIds);
    const usedCitations = external.citations.filter((_, index) => used.has(`ext-${index}`));
    if (usedCitations.length === 0) {
      return {
        status: "succeeded",
        providerCalled: true,
        usage: called.usage,
        latencyMs: called.latencyMs,
        teachingIds,
        syllabusIds,
        result: insufficient("external_no_official_evidence", evidence.syllabus, {
          providerCalled: true,
          conflict,
        }),
      };
    }
    const grounded = assessAnswerClaimSupport(
      request.question,
      parsed.value.answer,
      usedCitations.map((citation) => ({ text: citation.excerpt, sectionLabel: citation.title })),
    );
    if (grounded.level !== "full") {
      return {
        status: "succeeded",
        providerCalled: true,
        usage: called.usage,
        latencyMs: called.latencyMs,
        teachingIds,
        syllabusIds,
        result: insufficient("external_no_official_evidence", evidence.syllabus, {
          providerCalled: true,
          conflict,
        }),
      };
    }
    return {
      status: "succeeded",
      providerCalled: true,
      usage: called.usage,
      latencyMs: called.latencyMs,
      teachingIds,
      syllabusIds,
      result: succeededResult({
        answer: parsed.value.answer,
        citations: [],
        externalCitations: usedCitations,
        syllabus: evidence.syllabus,
        supplementaryAnswer: null,
        usedSupplementary: false,
        claimsSupported: true,
        conflict,
        providerCalled: true,
        externalSearch: { enabled: true, retrievedEvidence: true },
      }),
    };
  }

  if (kind === "off_subject") {
    return {
      status: "succeeded",
      providerCalled: false,
      usage: null,
      latencyMs: null,
      teachingIds,
      syllabusIds,
      result: insufficient("out_of_subject", evidence.syllabus, { conflict }),
    };
  }

  // Overlap / shared tokens only establish relevance for attempting the source path.
  const relevant = passagesRelevantToQuestion(request.question, evidence.teaching);

  if (evidence.teaching.length > 0 && relevant) {
    const called = await callProvider(
      provider,
      options,
      TUTOR_ANSWER_SYSTEM,
      buildTutorAnswerUserPrompt(
        request.question,
        evidence.teaching,
        request.subjectLabel,
        request.conversationContext,
      ),
    );
    if (!called.ok) {
      return {
        status: "failed",
        providerCalled: true,
        errorCode: called.errorCode,
        certainty: called.certainty,
        usage: called.usage,
        latencyMs: called.latencyMs,
        detail: called.detail,
        teachingIds,
        syllabusIds,
      };
    }

    const parsed = parseTutorAnswerModelOutput(called.content, teachingIds);
    if (!parsed.ok) {
      return {
        status: "failed",
        providerCalled: true,
        errorCode: "invalid_output",
        certainty: "confirmed",
        usage: called.usage,
        latencyMs: called.latencyMs,
        detail: `model output failed validation:${parsed.reason}`,
        teachingIds,
        syllabusIds,
      };
    }

    if (parsed.value.status === "insufficient_evidence") {
      if (allowSupplementary) {
        return answerSupplementary(request, provider, options, evidence.syllabus, conflict, called.usage, called.latencyMs, externalSearch);
      }
      return {
        status: "succeeded",
        providerCalled: true,
        usage: called.usage,
        latencyMs: called.latencyMs,
        teachingIds,
        syllabusIds,
        result: insufficient("model_insufficient", evidence.syllabus, { providerCalled: true, conflict }),
      };
    }

    const byId = new Map(evidence.teaching.map((passage) => [passage.sectionId, passage]));
    const modelCitationIds = parsed.value.citationIds;
    const citedPassages = modelCitationIds.flatMap((id) => {
      const passage = byId.get(id);
      return passage ? [passage] : [];
    });
    const citations = citedPassages.map(citationFrom);
    const answer = parsed.value.answer ?? "";
    const modelSupplementary = parsed.value.supplementaryAnswer?.trim() ? parsed.value.supplementaryAnswer.trim() : null;
    const claimSupport = assessAnswerClaimSupport(request.question, answer, citedPassages);
    const groundingMeta = {
      modelCitationCount: modelCitationIds.length,
      validatedCitationCount: citations.length,
      claimSupport,
    };

    // Conflicting retrieved notes: flag for review; do not claim source_supported.
    if (conflict) {
      return demoteUngroundedAnswer({
        answer,
        modelSupplementary,
        syllabus: evidence.syllabus,
        conflict: true,
        allowSupplementary,
        providerCalled: true,
        externalSearch,
        usage: called.usage,
        latencyMs: called.latencyMs,
        teachingIds,
        syllabusIds,
        ...groundingMeta,
      });
    }

    if (claimSupport.level === "full" && citations.length > 0) {
      logTutorGroundingDiagnostics(
        buildTutorGroundingDiagnostics({
          ...groundingMeta,
          conflict: false,
          demoted: false,
        }),
      );
      return {
        status: "succeeded",
        providerCalled: true,
        usage: called.usage,
        latencyMs: called.latencyMs,
        teachingIds,
        syllabusIds,
        result: succeededResult({
          answer,
          citations,
          syllabus: evidence.syllabus,
          // Model-supplied extra text stays labelled separately beside grounded claims.
          supplementaryAnswer: modelSupplementary,
          usedSupplementary: Boolean(modelSupplementary),
          claimsSupported: true,
          conflict: false,
          providerCalled: true,
          externalSearch,
        }),
      };
    }

    // Partial or none: relevance is not enough for source_supported. Conservative demotion.
    return demoteUngroundedAnswer({
      answer,
      modelSupplementary,
      syllabus: evidence.syllabus,
      conflict: false,
      allowSupplementary,
      providerCalled: true,
      externalSearch,
      usage: called.usage,
      latencyMs: called.latencyMs,
      teachingIds,
      syllabusIds,
      ...groundingMeta,
    });
  }

  if (evidence.teaching.length > 0 && !relevant) {
    if (allowSupplementary) {
      return answerSupplementary(request, provider, options, evidence.syllabus, conflict, null, null, externalSearch);
    }
    return {
      status: "succeeded",
      providerCalled: false,
      usage: null,
      latencyMs: null,
      teachingIds,
      syllabusIds,
      result: insufficient("insufficient_passage_support", evidence.syllabus, { conflict }),
    };
  }

  // No teaching passages.
  if (allowSupplementary) {
    return answerSupplementary(request, provider, options, evidence.syllabus, conflict, null, null, externalSearch);
  }

  const reason = evidence.syllabus.length > 0 ? "syllabus_only" : "no_approved_match";
  return {
    status: "succeeded",
    providerCalled: false,
    usage: null,
    latencyMs: null,
    teachingIds,
    syllabusIds,
    result: insufficient(reason, evidence.syllabus, { conflict }),
  };
}

/** Free-path check: a metered call is needed when supplementary, external policy, or source answering may call the provider. */
export function tutorAnswerNeedsProvider(
  request: TutorAnswerRequest,
  evidence: Pick<TutorExpansionEvidence, "teaching">,
  options: Pick<TutorAnswerPipelineOptions, "allowSupplementary" | "allowExternalSearch">,
): boolean {
  const kind = classifyTutorQuestion(request.question, request.subjectId);
  if (kind === "off_subject") return false;
  // Exam-policy answers never invent rules; only a configured external search path may call the model.
  if (kind === "exam_policy") return options.allowExternalSearch === true;
  if (evidence.teaching.length > 0 && passagesRelevantToQuestion(request.question, evidence.teaching)) return true;
  return tutorMayAttemptSupplementary(request, options);
}
