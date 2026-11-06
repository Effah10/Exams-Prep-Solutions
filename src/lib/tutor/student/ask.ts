/**
 * One student question. Reuses the admin retrieval and expansion decisions.
 * The store reserves, dispatches and completes in separate calls. The provider
 * runs between those calls. A repeated operation id does not start another paid call.
 */

import { createHash } from "node:crypto";

import type { TheoryAssessmentProvider } from "../../ai/theory-assessment/types.ts";
import { estimateTutorCostUsd, TUTOR_AI_MAX_QUESTION_CHARS, type TutorAiConfig } from "../answer/config.ts";
import { boundSearchPhrases, retrievalRequestFor, type TutorExpansionEvidence } from "../answer/expansion.ts";
import {
  resolveTutorExpansion,
  type ExpansionCompletion,
  type ExpansionDispatch,
  type ExpansionStage,
} from "../answer/expansion-flow.ts";
import {
  completionFromOutcome,
  dispatchTutorAnswer,
  isTutorConflict,
  persistTutorAnswerCompletion,
  type TutorAnswerRunStore,
  type TutorCompletion,
  type TutorRunSnapshot,
} from "../answer/orchestrate.ts";
import { answerModeFromStored, classifyTutorQuestion } from "../answer/modes.ts";
import { answerFromDocuments, tutorAnswerNeedsProvider } from "../answer/pipeline.ts";
import {
  authorizeTutorSubjectSelection,
  clarificationReasonForRoute,
  isTutorAutoSubjectSelection,
  resolveTutorSubjectSelection,
  type TutorRoutableSubject,
  type TutorSubjectSelectionMode,
} from "../answer/subject-route.ts";
import type { TutorAnswerErrorCode, TutorAnswerRequest, TutorAnswerResult } from "../answer/types.ts";
import { TUTOR_MAX_PASSAGES, TUTOR_RETRIEVAL_LIMITATIONS } from "../knowledge/limits.ts";
import { retrieveTutorAnswerEvidence, toCitation, tutorHasApprovedTeaching } from "../knowledge/retrieve.ts";
import type { TutorKnowledgeDocument, TutorPassage } from "../knowledge/types.ts";

import { parseExamScopeFromQuestion } from "../external/period.ts";
import type { TutorExternalCitation } from "../external/types.ts";
import { runExamPolicyExternalSearch } from "../external/search.ts";
import type { TutorExternalRuntime } from "../external/runtime-types.ts";
import { documentsForStudentPilot } from "./access.ts";
import {
  boundTutorConversationContext,
  TUTOR_CONVERSATION_CONTEXT_TURN_LIMIT,
  formatTutorConversationContextForPrompt,
  resolveTutorFollowUpRetrievalQuestion,
  tutorAnswerVersionIdForOperation,
  tutorConversationQuestionHashMaterial,
  tutorRegenerateQuestionHashMaterial,
  tutorTurnIdsForOperation,
  type TutorConversationStore,
  type TutorConversationTurn,
} from "./conversation.ts";

/** Same-day Stage A misses must not block the B2 exam_policy path after classification fixes. */
const OBSOLETE_STAGE_A_POLICY_REASONS = new Set([
  "model_insufficient",
  "no_approved_match",
  "insufficient_passage_support",
  "syllabus_only",
]);

/**
 * Isolates B2 policy asks from earlier same-day insufficient rows without deleting them.
 * v2 retires same-day resumes of pre-PDF-discovery external_no_official_evidence finals (v1 hash).
 */
export const TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX = "b2-exam-policy-v2:";

export function isObsoleteStageAPolicyReplay(input: {
  question: string;
  subjectId: string;
  allowExternalSearch: boolean;
  answerStatus: "answered" | "insufficient_evidence" | null;
  insufficientReason: string | null;
}): boolean {
  if (!input.allowExternalSearch) return false;
  if (input.answerStatus !== "insufficient_evidence") return false;
  if (!input.insufficientReason || !OBSOLETE_STAGE_A_POLICY_REASONS.has(input.insufficientReason)) return false;
  return classifyTutorQuestion(input.question, input.subjectId) === "exam_policy";
}

function periodUnclearResult(): TutorAnswerResult {
  return {
    status: "insufficient_evidence",
    answerMode: "insufficient_evidence",
    answer: null,
    answerVerified: false,
    citations: [],
    externalCitations: [],
    syllabusContext: [],
    supplementaryAnswer: null,
    insufficientReason: "exam_period_unclear",
    contentConflictSuspected: false,
    providerCalled: false,
    limitations: TUTOR_RETRIEVAL_LIMITATIONS,
    resolvedSubject: null,
    subjectSelection: null,
    subjectCandidates: [],
  };
}

function subjectClarificationResult(input: {
  reason: "subject_ambiguous" | "subject_mixed" | "subject_unsupported";
  candidates: readonly TutorRoutableSubject[];
  selection: TutorSubjectSelectionMode;
}): TutorAnswerResult {
  return {
    status: "insufficient_evidence",
    answerMode: "insufficient_evidence",
    answer: null,
    answerVerified: false,
    citations: [],
    externalCitations: [],
    syllabusContext: [],
    supplementaryAnswer: null,
    insufficientReason: input.reason,
    contentConflictSuspected: false,
    providerCalled: false,
    limitations: TUTOR_RETRIEVAL_LIMITATIONS,
    resolvedSubject: null,
    subjectSelection: input.selection,
    subjectCandidates: [...input.candidates],
  };
}

function withSubjectMeta(
  result: TutorAnswerResult,
  subject: TutorRoutableSubject | null,
  selection: TutorSubjectSelectionMode | null,
): TutorAnswerResult {
  return {
    ...result,
    resolvedSubject: subject,
    subjectSelection: selection,
    subjectCandidates: result.subjectCandidates ?? [],
  };
}

type EnabledConfig = Extract<TutorAiConfig, { enabled: true }>;

export type StudentRunView = {
  runId: string;
  status: TutorRunSnapshot["status"];
  resumed: boolean;
  answerStatus: "answered" | "insufficient_evidence" | null;
  answerText: string | null;
  citationIds: string[];
  externalCitations: TutorExternalCitation[];
  insufficientReason: string | null;
  errorCode: string | null;
  providerCalled: boolean;
};

export type StudentTutorStore = {
  read(studentId: string, operationId: string): Promise<StudentRunView | null>;
  begin(input: {
    studentId: string;
    operationId: string;
    questionHash: string;
    inputHash: string;
    provider: string;
    model: string;
    countryCode: string;
    curriculumCode: string;
    subjectId: string;
    levelCode: string;
    languageCode: string;
  }): Promise<StudentRunView>;
  markDispatched(runId: string): Promise<boolean>;
  complete(runId: string, completion: TutorCompletion): Promise<{ idempotent: boolean }>;
  readExpansion(runId: string): Promise<ExpansionStage>;
  markExpansionDispatched(runId: string): Promise<ExpansionDispatch>;
  completeExpansion(runId: string, completion: ExpansionCompletion): Promise<void>;
};

export type StudentScopeHit = {
  evidence: TutorExpansionEvidence;
  approvedTeaching: boolean;
};

/** Full-scope search. The caller must not pass a title-truncated candidate list. */
export type StudentScopeSearch = {
  search(query: string): Promise<StudentScopeHit>;
  citations(sectionIds: readonly string[]): Promise<TutorKnowledgeDocument[]>;
};

export type StudentTutorAskResult =
  | { ok: true; result: TutorAnswerResult; operationId: string }
  | { ok: false; error: TutorAnswerErrorCode; operationId: string | null };

function sha256(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function passageFrom(document: TutorKnowledgeDocument): TutorPassage {
  return {
    role: "reference",
    untrusted: true,
    versionId: document.versionId,
    sectionId: document.sectionId,
    sourceId: document.sourceId,
    documentTitle: document.documentTitle,
    resourceKind: document.resourceKind,
    sectionLabel: document.sectionLabel,
    sectionOrder: document.sectionOrder,
    pageStart: document.pageStart,
    pageEnd: document.pageEnd,
    countryCode: document.countryCode,
    curriculumCode: document.curriculumCode,
    subjectId: document.subjectId,
    levelCode: document.levelCode,
    languageCode: document.languageCode,
    versionNumber: document.versionNumber,
    provenanceLabel: document.provenanceLabel,
    overlap: 0,
    text: document.bodyText.slice(0, 700),
    supportText: document.bodyText,
    truncated: document.bodyText.length > 700,
  };
}

export function studentResultFromRun(documents: readonly TutorKnowledgeDocument[], run: StudentRunView): TutorAnswerResult | null {
  if (run.answerStatus == null) return null;
  const wanted = new Set(run.citationIds);
  const citations = documents.flatMap((document) => {
    if (!wanted.has(document.sectionId) || document.status !== "approved" || document.resourceKind !== "teaching_explanation") return [];
    return [{ ...toCitation(passageFrom(document)), excerpt: document.bodyText.slice(0, 700) }];
  });
  const externalCitations = run.externalCitations ?? [];
  const answerMode = answerModeFromStored({
    answerStatus: run.answerStatus,
    citationCount: citations.length,
    externalCitationCount: externalCitations.length,
  });
  if (run.answerStatus === "insufficient_evidence") {
    return {
      status: "insufficient_evidence",
      answerMode: "insufficient_evidence",
      answer: null,
      answerVerified: false,
      citations: [],
      externalCitations: [],
      syllabusContext: [],
      supplementaryAnswer: null,
      insufficientReason: run.insufficientReason,
      contentConflictSuspected: false,
      providerCalled: run.providerCalled,
      limitations: TUTOR_RETRIEVAL_LIMITATIONS,
      resolvedSubject: null,
      subjectSelection: null,
      subjectCandidates: [],
    };
  }
  if (!run.answerText) return null;
  if (wanted.size > 0 && citations.length !== wanted.size) return null;
  if (answerMode === "source_supported" && citations.length === 0) return null;
  if (answerMode === "verified_external" && externalCitations.length === 0) return null;
  return {
    status: "answered",
    answerMode,
    answer: run.answerText,
    answerVerified: false,
    citations,
    externalCitations,
    syllabusContext: [],
    supplementaryAnswer: null,
    insufficientReason: null,
    contentConflictSuspected: false,
    providerCalled: run.providerCalled,
    limitations: TUTOR_RETRIEVAL_LIMITATIONS,
    resolvedSubject: null,
    subjectSelection: null,
    subjectCandidates: [],
  };
}

function mapStoreError(error: unknown): TutorAnswerErrorCode {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("TUTOR_AI_LIMIT")) return "limit";
  if (message.includes("TUTOR_NOT_ENTITLED")) return "forbidden";
  if (message.includes("TUTOR_FORBIDDEN")) return "forbidden";
  if (message.includes("TUTOR_BUSY")) return "busy";
  if (message.includes("TUTOR_AI_CONFLICT") || message.includes("TUTOR_CONFLICT")) return "conflict";
  if (message.includes("TUTOR_STALE_PARENT")) return "conflict";
  if (message.includes("TUTOR_INVALID")) return "invalid_scope";
  return "unavailable";
}

function asStore(
  store: StudentTutorStore,
  studentId: string,
  request: TutorAnswerRequest,
  questionHash: string,
  inputHash: string,
  config: EnabledConfig,
): TutorAnswerRunStore {
  return {
    async reserve({ operationId }) {
      const view = await store.begin({
        studentId,
        operationId,
        questionHash,
        inputHash,
        provider: config.provider,
        model: config.model,
        countryCode: request.countryCode,
        curriculumCode: request.curriculumCode,
        subjectId: request.subjectId,
        levelCode: request.levelCode,
        languageCode: request.languageCode,
      });
      return {
        runId: view.runId,
        status: view.status,
        resumed: view.resumed,
        answerStatus: view.answerStatus,
        answerText: view.answerText,
        citationIds: view.citationIds,
        externalCitations: view.externalCitations,
        insufficientReason: view.insufficientReason,
        errorCode: view.errorCode,
        providerDetail: null,
        providerCalled: view.providerCalled,
      };
    },
    markDispatched: (runId) => store.markDispatched(runId),
    complete: (runId, completion) => store.complete(runId, completion),
  };
}

function present(
  outcome: Awaited<ReturnType<typeof answerFromDocuments>>,
  operationId: string,
  subject: TutorRoutableSubject | null = null,
  selection: TutorSubjectSelectionMode | null = null,
  conversationMeta: { conversationId?: string | null; turnId?: string | null; parentTurnId?: string | null } = {},
): StudentTutorAskResult {
  if (outcome.status === "failed") return { ok: false, error: outcome.errorCode, operationId };
  return {
    ok: true,
    result: {
      ...withSubjectMeta(outcome.result, subject, selection),
      conversationId: conversationMeta.conversationId ?? null,
      turnId: conversationMeta.turnId ?? null,
      parentTurnId: conversationMeta.parentTurnId ?? null,
    },
    operationId,
  };
}

function withConversationMeta(
  result: TutorAnswerResult,
  conversationMeta: {
    conversationId?: string | null;
    turnId?: string | null;
    parentTurnId?: string | null;
    activeVersion?: number | null;
    versionCount?: number | null;
  },
): TutorAnswerResult {
  return {
    ...result,
    conversationId: conversationMeta.conversationId ?? result.conversationId ?? null,
    turnId: conversationMeta.turnId ?? result.turnId ?? null,
    parentTurnId: conversationMeta.parentTurnId ?? result.parentTurnId ?? null,
    activeVersion: conversationMeta.activeVersion ?? result.activeVersion ?? null,
    versionCount: conversationMeta.versionCount ?? result.versionCount ?? null,
  };
}

export function searchFromDocuments(documents: readonly TutorKnowledgeDocument[], request: TutorAnswerRequest): StudentScopeSearch {
  return {
    async search(query) {
      const retrieval = retrievalRequestFor(request, query);
      return {
        evidence: retrieveTutorAnswerEvidence(documents, retrieval, null),
        approvedTeaching: tutorHasApprovedTeaching(documents, retrieval),
      };
    },
    async citations(sectionIds) {
      const wanted = new Set(sectionIds);
      return documents.filter(
        (document) => wanted.has(document.sectionId) && document.status === "approved" && document.resourceKind === "teaching_explanation",
      );
    },
  };
}

async function evidenceForPhrases(
  scope: StudentScopeSearch,
  request: TutorAnswerRequest,
  original: TutorExpansionEvidence,
  phrases: readonly string[],
): Promise<TutorExpansionEvidence> {
  const aids = boundSearchPhrases(phrases, request.question);
  if (original.teaching.length > 0 || aids.length === 0) return original;
  const byId = new Map<string, TutorExpansionEvidence["teaching"][number]>();
  for (const phrase of aids) {
    const extra = await scope.search(phrase);
    for (const passage of extra.evidence.teaching) {
      const current = byId.get(passage.sectionId);
      if (!current || passage.overlap > current.overlap) byId.set(passage.sectionId, passage);
    }
  }
  const ranked = [...byId.values()].sort(
    (left, right) => right.overlap - left.overlap || (left.sectionId < right.sectionId ? -1 : left.sectionId > right.sectionId ? 1 : 0),
  );
  const teaching = ranked.slice(0, TUTOR_MAX_PASSAGES);
  return {
    teaching,
    syllabus: original.syllabus,
    queryTruncated: original.queryTruncated,
    teachingOmitted: ranked.length > TUTOR_MAX_PASSAGES,
    reason: teaching.length === 0 ? original.reason : null,
  };
}

export async function askStudentTutor(input: {
  studentId: string;
  mode: "allowlist" | "on";
  request: TutorAnswerRequest;
  documents: readonly TutorKnowledgeDocument[];
  search?: StudentScopeSearch;
  config: EnabledConfig;
  provider: TheoryAssessmentProvider;
  store: StudentTutorStore;
  operationId: string;
  /** Stage B2 external search. Off unless allowlist + enabled config + runner/providers. */
  external?: TutorExternalRuntime | null;
  /**
   * Permitted active subjects for Stage C1 routing. When provided, auto-detect or
   * manual authorization runs before subject-scoped retrieval. Clarification returns
   * without a provider call and without reserving an allowance unit.
   */
  subjects?: readonly TutorRoutableSubject[];
  /** Defaults to auto when request.subjectId is empty/"auto"; otherwise manual. */
  subjectMode?: TutorSubjectSelectionMode;
  /** Stage C2.1 conversation persistence. Ownership is verified on every read/write. */
  conversations?: TutorConversationStore | null;
  conversationId?: string | null;
  parentTurnId?: string | null;
  /**
   * Stage C2.2 regenerate: create an alternative answer for an existing assistant turn.
   * Reuses operation-id retry protection. Does not append a new user turn.
   */
  regenerateAssistantTurnId?: string | null;
}): Promise<StudentTutorAskResult> {
  const regenerateAssistantTurnId = input.regenerateAssistantTurnId?.trim() || null;
  let question = input.request.question.trim();
  if (!regenerateAssistantTurnId && !question) return { ok: false, error: "empty_question", operationId: null };
  if (question.length > TUTOR_AI_MAX_QUESTION_CHARS) return { ok: false, error: "question_too_long", operationId: null };

  const selectionMode: TutorSubjectSelectionMode =
    input.subjectMode ?? (isTutorAutoSubjectSelection(input.request.subjectId) ? "auto" : "manual");
  let resolvedSubject: TutorRoutableSubject | null = null;
  let request: TutorAnswerRequest = { ...input.request, question };
  let conversationId: string | null = input.conversationId?.trim() || null;
  let parentTurnId = input.parentTurnId?.trim() || null;
  let parentUserQuestion: string | null = null;
  let parentSubject: TutorRoutableSubject | null = null;
  let priorTurns: TutorConversationTurn[] = [];
  let regenerateUserTurnId: string | null = null;
  const conversationMeta = () => ({ conversationId, turnId: null as string | null, parentTurnId });

  if (input.conversations) {
    try {
      if (regenerateAssistantTurnId) {
        if (!conversationId) return { ok: false, error: "invalid_scope", operationId: input.operationId };
        const owned = await input.conversations.getOwned(input.studentId, conversationId);
        if (!owned) return { ok: false, error: "forbidden", operationId: input.operationId };
        // Page until the assistant turn is found (regenerate stays ownership-checked).
        let beforeSeq: number | null = null;
        let found: TutorConversationTurn | null = null;
        const history: TutorConversationTurn[] = [];
        for (let page = 0; page < 12; page += 1) {
          const listed = await input.conversations.listTurns(input.studentId, conversationId, {
            limit: 40,
            beforeSeq,
          });
          history.unshift(...listed.turns);
          found = history.find((turn) => turn.id === regenerateAssistantTurnId) ?? null;
          if (found || !listed.hasMore || listed.turns.length === 0) break;
          beforeSeq = listed.turns[0]?.seq ?? null;
          if (beforeSeq == null) break;
        }
        if (!found || found.role !== "assistant" || found.studentId !== input.studentId) {
          return { ok: false, error: "forbidden", operationId: input.operationId };
        }
        const userTurn =
          (found.parentTurnId && history.find((turn) => turn.id === found.parentTurnId)) ||
          [...history].reverse().find((turn) => turn.role === "user" && (turn.seq ?? 0) < (found.seq ?? 0)) ||
          null;
        if (!userTurn) return { ok: false, error: "invalid_scope", operationId: input.operationId };
        regenerateUserTurnId = userTurn.id;
        question = userTurn.questionText;
        request = { ...request, question };
        parentTurnId = userTurn.parentTurnId;
        priorTurns = history.filter((turn) => (turn.seq ?? 0) < (userTurn.seq ?? 0));
        parentUserQuestion = null;
        if (userTurn.subjectId && input.subjects) {
          resolvedSubject = input.subjects.find((subject) => subject.id === userTurn.subjectId) ?? null;
          parentSubject = resolvedSubject;
        }
      } else if (conversationId) {
        const owned = await input.conversations.getOwned(input.studentId, conversationId);
        if (!owned) return { ok: false, error: "forbidden", operationId: input.operationId };
        const listed = await input.conversations.listTurns(input.studentId, conversationId, {
          limit: Math.max(TUTOR_CONVERSATION_CONTEXT_TURN_LIMIT, 16),
        });
        priorTurns = listed.turns;
        if (parentTurnId) {
          const parent = priorTurns.find((turn) => turn.id === parentTurnId);
          if (!parent || parent.studentId !== input.studentId) {
            return { ok: false, error: "forbidden", operationId: input.operationId };
          }
          // Prefer the nearest prior user question for follow-up resolution.
          if (parent.role === "user") {
            parentUserQuestion = parent.retrievalQuestion || parent.questionText;
            if (parent.subjectId && input.subjects) {
              parentSubject = input.subjects.find((subject) => subject.id === parent.subjectId) ?? null;
            }
          } else {
            const priorUser = [...priorTurns].reverse().find((turn) => turn.role === "user");
            parentUserQuestion = priorUser?.retrievalQuestion || priorUser?.questionText || null;
            if (priorUser?.subjectId && input.subjects) {
              parentSubject = input.subjects.find((subject) => subject.id === priorUser.subjectId) ?? null;
            }
          }
        }
      } else {
        const created = await input.conversations.create(input.studentId);
        conversationId = created.id;
      }
    } catch (error) {
      return { ok: false, error: mapStoreError(error), operationId: input.operationId };
    }
  } else if (regenerateAssistantTurnId) {
    return { ok: false, error: "not_configured", operationId: input.operationId };
  }

  const followUp = resolveTutorFollowUpRetrievalQuestion({
    question,
    parentUserQuestion,
  });
  const retrievalQuestion = followUp.retrievalQuestion;
  const contextPayload = formatTutorConversationContextForPrompt(boundTutorConversationContext(priorTurns));
  request = {
    ...request,
    conversationContext: contextPayload
      ? { ...contextPayload, followUpOf: parentUserQuestion }
      : null,
  };

  if (input.subjects) {
    if (regenerateAssistantTurnId && resolvedSubject) {
      input.request.subjectId = resolvedSubject.id;
      input.request.subjectLabel = resolvedSubject.name;
      request = {
        ...request,
        subjectId: resolvedSubject.id,
        subjectLabel: resolvedSubject.name,
      };
    } else {
    let routed = resolveTutorSubjectSelection({
      question: followUp.shortFollowUp ? retrievalQuestion : question,
      subjectId: selectionMode === "auto" ? null : input.request.subjectId,
      permitted: input.subjects,
    });
    // Short follow-ups keep the prior resolved subject when Auto detect would otherwise wander.
    if (
      followUp.shortFollowUp &&
      parentSubject &&
      selectionMode === "auto" &&
      (routed.kind !== "resolved" || routed.subject.id !== parentSubject.id)
    ) {
      routed = authorizeTutorSubjectSelection({ subjectId: parentSubject.id, permitted: input.subjects });
    }
    if (routed.kind === "unauthorized") {
      return { ok: false, error: "invalid_scope", operationId: input.operationId };
    }
    if (routed.kind === "ambiguous" || routed.kind === "mixed" || routed.kind === "unsupported") {
      // Exam-policy asks without a subject signal must not be forced into English (or any core).
      const examPolicyWithoutSubject =
        routed.kind === "unsupported" &&
        classifyTutorQuestion(followUp.shortFollowUp ? retrievalQuestion : question, input.subjects[0]?.id ?? "") ===
          "exam_policy";
      return {
        ok: true,
        result: withConversationMeta(
          subjectClarificationResult({
            reason: clarificationReasonForRoute(examPolicyWithoutSubject ? "ambiguous" : routed.kind),
            candidates:
              routed.kind === "unsupported"
                ? examPolicyWithoutSubject
                  ? [...input.subjects]
                  : []
                : routed.candidates,
            selection: selectionMode,
          }),
          conversationMeta(),
        ),
        operationId: input.operationId,
      };
    }
    if (routed.kind !== "resolved") {
      return { ok: false, error: "invalid_scope", operationId: input.operationId };
    }
    resolvedSubject = routed.subject;
    // Mutate the shared request object so server search/store closures see the resolved id.
    input.request.subjectId = routed.subject.id;
    input.request.subjectLabel = routed.subject.name;
    request = {
      ...request,
      subjectId: routed.subject.id,
      subjectLabel: routed.subject.name,
    };
    }
  }

  const documents = documentsForStudentPilot(input.documents, input.mode);
  const scope = input.search ?? searchFromDocuments(documents, request);
  let first: StudentScopeHit;
  try {
    // Retrieve from the resolved follow-up target (prior question), not bare "Why?".
    first = await scope.search(retrievalQuestion);
  } catch (error) {
    return { ok: false, error: mapStoreError(error), operationId: input.operationId };
  }
  // Stage A: labelled general explanations stay behind the restricted allowlist only.
  const allowSupplementary = input.mode === "allowlist";
  const externalEnabled =
    input.mode === "allowlist" && input.external?.config.enabled === true && Object.keys(input.external.providers).length > 0;
  const decision =
    first.evidence.teaching.length > 0
      ? "already_matched"
      : !input.config.queryExpansion
        ? "disabled"
        : !first.approvedTeaching
          ? "missing_content"
          : "expand";
  const questionKind = classifyTutorQuestion(request.question, request.subjectId);
  const providerOptions = {
    timeoutMs: input.config.timeoutMs,
    maxOutputTokens: input.config.maxOutputTokens,
    allowSupplementary,
    allowExternalSearch: externalEnabled,
    runExternalSearch: externalEnabled
      ? () =>
          runExamPolicyExternalSearch({
            studentId: input.studentId,
            operationId: input.operationId,
            question: request.question,
            countryCode: request.countryCode,
            curriculumCode: request.curriculumCode,
            subjectId: request.subjectId,
            config: input.external!.config.enabled
              ? input.external!.config
              : (() => {
                  throw new Error("external_search_disabled");
                })(),
            providers: input.external!.providers,
            budget: input.external!.budget,
            cache: input.external!.cache,
            quota: input.external!.quota,
            // SSRF-safe official page fetch (not paid Tavily Extract). Required because
            // Tavily basic search returns discovery snippets with empty content.
            fetchPages: true,
            fetchPage: input.external!.fetchPage,
          })
      : undefined,
  };

  // Missing year: answer immediately with no AI provider call and no search spend.
  if (questionKind === "exam_policy" && externalEnabled) {
    const examScope = parseExamScopeFromQuestion({
      question: request.question,
      countryCode: request.countryCode,
      curriculumCode: request.curriculumCode,
      subjectId: request.subjectId,
    });
    if (examScope.unclearReason === "exam_period_unclear" || examScope.examinationPeriod == null) {
      return {
        ok: true,
        result: withConversationMeta(
          withSubjectMeta(periodUnclearResult(), resolvedSubject, selectionMode),
          conversationMeta(),
        ),
        operationId: input.operationId,
      };
    }
  }

  // Namespace exam_policy hashes so same-day Stage A model_insufficient rows are not replayed.
  // Conversation + parent turn keep identical follow-up wording from colliding across threads.
  // Regenerations use a distinct material so they do not collide with the original ask run.
  const questionHashMaterial =
    regenerateAssistantTurnId && conversationId
      ? tutorRegenerateQuestionHashMaterial({
          question,
          conversationId,
          assistantTurnId: regenerateAssistantTurnId,
        })
      : tutorConversationQuestionHashMaterial({
          question,
          conversationId,
          parentTurnId,
          examPolicyPrefix:
            questionKind === "exam_policy" && externalEnabled ? TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX : null,
        });
  const questionHash = sha256(questionHashMaterial);
  const inputHash = sha256(
    JSON.stringify({
      ...request,
      operationId: input.operationId,
      documentCount: documents.length,
      examPolicyPath: questionKind === "exam_policy" && externalEnabled ? "b2-v2" : "stage-a",
      conversationId,
      parentTurnId,
      retrievalQuestion,
      regenerateAssistantTurnId,
    }),
  );
  const runStore = asStore(input.store, input.studentId, request, questionHash, inputHash, input.config);
  const meta = (outcome: Awaited<ReturnType<typeof answerFromDocuments>>) => ({
    provider: input.config.provider,
    model: input.config.model,
    estimatedCostUsd: estimateTutorCostUsd(input.config.pricing, outcome.usage),
  });

  async function finishOk(
    result: TutorAnswerResult,
    operationId: string,
    runId: string | null,
  ): Promise<StudentTutorAskResult> {
    let turnId: string | null = null;
    let activeVersion: number | null = null;
    let versionCount: number | null = null;
    if (input.conversations && conversationId && result.answer) {
      try {
        if (regenerateAssistantTurnId) {
          if (!input.conversations.appendAnswerVersion || !input.conversations.listAnswerVersions) {
            return { ok: false, error: "not_configured", operationId };
          }
          const versionId = tutorAnswerVersionIdForOperation(operationId);
          const saved = await input.conversations.appendAnswerVersion(input.studentId, conversationId, {
            assistantTurnId: regenerateAssistantTurnId,
            versionId,
            runId,
            answerText: result.answer,
            citationIds: result.citations.map((citation) => citation.sectionId),
          });
          turnId = regenerateAssistantTurnId;
          activeVersion = saved.versionNumber;
          const listed = await input.conversations.listAnswerVersions(input.studentId, regenerateAssistantTurnId);
          versionCount = listed.versions.length;
          parentTurnId = regenerateUserTurnId;
        } else {
          // Stable ids for this operation so a lost append response can be retried safely.
          const { userTurnId, assistantTurnId } = tutorTurnIdsForOperation(operationId);
          await input.conversations.appendTurns(input.studentId, conversationId, [
            {
              id: userTurnId,
              role: "user",
              questionText: question,
              retrievalQuestion,
              subjectId: resolvedSubject?.id ?? null,
              subjectSlug: resolvedSubject?.slug ?? null,
              subjectName: resolvedSubject?.name ?? null,
              parentTurnId,
              runId: null,
              answerText: null,
              citationIds: [],
              result: null,
            },
            {
              id: assistantTurnId,
              role: "assistant",
              questionText: question,
              retrievalQuestion,
              subjectId: resolvedSubject?.id ?? null,
              subjectSlug: resolvedSubject?.slug ?? null,
              subjectName: resolvedSubject?.name ?? null,
              parentTurnId: userTurnId,
              runId,
              answerText: result.answer,
              // Citations belong to this answer only — never inherited from the parent turn.
              citationIds: result.citations.map((citation) => citation.sectionId),
              result,
            },
          ]);
          turnId = assistantTurnId;
          activeVersion = 1;
          versionCount = 1;
        }
      } catch (error) {
        return { ok: false, error: mapStoreError(error), operationId };
      }
    }
    return {
      ok: true,
      result: withConversationMeta(withSubjectMeta(result, resolvedSubject, selectionMode), {
        conversationId,
        turnId,
        parentTurnId,
        activeVersion,
        versionCount,
      }),
      operationId,
    };
  }

  let existing: StudentRunView | null = null;
  try {
    existing = await input.store.read(input.studentId, input.operationId);
  } catch (error) {
    return { ok: false, error: mapStoreError(error), operationId: input.operationId };
  }
  if (existing?.status === "succeeded") {
    if (
      isObsoleteStageAPolicyReplay({
        question: request.question,
        subjectId: request.subjectId,
        allowExternalSearch: externalEnabled,
        answerStatus: existing.answerStatus,
        insufficientReason: existing.insufficientReason,
      })
    ) {
      // Fall through: same operation id should not keep a pre-B2 Stage A miss.
    } else {
      const rebuilt = studentResultFromRun(await scope.citations(existing.citationIds), existing);
      if (!rebuilt) return { ok: false, error: "unavailable", operationId: existing.runId };
      return {
        ok: true,
        result: withConversationMeta(
          withSubjectMeta(rebuilt, resolvedSubject, selectionMode),
          conversationMeta(),
        ),
        operationId: existing.runId,
      };
    }
  }
  if (existing?.status === "failed") {
    return { ok: false, error: (existing.errorCode as TutorAnswerErrorCode) || "provider_error", operationId: existing.runId };
  }
  if (existing?.status === "unknown" || existing?.status === "dispatched") {
    return { ok: false, error: "unknown_outcome", operationId: existing.runId };
  }

  const needsProvider =
    decision === "expand" || tutorAnswerNeedsProvider(request, first.evidence, providerOptions);

  if (!needsProvider) {
    const skipped = await answerFromDocuments(documents, request, input.provider, providerOptions, null, first.evidence);
    if (skipped.providerCalled) return { ok: false, error: "unavailable", operationId: null };
    if (skipped.status === "failed") return { ok: false, error: skipped.errorCode, operationId: input.operationId };
    return finishOk(skipped.result, input.operationId, null);
  }

  let opened: StudentRunView;
  try {
    opened = await input.store.begin({
      studentId: input.studentId,
      operationId: input.operationId,
      questionHash,
      inputHash,
      provider: input.config.provider,
      model: input.config.model,
      countryCode: request.countryCode,
      curriculumCode: request.curriculumCode,
      subjectId: request.subjectId,
      levelCode: request.levelCode,
      languageCode: request.languageCode,
    });
  } catch (error) {
    return { ok: false, error: mapStoreError(error), operationId: input.operationId };
  }

  if (opened.status === "succeeded") {
    if (
      isObsoleteStageAPolicyReplay({
        question: request.question,
        subjectId: request.subjectId,
        allowExternalSearch: externalEnabled,
        answerStatus: opened.answerStatus,
        insufficientReason: opened.insufficientReason,
      })
    ) {
      // Namespaced question hashes normally avoid this. If an obsolete Stage A miss is still
      // returned, replace the presentation with a fresh exam_policy pipeline result without
      // mutating the immutable historical row (usage stays recorded).
      const refreshed = await answerFromDocuments([], request, input.provider, providerOptions, null, first.evidence);
      if (refreshed.status === "failed") return { ok: false, error: refreshed.errorCode, operationId: opened.runId };
      return finishOk(refreshed.result, opened.runId, opened.runId);
    }
    const rebuilt = studentResultFromRun(await scope.citations(opened.citationIds), opened);
    if (!rebuilt) return { ok: false, error: "unavailable", operationId: opened.runId };
    return {
      ok: true,
      result: withConversationMeta(
        withSubjectMeta(rebuilt, resolvedSubject, selectionMode),
        conversationMeta(),
      ),
      operationId: opened.runId,
    };
  }
  if (opened.status === "failed") return { ok: false, error: (opened.errorCode as TutorAnswerErrorCode) || "provider_error", operationId: opened.runId };
  if (opened.status === "unknown" || opened.status === "dispatched") {
    return { ok: false, error: "unknown_outcome", operationId: opened.runId };
  }

  let prepared: TutorExpansionEvidence | null = null;
  if (decision === "expand") {
    let resolved: Awaited<ReturnType<typeof resolveTutorExpansion>>;
    try {
      resolved = await resolveTutorExpansion({
      documents,
      request,
      providerName: input.config.provider,
      model: input.config.model,
      timeoutMs: input.config.timeoutMs,
      provider: input.provider,
      estimateCost: (usage) => estimateTutorCostUsd(input.config.pricing, usage),
      readStage: () => input.store.readExpansion(opened.runId),
      markDispatched: () => input.store.markExpansionDispatched(opened.runId),
      completeStage: (completion) => input.store.completeExpansion(opened.runId, completion),
      evidenceFor: (phrases) => evidenceForPhrases(scope, request, first.evidence, phrases),
      });
    } catch (error) {
      return { ok: false, error: mapStoreError(error), operationId: opened.runId };
    }
    if (resolved.kind === "persist_failed") {
      try {
        await input.store.completeExpansion(opened.runId, resolved.completion);
      } catch (error) {
        if (isTutorConflict(error)) return { ok: false, error: "conflict", operationId: opened.runId };
        return { ok: false, error: "unknown_outcome", operationId: opened.runId };
      }
      prepared = await evidenceForPhrases(scope, request, first.evidence, resolved.completion.phrases);
    } else if (resolved.kind === "conflict") {
      return { ok: false, error: "conflict", operationId: opened.runId };
    } else if (resolved.kind === "blocked") {
      return { ok: false, error: resolved.status === "dispatched" ? "in_progress" : "unknown_outcome", operationId: opened.runId };
    } else if (resolved.kind === "unknown" || resolved.kind === "failed" || resolved.kind === "not_sent") {
      return { ok: false, error: resolved.kind === "failed" ? resolved.errorCode : "unknown_outcome", operationId: opened.runId };
    } else {
      prepared = resolved.evidence;
    }
    if (prepared.teaching.length === 0) {
      if (!tutorAnswerNeedsProvider(request, prepared, providerOptions)) {
        const missed = await answerFromDocuments([], request, input.provider, providerOptions, null, prepared);
        if (missed.providerCalled || missed.status === "failed") return { ok: false, error: "unavailable", operationId: opened.runId };
        try {
          await input.store.complete(opened.runId, completionFromOutcome(missed, meta(missed)));
        } catch (error) {
          if (isTutorConflict(error)) return { ok: false, error: "conflict", operationId: opened.runId };
          return { ok: false, error: "unknown_outcome", operationId: opened.runId };
        }
        return finishOk(missed.result, opened.runId, opened.runId);
      }
      // Fall through to the metered answer dispatch for a labelled supplementary explanation.
    }
  }

  let executed;
  try {
    executed = await dispatchTutorAnswer({
      operationId: input.operationId,
      questionHash,
      store: runStore,
      meta,
      callProvider: () => answerFromDocuments([], request, input.provider, providerOptions, null, prepared ?? first.evidence),
    });
  } catch (error) {
    return { ok: false, error: mapStoreError(error), operationId: input.operationId };
  }

  if (executed.kind === "blocked") return { ok: false, error: executed.error, operationId: executed.runId };
  if (executed.kind === "resumed") {
    if (executed.snapshot.status === "unknown" || executed.snapshot.status === "dispatched") {
      return { ok: false, error: "unknown_outcome", operationId: executed.snapshot.runId };
    }
    if (executed.snapshot.status === "failed") {
      return { ok: false, error: (executed.snapshot.errorCode as TutorAnswerErrorCode) || "provider_error", operationId: executed.snapshot.runId };
    }
    const rebuilt = studentResultFromRun(await scope.citations(executed.snapshot.citationIds), {
      runId: executed.snapshot.runId,
      status: executed.snapshot.status,
      resumed: true,
      answerStatus: executed.snapshot.answerStatus,
      answerText: executed.snapshot.answerText,
      citationIds: executed.snapshot.citationIds,
      externalCitations: executed.snapshot.externalCitations,
      insufficientReason: executed.snapshot.insufficientReason,
      errorCode: executed.snapshot.errorCode,
      providerCalled: executed.snapshot.providerCalled,
    });
    if (!rebuilt) return { ok: false, error: "unavailable", operationId: executed.snapshot.runId };
    return {
      ok: true,
      result: withConversationMeta(
        withSubjectMeta(rebuilt, resolvedSubject, selectionMode),
        conversationMeta(),
      ),
      operationId: executed.snapshot.runId,
    };
  }
  if (executed.kind === "needs_completion") {
    try {
      await persistTutorAnswerCompletion(runStore, executed.runId, executed.completion);
    } catch (error) {
      if (isTutorConflict(error)) return { ok: false, error: "conflict", operationId: executed.runId };
      return { ok: false, error: "unknown_outcome", operationId: executed.runId };
    }
  }
  if (executed.outcome.status === "failed") {
    return { ok: false, error: executed.outcome.errorCode, operationId: executed.runId };
  }
  return finishOk(executed.outcome.result, executed.runId, executed.runId);
}
